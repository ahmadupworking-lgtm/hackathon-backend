import { ValidationError } from '../utils/errors';

/**
 * Flattens an arbitrary "dashboard" JSON object into a readable narrative the
 * agent pipeline can ingest as plain text.
 *
 * The serializer is intentionally tolerant of shape:
 *   • If the top-level object has `metrics: any[]`, each row is rendered as
 *     a sentence built from its keys/values.
 *   • If `dashboard` is a string, it becomes the title.
 *   • If `generated_at` is present, it's appended as provenance.
 *   • Any other primitive top-level fields are appended as facts.
 *   • If the input is itself an array, it's treated as the metrics list.
 *
 * Returns both the text and a short label suitable for sourceUri.
 */
export interface SerializedDashboard {
  text: string;
  label: string;
  rowCount: number;
}

/** Partial dashboard recovery — skips malformed nested blobs but keeps scalar facts. */
export interface TolerantSerializedDashboard extends SerializedDashboard {
  skippedFields: string[];
  warnings: string[];
}

export const serializeDashboard = (input: unknown): SerializedDashboard => {
  let parsed: unknown = input;
  if (typeof input === 'string') {
    try {
      parsed = JSON.parse(input);
    } catch {
      throw new ValidationError('dashboard field is a string but not valid JSON.');
    }
  }
  if (parsed === null || typeof parsed !== 'object') {
    throw new ValidationError('dashboard must be a JSON object or array.');
  }

  const root = (Array.isArray(parsed) ? { metrics: parsed } : parsed) as Record<string, unknown>;
  const titleRaw = root.dashboard ?? root.title ?? root.name;
  const title = typeof titleRaw === 'string' ? titleRaw : 'Dashboard export';
  const generatedAt =
    typeof root.generated_at === 'string'
      ? root.generated_at
      : typeof root.generatedAt === 'string'
        ? root.generatedAt
        : undefined;

  const rowsRaw = root.metrics ?? root.rows ?? root.data;
  const rows: Record<string, unknown>[] = Array.isArray(rowsRaw)
    ? (rowsRaw.filter((r) => r && typeof r === 'object') as Record<string, unknown>[])
    : [];

  const sentences: string[] = [];
  sentences.push(`${title} dashboard${generatedAt ? ` (generated ${generatedAt})` : ''}.`);

  for (const row of rows) {
    sentences.push(formatRow(row));
  }

  // Surface any leftover top-level scalars so they are not lost.
  for (const [k, v] of Object.entries(root)) {
    if (
      ['dashboard', 'title', 'name', 'generated_at', 'generatedAt', 'metrics', 'rows', 'data'].includes(
        k,
      )
    )
      continue;
    if (v === null || ['string', 'number', 'boolean'].includes(typeof v)) {
      sentences.push(`${humanize(k)}: ${formatValue(v)}.`);
    }
  }

  const text = sentences.filter(Boolean).join(' ');
  return { text, label: title, rowCount: rows.length };
};

const formatRow = (row: Record<string, unknown>): string => {
  // Pull a recognizable subject (region / segment / product / name / id) first.
  const subjectKeys = ['region', 'segment', 'product', 'sku', 'cohort', 'name', 'label', 'id'];
  let subject: string | undefined;
  let subjectKey: string | undefined;
  for (const k of subjectKeys) {
    if (typeof row[k] === 'string') {
      subject = row[k] as string;
      subjectKey = k;
      break;
    }
  }
  const facts = Object.entries(row)
    .filter(([k]) => k !== subjectKey)
    .map(([k, v]) => `${humanize(k)} ${formatValue(v)}`);
  if (subject) {
    return `${subject}: ${facts.join(', ')}.`;
  }
  return facts.join(', ') + '.';
};

const formatValue = (v: unknown): string => {
  if (v === null || v === undefined) return 'n/a';
  if (typeof v === 'number') {
    if (Number.isInteger(v)) return v.toLocaleString('en-US');
    return v.toFixed(2);
  }
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'string') return v;
  return JSON.stringify(v);
};

const humanize = (key: string): string =>
  key.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

/**
 * Best-effort dashboard flattening when JSON is malformed or partly unreadable.
 */
export const serializeDashboardTolerant = (input: unknown): TolerantSerializedDashboard => {
  const warnings: string[] = [];
  const skippedFields: string[] = [];

  let parsed: unknown = input;
  if (typeof input === 'string') {
    try {
      parsed = JSON.parse(input);
    } catch {
      const trimmed = input.trim();
      const brace = trimmed.indexOf('{');
      const lastBrace = trimmed.lastIndexOf('}');
      if (brace >= 0 && lastBrace > brace) {
        try {
          parsed = JSON.parse(trimmed.slice(brace, lastBrace + 1));
          warnings.push('Dashboard JSON repaired by trimming to outermost object.');
        } catch {
          warnings.push('Dashboard JSON.parse failed — using raw string excerpt.');
          return {
            text: `Dashboard payload (partial): ${trimmed.slice(0, 8000)}`,
            label: 'Partial dashboard',
            rowCount: 0,
            skippedFields: ['full-json-tree'],
            warnings,
          };
        }
      } else {
        warnings.push('Dashboard string was not JSON — preserving as plain title.');
        return {
          text: `Dashboard note: ${trimmed.slice(0, 8000)}`,
          label: 'Dashboard text',
          rowCount: 0,
          skippedFields: ['json-root'],
          warnings,
        };
      }
    }
  }

  try {
    const base = serializeDashboard(parsed);
    return { ...base, skippedFields, warnings };
  } catch (err) {
    warnings.push(
      `Strict serializer failed (${err instanceof Error ? err.message : String(err)}); emitting scalar salvage.`,
    );
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const root = parsed as Record<string, unknown>;
      const sentences: string[] = ['Recovered partial dashboard facts:'];
      for (const [k, v] of Object.entries(root)) {
        if (v === null || ['string', 'number', 'boolean'].includes(typeof v)) {
          sentences.push(`${humanize(k)}: ${formatValue(v)}.`);
        } else {
          skippedFields.push(k);
        }
      }
      return {
        text: sentences.join(' '),
        label: 'Partial dashboard',
        rowCount: 0,
        skippedFields,
        warnings,
      };
    }
    return {
      text: `Dashboard payload could not be structured: ${JSON.stringify(parsed).slice(0, 4000)}`,
      label: 'Unknown dashboard',
      rowCount: 0,
      skippedFields: ['root'],
      warnings,
    };
  }
};
