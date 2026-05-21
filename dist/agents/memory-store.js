"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.resolveMemoryStorePath = resolveMemoryStorePath;
exports.loadMemoryRecords = loadMemoryRecords;
exports.persistMemoryRecords = persistMemoryRecords;
exports.ensureDemoMemoryHydrated = ensureDemoMemoryHydrated;
exports.appendMemoryRecord = appendMemoryRecord;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const memory_defaults_1 = require("./memory-defaults");
const DEFAULT_RELATIVE = path_1.default.join('data', 'run-memory.json');
function resolveMemoryStorePath() {
    const override = process.env.MEMORY_STORE_PATH?.trim();
    if (override && override.length > 0)
        return path_1.default.resolve(override);
    return path_1.default.resolve(process.cwd(), DEFAULT_RELATIVE);
}
function loadMemoryRecords(storePath = resolveMemoryStorePath()) {
    try {
        if (!fs_1.default.existsSync(storePath))
            return [];
        const raw = fs_1.default.readFileSync(storePath, 'utf-8');
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed))
            return [];
        return parsed;
    }
    catch {
        return [];
    }
}
function persistMemoryRecords(records, storePath = resolveMemoryStorePath()) {
    const dir = path_1.default.dirname(storePath);
    fs_1.default.mkdirSync(dir, { recursive: true });
    fs_1.default.writeFileSync(storePath, `${JSON.stringify(records, null, 2)}\n`, 'utf-8');
}
/** Hydrates demo precedents once when the backing file is missing or empty (skipped under NODE_ENV=test unless MEMORY_FORCE_SEED=1). */
function ensureDemoMemoryHydrated(storePath = resolveMemoryStorePath()) {
    let rows = loadMemoryRecords(storePath);
    const allowAutoSeed = process.env.NODE_ENV !== 'test' || process.env.MEMORY_FORCE_SEED === '1';
    if (rows.length === 0 && allowAutoSeed) {
        rows = [...memory_defaults_1.DEMO_MEMORY_RUN_SEEDS];
        persistMemoryRecords(rows, storePath);
    }
    return rows;
}
function appendMemoryRecord(row, storePath = resolveMemoryStorePath()) {
    const rows = loadMemoryRecords(storePath);
    rows.push(row);
    persistMemoryRecords(rows, storePath);
    return rows;
}
//# sourceMappingURL=memory-store.js.map