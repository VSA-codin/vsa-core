/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Shareable Reports Studio (spec 22.16). No capability, no network code. A report is made in two steps: "preview" returns the finished text and its hash;
// "make" needs that same hash and "confirm": true, so what is saved is exactly what you saw.

const path = require('path');
const crypto = require('crypto');
const { readJson, writeJson } = require('../_shared/store');
const R = require('./report');

const httpError = (status, message) => Object.assign(new Error(message), { status });
const MAX_BODY = 700000;
const MAX_REPORTS = 20;
const MAX_REPORT_BYTES = 400000;
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

function create({ moduleData = null, deps = {} } = {}) {
    if (!moduleData) throw new Error('this module needs its data folder (manifest "sandbox": { "data": true }).');
    const now = deps.now || Date.now;
    const file = path.join(moduleData, 'reports.json');
    let reports = []; let damaged = false;
    { const r = readJson(file, null, { maxBytes: 12 * 1024 * 1024 }); damaged = r.damaged; if (isObj(r.value) && Array.isArray(r.value.reports)) reports = r.value.reports.filter((x) => isObj(x) && typeof x.id === 'string' && typeof x.text === 'string' && R.FORMATS.includes(x.format)).slice(0, MAX_REPORTS).map((x) => ({ id: x.id.slice(0, 12), title: String(x.title).slice(0, 100), format: x.format, text: x.text, hash: String(x.hash), at: Number.isFinite(x.at) ? x.at : null, rows: Number.isInteger(x.rows) ? x.rows : 0 })); }
    const save = () => writeJson(file, { version: 1, reports });
    const wrap = (fn) => { try { return fn(); } catch (err) { if (err instanceof R.ReportError) throw httpError(400, err.message); throw err; } };
    const info = ['A report is made from data you paste or import; nothing is read from Steam or from your account.', 'Columns that can hold private data (login, token, session, SteamID, e-mail, path ...) are removed, and private-looking values are replaced by markers. This is a safety net: read the preview before you share anything.', 'Nothing is uploaded. The report is text you copy or download. There is no PDF output.'];

    function build(input) {
        const parsed = R.parseRows(input.data, input.kind);
        const prep = R.prepare(parsed, { fields: input.fields, title: input.title });
        const generatedAt = new Date(now()).toISOString();
        const text = R.render(prep, input.format, { generatedAt });
        if (Buffer.byteLength(text, 'utf8') > MAX_REPORT_BYTES) fail400('The report would be larger than ' + MAX_REPORT_BYTES + ' bytes. Choose fewer columns or rows.');
        return { prep, text, hash: R.hash(prep.title + '\n' + input.format + '\n' + text), generatedAt };
    }
    const fail400 = (m) => { throw httpError(400, m); };
    const sum = (r) => ({ id: r.id, title: r.title, format: r.format, rows: r.rows, at: r.at, bytes: Buffer.byteLength(r.text, 'utf8') });

    async function handle({ method, route, body }) {
        const input = isObj(body) ? body : {};
        if (JSON.stringify(input).length > MAX_BODY) throw httpError(413, 'Too much data.');
        if (route === 'state' && method === 'GET') return { damaged, reports: reports.map(sum), formats: R.FORMATS, limits: { rows: R.MAX_ROWS, columns: R.MAX_COLS, reports: MAX_REPORTS }, notes: info };
        if (method !== 'POST') throw httpError(405, 'Use POST.');
        if (route === 'columns') return wrap(() => { const p = R.parseRows(input.data, input.kind); return { columns: p.columns.map((c) => ({ name: c, removed: R.SECRET_NAME.test(c) })), rows: p.data.length }; });
        if (route === 'preview') return wrap(() => { const b = build(input); return { text: b.text, hash: b.hash, rows: b.prep.rowCount, removedColumns: b.prep.removedColumns, redactions: b.prep.redactions, note: 'Read this before you share it. To keep it, send "make" with this hash and "confirm": true.' }; });
        if (route === 'make') return wrap(() => {
            if (input.confirm !== true) throw httpError(400, 'Send "confirm": true after reading the preview.');
            const b = build(input);
            if (typeof input.hash !== 'string' || input.hash !== b.hash) throw httpError(409, 'The data or settings changed since the preview. Preview again and confirm what you see.');
            const rec = { id: 'r' + crypto.randomBytes(3).toString('hex'), title: b.prep.title, format: input.format, text: b.text, hash: b.hash, at: now(), rows: b.prep.rowCount };
            reports.unshift(rec); if (reports.length > MAX_REPORTS) reports.length = MAX_REPORTS; save();
            return { report: sum(rec), text: rec.text };
        });
        if (route === 'get') { const r = reports.find((x) => x.id === input.id); if (!r) throw httpError(404, 'No such report.'); return { report: sum(r), text: r.text }; }
        if (route === 'delete') { const i = reports.findIndex((x) => x.id === input.id); if (i < 0) throw httpError(404, 'No such report.'); reports.splice(i, 1); save(); return { ok: true }; }
        throw httpError(404, 'Unknown route.');
    }
    function stop() { /* no timers */ }
    return { handle, stop };
}

module.exports = { create };
