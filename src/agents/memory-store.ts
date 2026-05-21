import fs from 'fs';
import path from 'path';

import { DEMO_MEMORY_RUN_SEEDS, type MemoryRunRecord } from './memory-defaults';

const DEFAULT_RELATIVE = path.join('data', 'run-memory.json');

export function resolveMemoryStorePath(): string {
  const override = process.env.MEMORY_STORE_PATH?.trim();
  if (override && override.length > 0) return path.resolve(override);
  return path.resolve(process.cwd(), DEFAULT_RELATIVE);
}

export function loadMemoryRecords(storePath: string = resolveMemoryStorePath()): MemoryRunRecord[] {
  try {
    if (!fs.existsSync(storePath)) return [];
    const raw = fs.readFileSync(storePath, 'utf-8');
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed as MemoryRunRecord[];
  } catch {
    return [];
  }
}

export function persistMemoryRecords(
  records: MemoryRunRecord[],
  storePath: string = resolveMemoryStorePath(),
): void {
  const dir = path.dirname(storePath);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(storePath, `${JSON.stringify(records, null, 2)}\n`, 'utf-8');
}

/** Hydrates demo precedents once when the backing file is missing or empty (skipped under NODE_ENV=test unless MEMORY_FORCE_SEED=1). */
export function ensureDemoMemoryHydrated(storePath: string = resolveMemoryStorePath()): MemoryRunRecord[] {
  let rows = loadMemoryRecords(storePath);
  const allowAutoSeed =
    process.env.NODE_ENV !== 'test' || process.env.MEMORY_FORCE_SEED === '1';
  if (rows.length === 0 && allowAutoSeed) {
    rows = [...DEMO_MEMORY_RUN_SEEDS];
    persistMemoryRecords(rows, storePath);
  }
  return rows;
}

export function appendMemoryRecord(
  row: MemoryRunRecord,
  storePath: string = resolveMemoryStorePath(),
): MemoryRunRecord[] {
  const rows = loadMemoryRecords(storePath);
  rows.push(row);
  persistMemoryRecords(rows, storePath);
  return rows;
}
