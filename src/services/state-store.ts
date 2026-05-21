import { Firestore } from '@google-cloud/firestore';
import { applyPatch, type Operation } from 'fast-json-patch';
import { config } from '../config/env';
import { logger } from '../utils/logger';
import { ToolExecutionError } from '../utils/errors';
import type { PatchOp } from '../types/domain';

/**
 * State store abstraction.
 *
 * In production the agent must talk to Google Cloud Firestore. For local dev,
 * CI, or offline demos we transparently fall back to a deterministic
 * in-memory implementation that mimics Firestore document semantics
 * (collections, documents, subcollections, listeners). The Antigravity
 * pipeline never sees the difference — both adapters honor the same contract.
 */

export interface StateStore {
  readonly mode: 'firestore' | 'memory';
  getDoc<T = Record<string, unknown>>(docPath: string): Promise<T | null>;
  setDoc<T extends Record<string, unknown>>(docPath: string, data: T): Promise<void>;
  mergeDoc<T extends Record<string, unknown>>(docPath: string, data: Partial<T>): Promise<void>;
  applyPatch(
    docPath: string,
    patch: PatchOp[],
  ): Promise<{ before: Record<string, unknown>; after: Record<string, unknown>; version: number }>;
  appendToCollection<T extends Record<string, unknown>>(
    collectionPath: string,
    docId: string,
    data: T,
  ): Promise<void>;
  listCollection<T = Record<string, unknown>>(collectionPath: string): Promise<T[]>;
  /** Subscribe to changes to a collection. Returns an unsubscribe fn. */
  subscribeCollection<T = Record<string, unknown>>(
    collectionPath: string,
    onChange: (docs: T[]) => void,
  ): () => void;
}

// ---------------------------------------------------------------------------
// In-memory adapter
// ---------------------------------------------------------------------------

interface MemoryDoc {
  data: Record<string, unknown>;
  version: number;
  updatedAt: number;
}

class InMemoryStateStore implements StateStore {
  public readonly mode = 'memory' as const;

  private docs = new Map<string, MemoryDoc>();
  private listeners = new Map<
    string,
    Set<(docs: Record<string, unknown>[]) => void>
  >();

  async getDoc<T = Record<string, unknown>>(docPath: string): Promise<T | null> {
    const entry = this.docs.get(docPath);
    return entry ? ({ ...entry.data } as T) : null;
  }

  async setDoc<T extends Record<string, unknown>>(docPath: string, data: T): Promise<void> {
    const prev = this.docs.get(docPath);
    this.docs.set(docPath, {
      data: { ...data },
      version: (prev?.version ?? 0) + 1,
      updatedAt: Date.now(),
    });
    this.fireListenersFor(docPath);
  }

  async mergeDoc<T extends Record<string, unknown>>(
    docPath: string,
    data: Partial<T>,
  ): Promise<void> {
    const prev = this.docs.get(docPath);
    const next = { ...(prev?.data ?? {}), ...data };
    this.docs.set(docPath, {
      data: next,
      version: (prev?.version ?? 0) + 1,
      updatedAt: Date.now(),
    });
    this.fireListenersFor(docPath);
  }

