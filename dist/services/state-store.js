"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.StateStoreError = exports.resetStateStoreForTests = exports.getStateStore = void 0;
const firestore_1 = require("@google-cloud/firestore");
const fast_json_patch_1 = require("fast-json-patch");
const env_1 = require("../config/env");
const logger_1 = require("../utils/logger");
const errors_1 = require("../utils/errors");
class InMemoryStateStore {
    mode = 'memory';
    docs = new Map();
    listeners = new Map();
    async getDoc(docPath) {
        const entry = this.docs.get(docPath);
        return entry ? { ...entry.data } : null;
    }
    async setDoc(docPath, data) {
        const prev = this.docs.get(docPath);
        this.docs.set(docPath, {
            data: { ...data },
            version: (prev?.version ?? 0) + 1,
            updatedAt: Date.now(),
        });
        this.fireListenersFor(docPath);
    }
    async mergeDoc(docPath, data) {
        const prev = this.docs.get(docPath);
        const next = { ...(prev?.data ?? {}), ...data };
        this.docs.set(docPath, {
            data: next,
            version: (prev?.version ?? 0) + 1,
            updatedAt: Date.now(),
        });
        this.fireListenersFor(docPath);
    }
    async applyPatch(docPath, patch) {
        const prev = this.docs.get(docPath);
        const before = prev?.data ? structuredClone(prev.data) : {};
        const working = structuredClone(before);
        for (const op of patch) {
            if (op.op === 'increment') {
                const segments = op.path.replace(/^\//, '').split('/');
                let cursor = working;
                for (let i = 0; i < segments.length - 1; i += 1) {
                    const seg = segments[i] ?? '';
                    const next = cursor[seg];
                    if (typeof next !== 'object' || next === null) {
                        cursor[seg] = {};
                    }
                    cursor = cursor[seg];
                }
                const leaf = segments[segments.length - 1] ?? '';
                const current = typeof cursor[leaf] === 'number' ? cursor[leaf] : 0;
                const inc = typeof op.value === 'number' ? op.value : Number(op.value ?? 0);
                cursor[leaf] = current + inc;
            }
            else {
                const jsonPatchOp = {
                    op: op.op,
                    path: op.path,
                    value: op.value,
                };
                const result = (0, fast_json_patch_1.applyPatch)(working, [jsonPatchOp], false, false);
                const newDoc = result.newDocument;
                Object.keys(working).forEach((k) => delete working[k]);
                Object.assign(working, newDoc);
            }
        }
        const version = (prev?.version ?? 0) + 1;
        this.docs.set(docPath, { data: working, version, updatedAt: Date.now() });
        this.fireListenersFor(docPath);
        return { before, after: structuredClone(working), version };
    }
    async appendToCollection(collectionPath, docId, data) {
        const docPath = `${collectionPath}/${docId}`;
        await this.setDoc(docPath, data);
        this.fireListenersFor(collectionPath);
    }
    async listCollection(collectionPath) {
        const prefix = `${collectionPath}/`;
        const out = [];
        for (const [path, entry] of this.docs.entries()) {
            if (path.startsWith(prefix)) {
                const remainder = path.slice(prefix.length);
                if (!remainder.includes('/')) {
                    out.push({ ...entry.data });
                }
            }
        }
        return out;
    }
    subscribeCollection(collectionPath, onChange) {
        const set = this.listeners.get(collectionPath) ?? new Set();
        const handler = (docs) => onChange(docs);
        set.add(handler);
        this.listeners.set(collectionPath, set);
        void this.listCollection(collectionPath).then(handler);
        return () => {
            set.delete(handler);
        };
    }
    fireListenersFor(touchedPath) {
        for (const [collectionPath, handlers] of this.listeners.entries()) {
            if (touchedPath === collectionPath ||
                touchedPath.startsWith(`${collectionPath}/`)) {
                void this.listCollection(collectionPath).then((docs) => {
                    for (const h of handlers)
                        h(docs);
                });
            }
        }
    }
}
// ---------------------------------------------------------------------------
// Firestore adapter
// ---------------------------------------------------------------------------
class FirestoreStateStore {
    mode = 'firestore';
    db;
    constructor() {
        this.db = new firestore_1.Firestore({
            projectId: env_1.config.gcp.projectId,
            databaseId: env_1.config.firestore.databaseId,
        });
    }
    docRef(path) {
        return this.db.doc(path);
    }
    async getDoc(docPath) {
        const snap = await this.docRef(docPath).get();
        return snap.exists ? (snap.data() ?? null) : null;
    }
    async setDoc(docPath, data) {
        await this.docRef(docPath).set(data);
    }
    async mergeDoc(docPath, data) {
        await this.docRef(docPath).set(data, { merge: true });
    }
    async applyPatch(docPath, patch) {
        const ref = this.docRef(docPath);
        return this.db.runTransaction(async (tx) => {
            const snap = await tx.get(ref);
            const before = (snap.exists ? snap.data() : {}) ?? {};
            const working = structuredClone(before);
            for (const op of patch) {
                if (op.op === 'increment') {
                    const segments = op.path.replace(/^\//, '').split('/');
                    let cursor = working;
                    for (let i = 0; i < segments.length - 1; i += 1) {
                        const seg = segments[i] ?? '';
                        const next = cursor[seg];
                        if (typeof next !== 'object' || next === null) {
                            cursor[seg] = {};
                        }
                        cursor = cursor[seg];
                    }
                    const leaf = segments[segments.length - 1] ?? '';
                    const current = typeof cursor[leaf] === 'number' ? cursor[leaf] : 0;
                    const inc = typeof op.value === 'number' ? op.value : Number(op.value ?? 0);
                    cursor[leaf] = current + inc;
                }
                else {
                    const jsonPatchOp = {
                        op: op.op,
                        path: op.path,
                        value: op.value,
                    };
                    const result = (0, fast_json_patch_1.applyPatch)(working, [jsonPatchOp], false, false);
                    const newDoc = result.newDocument;
                    Object.keys(working).forEach((k) => delete working[k]);
                    Object.assign(working, newDoc);
                }
            }
            const version = (before._version ?? 0) + 1;
            working._version = version;
            tx.set(ref, working);
            return { before, after: structuredClone(working), version };
        });
    }
    async appendToCollection(collectionPath, docId, data) {
        await this.db.collection(collectionPath).doc(docId).set(data);
    }
    async listCollection(collectionPath) {
        const snap = await this.db.collection(collectionPath).get();
        return snap.docs.map((d) => d.data());
    }
    subscribeCollection(collectionPath, onChange) {
        const unsub = this.db.collection(collectionPath).onSnapshot((snap) => onChange(snap.docs.map((d) => d.data())), (err) => logger_1.logger.error({ err, collectionPath }, 'firestore listener error'));
        return unsub;
    }
}
// ---------------------------------------------------------------------------
// Selector
// ---------------------------------------------------------------------------
let instance = null;
const getStateStore = () => {
    if (instance)
        return instance;
    if (env_1.config.firestore.enabled) {
        try {
            instance = new FirestoreStateStore();
            logger_1.logger.info({ databaseId: env_1.config.firestore.databaseId }, 'state store: firestore');
            return instance;
        }
        catch (err) {
            logger_1.logger.warn({ err }, 'firestore unavailable; falling back to in-memory store');
        }
    }
    instance = new InMemoryStateStore();
    logger_1.logger.info('state store: in-memory (Firestore disabled or unavailable)');
    return instance;
};
exports.getStateStore = getStateStore;
const resetStateStoreForTests = () => {
    instance = null;
};
exports.resetStateStoreForTests = resetStateStoreForTests;
class StateStoreError extends errors_1.ToolExecutionError {
    constructor(message, details) {
        super('state-store', message, details);
    }
}
exports.StateStoreError = StateStoreError;
//# sourceMappingURL=state-store.js.map