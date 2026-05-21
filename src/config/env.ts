import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const num = (raw: string | undefined, fallback: number): number => {
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const bool = (raw: string | undefined, fallback: boolean): boolean => {
  if (raw === undefined) return fallback;
  return ['1', 'true', 'yes', 'on'].includes(raw.toLowerCase());
};

export interface AppConfig {
  port: number;
  nodeEnv: 'development' | 'production' | 'test';
  logLevel: string;
  /** When true, SimulationAgent randomly simulates CRM HTTP failures for demo recovery traces. */
  simulateFailures: boolean;
  gcp: {
    projectId: string;
    location: string;
    credentialsPath?: string;
  };
  vertex: {
    primary: string;
    fallback: string;
    temperature: number;
    maxOutputTokens: number;
    enabled: boolean;
  };
  firestore: {
    databaseId: string;
    emulatorHost?: string;
    enabled: boolean;
  };
}

export const config: AppConfig = {
  port: num(process.env.PORT, 8080),
  nodeEnv: (process.env.NODE_ENV as AppConfig['nodeEnv']) ?? 'development',
  logLevel: process.env.LOG_LEVEL ?? 'info',
  simulateFailures: bool(process.env.SIMULATE_FAILURES, false),
  gcp: {
    projectId: process.env.GCP_PROJECT_ID ?? 'demo-project',
    location: process.env.GCP_LOCATION ?? 'us-central1',
    credentialsPath: process.env.GOOGLE_APPLICATION_CREDENTIALS,
  },
  vertex: {
    primary: process.env.VERTEX_MODEL_PRIMARY ?? 'gemini-3.5-flash',
    fallback: process.env.VERTEX_MODEL_FALLBACK ?? 'gemini-3.5-flash',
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
