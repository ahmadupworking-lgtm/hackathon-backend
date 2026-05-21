/**
 * Writes fictional precedent rows into MEMORY_STORE_PATH (default ./data/run-memory.json).
 * Usage: `npx ts-node scripts/seed-memory-store.ts`
 */
import fs from 'fs';
import path from 'path';

import { DEMO_MEMORY_RUN_SEEDS } from '../src/agents/memory-defaults';

const target =
  process.env.MEMORY_STORE_PATH?.trim() ||
  path.resolve(process.cwd(), 'data', 'run-memory.json');

const dir = path.dirname(target);
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(target, `${JSON.stringify(DEMO_MEMORY_RUN_SEEDS, null, 2)}\n`, 'utf-8');

// eslint-disable-next-line no-console
console.log(`Memory store seeded (${DEMO_MEMORY_RUN_SEEDS.length} rows) → ${target}`);
