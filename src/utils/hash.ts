import { createHash } from 'crypto';

export const sha256 = (input: string | Buffer | object): string => {
  const data =
    typeof input === 'string' || Buffer.isBuffer(input) ? input : JSON.stringify(input);
  return createHash('sha256').update(data).digest('hex');
};

export const idempotencyKey = (runId: string, step: string, payload: unknown): string =>
  sha256(`${runId}::${step}::${sha256(JSON.stringify(payload ?? {}))}`);
