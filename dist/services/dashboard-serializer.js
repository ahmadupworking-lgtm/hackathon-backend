"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.serializeDashboardTolerant = exports.serializeDashboard = void 0;
const errors_1 = require("../utils/errors");
const serializeDashboard = (input) => {
    let parsed = input;
    if (typeof input === 'string') {
        try {
            parsed = JSON.parse(input);
        }
        catch {
            throw new errors_1.ValidationError('dashboard field is a string but not valid JSON.');
        }
    }
    if (parsed === null || typeof parsed !== 'object') {
        throw new errors_1.ValidationError('dashboard must be a JSON object or array.');
    }
    const root = (Array.isArray(parsed) ? { metrics: parsed } : parsed);
    const titleRaw = root.dashboard ?? root.title ?? root.name;
    const title = typeof titleRaw === 'string' ? titleRaw : 'Dashboard export';
    const generatedAt = typeof root.generated_at === 'string'
        ? root.generated_at
        : typeof root.generatedAt === 'string'
            ? root.generatedAt
            : undefined;
    const rowsRaw = root.metrics ?? root.rows ?? root.data;
    const rows = Array.isArray(rowsRaw)
        ? rowsRaw.filter((r) => r && typeof r === 'object')
        : [];
    const sentences = [];
    sentences.push(`${title} dashboard${generatedAt ? ` (generated ${generatedAt})` : ''}.`);
    for (const row of rows) {
        sentences.push(formatRow(row));
    }
    // Surface any leftover top-level scalars so they are not lost.
    for (const [k, v] of Object.entries(root)) {
        if (['dashboard', 'title', 'name', 'generated_at', 'generatedAt', 'metrics', 'rows', 'data'].includes(k))
            continue;
        if (v === null || ['string', 'number', 'boolean'].includes(typeof v)) {
            sentences.push(`${humanize(k)}: ${formatValue(v)}.`);
        }
    }
    const text = sentences.filter(Boolean).join(' ');
    return { text, label: title, rowCount: rows.length };
};
exports.serializeDashboard = serializeDashboard;
const formatRow = (row) => {
    // Pull a recognizable subject (region / segment / product / name / id) first.
    const subjectKeys = ['region', 'segment', 'product', 'sku', 'cohort', 'name', 'label', 'id'];
    let subject;
    let subjectKey;
    for (const k of subjectKeys) {
        if (typeof row[k] === 'string') {
            subject = row[k];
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
const formatValue = (v) => {
    if (v === null || v === undefined)
        return 'n/a';
    if (typeof v === 'number') {
        if (Number.isInteger(v))
            return v.toLocaleString('en-US');
        return v.toFixed(2);
    }
    if (typeof v === 'boolean')
        return v ? 'true' : 'false';
    if (typeof v === 'string')
        return v;
    return JSON.stringify(v);
};
const humanize = (key) => key.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
/**
 * Best-effort dashboard flattening when JSON is malformed or partly unreadable.
 */
const serializeDashboardTolerant = (input) => {
    const warnings = [];
    const skippedFields = [];
    let parsed = input;
    if (typeof input === 'string') {
        try {
            parsed = JSON.parse(input);
        }
        catch {
            const trimmed = input.trim();
            const brace = trimmed.indexOf('{');
            const lastBrace = trimmed.lastIndexOf('}');
            if (brace >= 0 && lastBrace > brace) {
                try {
                    parsed = JSON.parse(trimmed.slice(brace, lastBrace + 1));
                    warnings.push('Dashboard JSON repaired by trimming to outermost object.');
                }
                catch {
                    warnings.push('Dashboard JSON.parse failed — using raw string excerpt.');
                    return {
                        text: `Dashboard payload (partial): ${trimmed.slice(0, 8000)}`,
                        label: 'Partial dashboard',
                        rowCount: 0,
                        skippedFields: ['full-json-tree'],
                        warnings,
                    };
                }
            }
            else {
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
        const base = (0, exports.serializeDashboard)(parsed);
        return { ...base, skippedFields, warnings };
    }
    catch (err) {
        warnings.push(`Strict serializer failed (${err instanceof Error ? err.message : String(err)}); emitting scalar salvage.`);
        if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
            const root = parsed;
            const sentences = ['Recovered partial dashboard facts:'];
            for (const [k, v] of Object.entries(root)) {
                if (v === null || ['string', 'number', 'boolean'].includes(typeof v)) {
                    sentences.push(`${humanize(k)}: ${formatValue(v)}.`);
                }
                else {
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
exports.serializeDashboardTolerant = serializeDashboardTolerant;
//# sourceMappingURL=dashboard-serializer.js.map