  async applyPatch(
    docPath: string,
    patch: PatchOp[],
  ): Promise<{
    before: Record<string, unknown>;
    after: Record<string, unknown>;
    version: number;
  }> {
    const prev = this.docs.get(docPath);
    const before = prev?.data ? structuredClone(prev.data) : {};
    const working = structuredClone(before);

    for (const op of patch) {
      if (op.op === 'increment') {
        const segments = op.path.replace(/^\//, '').split('/');
        let cursor: Record<string, unknown> = working;
        for (let i = 0; i < segments.length - 1; i += 1) {
          const seg = segments[i] ?? '';
          const next = cursor[seg];
          if (typeof next !== 'object' || next === null) {
            cursor[seg] = {};
          }
          cursor = cursor[seg] as Record<string, unknown>;
        }
        const leaf = segments[segments.length - 1] ?? '';
        const current = typeof cursor[leaf] === 'number' ? (cursor[leaf] as number) : 0;
        const inc = typeof op.value === 'number' ? op.value : Number(op.value ?? 0);
        cursor[leaf] = current + inc;
      } else {
        const jsonPatchOp: Operation = {
          op: op.op as Operation['op'],
          path: op.path,
          value: op.value,
        } as Operation;
        const result = applyPatch(working, [jsonPatchOp], false, false);
        const newDoc = result.newDocument as Record<string, unknown>;
        Object.keys(working).forEach((k) => delete (working as Record<string, unknown>)[k]);
        Object.assign(working, newDoc);
      }
    }

    const version = (prev?.version ?? 0) + 1;
    this.docs.set(docPath, { data: working, version, updatedAt: Date.now() });
    this.fireListenersFor(docPath);
    return { before, after: structuredClone(working), version };
  }

  async appendToCollection<T extends Record<string, unknown>>(
    collectionPath: string,
    docId: string,
    data: T,
  ): Promise<void> {
    const docPath = `${collectionPath}/${docId}`;
    await this.setDoc(docPath, data);
    this.fireListenersFor(collectionPath);
  }

  async listCollection<T = Record<string, unknown>>(collectionPath: string): Promise<T[]> {
    const prefix = `${collectionPath}/`;
    const out: T[] = [];
    for (const [path, entry] of this.docs.entries()) {
      if (path.startsWith(prefix)) {
        const remainder = path.slice(prefix.length);
        if (!remainder.includes('/')) {
          out.push({ ...entry.data } as T);
        }
      }
    }
    return out;
  }

  subscribeCollection<T = Record<string, unknown>>(
    collectionPath: string,
    onChange: (docs: T[]) => void,
  ): () => void {
    const set =
      this.listeners.get(collectionPath) ?? new Set<(docs: Record<string, unknown>[]) => void>();
    const handler = (docs: Record<string, unknown>[]): void => onChange(docs as T[]);
    set.add(handler);
    this.listeners.set(collectionPath, set);
    void this.listCollection<Record<string, unknown>>(collectionPath).then(handler);
    return () => {
      set.delete(handler);
    };
  }

  private fireListenersFor(touchedPath: string): void {
    for (const [collectionPath, handlers] of this.listeners.entries()) {
      if (
        touchedPath === collectionPath ||
        touchedPath.startsWith(`${collectionPath}/`)
      ) {
        void this.listCollection<Record<string, unknown>>(collectionPath).then((docs) => {
          for (const h of handlers) h(docs);
        });
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Firestore adapter
// ---------------------------------------------------------------------------

class FirestoreStateStore implements StateStore {
  public readonly mode = 'firestore' as const;
  private readonly db: Firestore;

  constructor() {
    this.db = new Firestore({
      projectId: config.gcp.projectId,
      databaseId: config.firestore.databaseId,
    });
  }

  private docRef(path: string) {
    return this.db.doc(path);
  }

  async getDoc<T = Record<string, unknown>>(docPath: string): Promise<T | null> {
    const snap = await this.docRef(docPath).get();
    return snap.exists ? ((snap.data() as T) ?? null) : null;
  }

  async setDoc<T extends Record<string, unknown>>(docPath: string, data: T): Promise<void> {
    await this.docRef(docPath).set(data);
  }

  async mergeDoc<T extends Record<string, unknown>>(
    docPath: string,
    data: Partial<T>,
  ): Promise<void> {
    await this.docRef(docPath).set(data, { merge: true });
  }

  async applyPatch(
    docPath: string,
    patch: PatchOp[],
  ): Promise<{
    before: Record<string, unknown>;
    after: Record<string, unknown>;
    version: number;
  }> {
    const ref = this.docRef(docPath);
    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const before = (snap.exists ? snap.data() : {}) ?? {};
      const working = structuredClone(before);

      for (const op of patch) {
        if (op.op === 'increment') {
          const segments = op.path.replace(/^\//, '').split('/');
          let cursor: Record<string, unknown> = working;
          for (let i = 0; i < segments.length - 1; i += 1) {
            const seg = segments[i] ?? '';
            const next = cursor[seg];
            if (typeof next !== 'object' || next === null) {
              cursor[seg] = {};
            }
            cursor = cursor[seg] as Record<string, unknown>;
          }
          const leaf = segments[segments.length - 1] ?? '';
          const current = typeof cursor[leaf] === 'number' ? (cursor[leaf] as number) : 0;
          const inc = typeof op.value === 'number' ? op.value : Number(op.value ?? 0);
          cursor[leaf] = current + inc;
        } else {
          const jsonPatchOp: Operation = {
            op: op.op as Operation['op'],
            path: op.path,
            value: op.value,
          } as Operation;
          const result = applyPatch(working, [jsonPatchOp], false, false);
          const newDoc = result.newDocument as Record<string, unknown>;
          Object.keys(working).forEach((k) => delete (working as Record<string, unknown>)[k]);
          Object.assign(working, newDoc);
        }
      }

      const version = ((before as { _version?: number })._version ?? 0) + 1;
      (working as Record<string, unknown>)._version = version;
      tx.set(ref, working);
      return { before, after: structuredClone(working), version };
    });
  }

  async appendToCollection<T extends Record<string, unknown>>(
    collectionPath: string,
    docId: string,
    data: T,
  ): Promise<void> {
    await this.db.collection(collectionPath).doc(docId).set(data);
  }

  async listCollection<T = Record<string, unknown>>(collectionPath: string): Promise<T[]> {
    const snap = await this.db.collection(collectionPath).get();
    return snap.docs.map((d) => d.data() as T);
  }

  subscribeCollection<T = Record<string, unknown>>(
    collectionPath: string,
    onChange: (docs: T[]) => void,
  ): () => void {
    const unsub = this.db.collection(collectionPath).onSnapshot(
      (snap) => onChange(snap.docs.map((d) => d.data() as T)),
      (err) => logger.error({ err, collectionPath }, 'firestore listener error'),
    );
    return unsub;
  }
}

// ---------------------------------------------------------------------------
// Selector
// ---------------------------------------------------------------------------

let instance: StateStore | null = null;

export const getStateStore = (): StateStore => {
  if (instance) return instance;
  if (config.firestore.enabled) {
    try {
      instance = new FirestoreStateStore();
      logger.info({ databaseId: config.firestore.databaseId }, 'state store: firestore');
      return instance;
    } catch (err) {
      logger.warn({ err }, 'firestore unavailable; falling back to in-memory store');
    }
  }
  instance = new InMemoryStateStore();
  logger.info('state store: in-memory (Firestore disabled or unavailable)');
  return instance;
};

export const resetStateStoreForTests = (): void => {
  instance = null;
};

export class StateStoreError extends ToolExecutionError {
  constructor(message: string, details?: unknown) {
    super('state-store', message, details);
  }
}
