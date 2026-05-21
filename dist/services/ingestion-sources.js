"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.extractTextFromUrl = exports.extractTextFromPdf = exports.extractPdfWithGrace = void 0;
const html_to_text_1 = require("html-to-text");
// pdf-parse exposes a debug-mode shim from its package root that tries to read
// a sample file when imported directly. Importing the lib file bypasses that.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const pdfParse = require('pdf-parse/lib/pdf-parse.js');
const errors_1 = require("../utils/errors");
const logger_1 = require("../utils/logger");
/**
 * Extracts plain text from a PDF buffer.
 * Returns a degraded envelope when the PDF has no extractable text (scanned-only).
 */
const extractPdfWithGrace = async (buffer) => {
    if (!buffer || buffer.length === 0) {
        return {
            ok: false,
            status: 'degraded',
            reason: 'Empty PDF buffer',
            fallback: 'Please upload a non-empty PDF or paste plain text instead.',
        };
    }
    try {
        const result = await pdfParse(buffer);
        const text = (result.text ?? '').trim();
        if (text.length === 0) {
            return {
                ok: false,
                status: 'degraded',
                reason: 'PDF contained no extractable text',
                fallback: 'Please provide text input instead',
            };
        }
        return { ok: true, text, pages: result.numpages ?? 0 };
    }
    catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        throw new errors_1.ToolExecutionError('pdf-parse', `Failed to parse PDF: ${message}`);
    }
};
exports.extractPdfWithGrace = extractPdfWithGrace;
/**
 * @deprecated Prefer {@link extractPdfWithGrace} for ingestion routes — callers decide degraded UX.
 */
const extractTextFromPdf = async (buffer) => {
    const r = await (0, exports.extractPdfWithGrace)(buffer);
    if (!r.ok) {
        throw new errors_1.ToolExecutionError('pdf-parse', r.reason);
    }
    return { text: r.text, pages: r.pages };
};
exports.extractTextFromPdf = extractTextFromPdf;
const URL_FETCH_TIMEOUT_MS = 10_000;
/**
 * Fetches a URL and converts the HTML response into clean readable text.
 * - Uses the global `fetch` (Node 18+).
 * - Strips scripts/styles/nav, preserves headings and list bullets.
 * - 10s hard timeout via AbortController.
 */
const extractTextFromUrl = async (url) => {
    let parsed;
    try {
        parsed = new URL(url);
    }
    catch {
        throw new errors_1.ValidationError(`Invalid URL: ${url}`);
    }
    if (!['http:', 'https:'].includes(parsed.protocol)) {
        throw new errors_1.ValidationError(`Only http/https URLs are allowed (got ${parsed.protocol}).`);
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), URL_FETCH_TIMEOUT_MS);
    try {
        const res = await fetch(parsed.toString(), {
            redirect: 'follow',
            signal: controller.signal,
            headers: {
                // Polite, identifiable UA so anti-bot defenses don't 403 us by default.
                'User-Agent': 'ContentToActionAgent/1.0 (+https://github.com/google-antigravity-hackathon)',
                Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.5',
            },
        });
        if (!res.ok) {
            throw new errors_1.ToolExecutionError('url-fetch', `Upstream returned HTTP ${res.status} for ${parsed.toString()}`);
        }
        const contentType = res.headers.get('content-type');
        const body = await res.text();
        let text;
        if (contentType && /^text\/plain/i.test(contentType)) {
            text = body.trim();
        }
        else {
            text = (0, html_to_text_1.convert)(body, {
                wordwrap: false,
                selectors: [
                    { selector: 'script', format: 'skip' },
                    { selector: 'style', format: 'skip' },
                    { selector: 'noscript', format: 'skip' },
                    { selector: 'nav', format: 'skip' },
                    { selector: 'header', format: 'skip' },
                    { selector: 'footer', format: 'skip' },
                    { selector: 'a', options: { ignoreHref: true } },
                    { selector: 'img', format: 'skip' },
                ],
            })
                .replace(/\n{3,}/g, '\n\n')
                .trim();
        }
        if (!text) {
            throw new errors_1.ToolExecutionError('url-fetch', `Fetched ${parsed.toString()} but no readable text was found.`);
        }
        // Cap at ~50k chars to keep the agent payload reasonable.
        const MAX = 50_000;
        if (text.length > MAX) {
            logger_1.logger.warn({ url, len: text.length }, 'Truncating URL text payload');
            text = text.slice(0, MAX);
        }
        return { text, finalUrl: res.url || parsed.toString(), contentType };
    }
    catch (err) {
        if (err instanceof errors_1.ToolExecutionError || err instanceof errors_1.ValidationError)
            throw err;
        if (err instanceof Error && err.name === 'AbortError') {
            throw new errors_1.UrlFetchTimeoutError(parsed.toString());
        }
        const message = err instanceof Error ? err.message : String(err);
        throw new errors_1.ToolExecutionError('url-fetch', `Failed to fetch ${url}: ${message}`);
    }
    finally {
        clearTimeout(timeout);
    }
};
exports.extractTextFromUrl = extractTextFromUrl;
//# sourceMappingURL=ingestion-sources.js.map