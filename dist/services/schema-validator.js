"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.isValid = exports.validate = void 0;
const ajv_1 = __importDefault(require("ajv"));
const ajv_formats_1 = __importDefault(require("ajv-formats"));
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const errors_1 = require("../utils/errors");
const SCHEMAS_DIR = path_1.default.resolve(__dirname, '../../../.agents/tools/schemas');
const SCHEMA_FILES = [
    { key: 'IngestedContent', filename: 'ingested-content.schema.json' },
    { key: 'InsightReport', filename: 'insight-report.schema.json' },
    { key: 'ActionPlan', filename: 'action-plan.schema.json' },
    { key: 'SimulationResult', filename: 'simulation-result.schema.json' },
    { key: 'TraceEvent', filename: 'trace-event.schema.json' },
];
const ajv = new ajv_1.default({ allErrors: true, strict: false });
(0, ajv_formats_1.default)(ajv);
const validators = new Map();
const loadSchemas = () => {
    for (const { key, filename } of SCHEMA_FILES) {
        const fullPath = path_1.default.join(SCHEMAS_DIR, filename);
        if (!fs_1.default.existsSync(fullPath)) {
            throw new Error(`Missing schema file: ${fullPath}`);
        }
        const raw = fs_1.default.readFileSync(fullPath, 'utf-8');
        const schema = JSON.parse(raw);
        validators.set(key, ajv.compile(schema));
    }
};
loadSchemas();
const validate = (schemaKey, data) => {
    const validator = validators.get(schemaKey);
    if (!validator) {
        throw new errors_1.ValidationError(`Unknown schema: ${schemaKey}`);
    }
    if (!validator(data)) {
        throw new errors_1.ValidationError(`Schema "${schemaKey}" validation failed`, validator.errors);
    }
    return data;
};
exports.validate = validate;
const isValid = (schemaKey, data) => {
    const validator = validators.get(schemaKey);
    if (!validator)
        return false;
    return validator(data);
};
exports.isValid = isValid;
//# sourceMappingURL=schema-validator.js.map