"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.config = void 0;
const dotenv_1 = __importDefault(require("dotenv"));
const path_1 = __importDefault(require("path"));
dotenv_1.default.config({ path: path_1.default.resolve(process.cwd(), '.env') });
const num = (raw, fallback) => {
    if (!raw)
        return fallback;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : fallback;
};
const bool = (raw, fallback) => {
    if (raw === undefined)
        return fallback;
    return ['1', 'true', 'yes', 'on'].includes(raw.toLowerCase());
};
exports.config = {
    port: num(process.env.PORT, 8080),
    nodeEnv: process.env.NODE_ENV ?? 'development',
    logLevel: process.env.LOG_LEVEL ?? 'info',
    simulateFailures: bool(process.env.SIMULATE_FAILURES, false),
    gcp: {
        projectId: process.env.GCP_PROJECT_ID ?? 'demo-project',
        location: process.env.GCP_LOCATION ?? 'us-central1',
        credentialsPath: process.env.GOOGLE_APPLICATION_CREDENTIALS,
    },
    vertex: {
        primary: process.env.VERTEX_MODEL_PRIMARY ?? 'gemini-2.5-pro',
        fallback: process.env.VERTEX_MODEL_FALLBACK ?? 'gemini-2.5-flash',
        temperature: num(process.env.ANTIGRAVITY_TEMPERATURE, 0.2),
        maxOutputTokens: num(process.env.ANTIGRAVITY_MAX_OUTPUT_TOKENS, 4096),
        enabled: bool(process.env.USE_VERTEX, false),
    },
    firestore: {
        databaseId: process.env.FIRESTORE_DATABASE_ID ?? '(default)',
        emulatorHost: process.env.FIRESTORE_EMULATOR_HOST,
        enabled: bool(process.env.USE_FIRESTORE, false),
    },
};
//# sourceMappingURL=env.js.map