/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Shareable Reports Studio (spec 22.16): turn rows you paste or import into a report you can share (CSV, JSON or a self-contained HTML page), after
// automatic redaction and a preview you confirm. Redaction is by field name (a column named login, token, session, password, secret, cookie, steamid ...
// is dropped) and by value (SteamID64, e-mail, IP address, local file paths, secret-looking strings are replaced by a marker). The redactor is a
// safety net, not a guarantee: you still read the preview. No upload, no PDF; the report is text you copy or download.

const crypto = require('crypto');
const { plainText, cleanLabel } = require('../_shared/text');
const { parseCsv, csvCell } = require('../_shared/csv');
const { looksSecret } = require('../_shared/seal');

const MAX_ROWS = 2000;
const MAX_COLS = 30;
const MAX_CELL = 300;
const MAX_INPUT = 600000;
const FORMATS = Object.freeze(['csv', 'json', 'html']);

class ReportError extends Error {}
const fail = (m) => { throw new ReportError(m); };
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

const SECRET_NAME = /(login|user(name)?|account|token|session|password|passwd|secret|cookie|api[_ -]?key|auth|steam[_ -]?id|steamid|ip[_ -]?addr|email|e-mail|path|folder|directory|machine|hostname|credential)/i;
const VALUE_RULES = [
    ['steamid', /\b7656119\d{10}\b/g], ['email', /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g], ['ip', /\b(?:\d{1,3}\.){3}\d{1,3}\b/g],
    ['path', /(?:[A-Za-z]:\\[^\s"',;]+|\\\\[^\s"',;]+|\/(?:home|Users|root|mnt|var|etc|opt)\/[^\s"',;]*)/g]
];

function redactValue(v) {
    if (v === null || v === undefined) return { value: '', hits: [] };
    let s = plainText(String(typeof v === 'object' ? JSON.stringify(v) : v), MAX_CELL); const hits = [];
    if (looksSecret(s)) return { value: '[secret removed]', hits: ['secret'] };
    for (const [name, re] of VALUE_RULES) { if (re.test(s)) { hits.push(name); s = s.replace(re, '[' + name + ' removed]'); } re.lastIndex = 0; }
    return { value: s, hits };
}

// Rows from pasted text: JSON (an array of objects) or CSV with a header row. Anything else is refused; nothing is guessed.
function parseRows(text, kind) {
    if (typeof text !== 'string' || !text.trim()) fail('Paste or import some data first.');
    if (Buffer.byteLength(text, 'utf8') > MAX_INPUT) fail('At most ' + MAX_INPUT + ' bytes of data.');
    let rows;
    if (kind === 'json') {
        let v; try { v = JSON.parse(text); } catch (e) { fail('The data is not valid JSON.'); }
        if (!Array.isArray(v) || !v.every(isObj)) fail('JSON data must be a list of objects.');
        const cols = []; for (const o of v.slice(0, MAX_ROWS)) for (const k of Object.keys(o)) if (!cols.includes(k)) cols.push(k);
        rows = { columns: cols, data: v.slice(0, MAX_ROWS).map((o) => cols.map((c) => (Object.prototype.hasOwnProperty.call(o, c) ? o[c] : ''))) };
        if (v.length > MAX_ROWS) fail('At most ' + MAX_ROWS + ' rows.');
    } else if (kind === 'csv') {
        let r; try { r = parseCsv(text, { maxBytes: MAX_INPUT, maxRows: MAX_ROWS + 1 }); } catch (e) { fail(e.message); }
        if (r.length < 2) fail('A header row and at least one row are expected.');
        rows = { columns: r[0].map((c) => c.trim()), data: r.slice(1) };
    } else fail('kind must be json or csv.');
    if (rows.columns.length > MAX_COLS || rows.columns.some((c) => !c)) fail('Between 1 and ' + MAX_COLS + ' named columns are expected.');
    if (new Set(rows.columns.map((c) => c.toLowerCase())).size !== rows.columns.length) fail('Column names must be different from each other.');
    return rows;
}

// -> { columns, rows, removedColumns, redactions: {rule: count}, rowCount }
function prepare(parsed, { fields, title }) {
    const names = parsed.columns.map((c) => plainText(cleanLabel(c, 60), 60));
    let chosen = fields === undefined || fields === null ? names.map((_, i) => i) : fields.map((f) => { const i = names.indexOf(f); if (i < 0) fail('There is no column "' + plainText(String(f), 40) + '".'); return i; });
    if (!Array.isArray(fields) && fields !== undefined && fields !== null) fail('fields must be a list of column names.');
    const removedColumns = []; const keep = [];
    for (const i of chosen) { if (SECRET_NAME.test(names[i])) removedColumns.push(names[i]); else keep.push(i); }
    if (!keep.length) fail('No column is left to put in the report (columns that can hold private data are removed automatically).');
    const redactions = {};
    const rows = parsed.data.map((r) => keep.map((i) => { const x = redactValue(r[i]); for (const h of x.hits) redactions[h] = (redactions[h] || 0) + 1; return x.value; }));
    const cleanTitle = plainText(cleanLabel(title || 'Report', 100), 100) || 'Report';
    if (looksSecret(cleanTitle)) fail('The title looks like a secret.');
    return { title: cleanTitle, columns: keep.map((i) => names[i]), rows, removedColumns, redactions, rowCount: rows.length };
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function render(prep, format, meta) {
    if (!FORMATS.includes(format)) fail('format must be ' + FORMATS.join(', ') + '.');
    if (format === 'csv') return [prep.columns.map(csvCell).join(','), ...prep.rows.map((r) => r.map(csvCell).join(','))].join('\n') + '\n';
    if (format === 'json') return JSON.stringify({ title: prep.title, generatedAt: meta.generatedAt, note: 'Redacted before export: ' + (prep.removedColumns.length ? 'columns removed (' + prep.removedColumns.join(', ') + '); ' : '') + 'private-looking values replaced by markers.', columns: prep.columns, rows: prep.rows.map((r) => Object.fromEntries(prep.columns.map((c, i) => [c, r[i]]))) }, null, 2) + '\n';
    // HTML: one self-contained page; no script, no external file, no link; a policy line forbids everything but inline style.
    return '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><title>' + esc(prep.title) + '</title>' +
        '<style>body{font-family:sans-serif;margin:2em}table{border-collapse:collapse}th,td{border:1px solid #888;padding:.3em .6em;text-align:left}caption{font-weight:bold;text-align:left;margin-bottom:.5em}small{color:#555}</style></head><body>' +
        '<table><caption>' + esc(prep.title) + '</caption><thead><tr>' + prep.columns.map((c) => '<th>' + esc(c) + '</th>').join('') + '</tr></thead><tbody>' +
        prep.rows.map((r) => '<tr>' + r.map((c) => '<td>' + esc(c) + '</td>').join('') + '</tr>').join('') + '</tbody></table>' +
        '<p><small>Generated ' + esc(meta.generatedAt) + ' by VSA Core Reports Studio. Private-looking values were removed automatically; check before sharing.</small></p></body></html>\n';
}

const hash = (text) => crypto.createHash('sha256').update(text).digest('hex');

module.exports = { ReportError, MAX_ROWS, MAX_COLS, FORMATS, SECRET_NAME, redactValue, parseRows, prepare, render, hash, esc };
