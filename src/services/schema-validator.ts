import Ajv, { type ValidateFunction } from 'ajv';
import addFormats from 'ajv-formats';
import fs from 'fs';
import path from 'path';
import { ValidationError } from '../utils/errors';

const SCHEMAS_DIR = path.resolve(__dirname, '../../../.agents/tools/schemas');

interface SchemaFile {
  key: string;
  filename: string;
}

const SCHEMA_FILES: SchemaFile[] = [
  { key: 'IngestedContent', filename: 'ingested-content.schema.json' },
  { key: 'InsightReport', filename: 'insight-report.schema.json' },
  { key: 'ActionPlan', filename: 'action-plan.schema.json' },
  { key: 'SimulationResult', filename: 'simulation-result.schema.json' },
  { key: 'TraceEvent', filename: 'trace-event.schema.json' },
];

const ajv = new Ajv({ allErrors: true, strict: false });
addFormats(ajv);

const validators = new Map<string, ValidateFunction>();

const loadSchemas = (): void => {
  for (const { key, filename } of SCHEMA_FILES) {
    const fullPath = path.join(SCHEMAS_DIR, filename);
    if (!fs.existsSync(fullPath)) {
      throw new Error(`Missing schema file: ${fullPath}`);
    }
    const raw = fs.readFileSync(fullPath, 'utf-8');
    const schema = JSON.parse(raw) as Record<string, unknown>;
    validators.set(key, ajv.compile(schema));
  }
};

loadSchemas();

export const validate = <T>(schemaKey: string, data: unknown): T => {
  const validator = validators.get(schemaKey);
  if (!validator) {
    throw new ValidationError(`Unknown schema: ${schemaKey}`);
  }
  if (!validator(data)) {
    throw new ValidationError(`Schema "${schemaKey}" validation failed`, validator.errors);
  }
  return data as T;
};

export const isValid = (schemaKey: string, data: unknown): boolean => {
  const validator = validators.get(schemaKey);
  if (!validator) return false;
  return validator(data) as boolean;
};
