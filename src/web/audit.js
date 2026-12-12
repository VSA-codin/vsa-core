/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// The panel's audit trail (spec 12.10: "history of actions" per person): who did what, when, and whether it was allowed.
// One line per state-changing request and per refusal: time, user, role, method, route, status. NO request body, no address, no data.
// A file of its own (web-audit.jsonl, mode 600), kept to about 1 MB plus one older file.

const fs = require('fs');
const path = require('path');

const MAX_BYTES = 1024 * 1024;

function createAudit({ dir, now = () => new Date() }) {
    const file = path.join(dir, 'web-audit.jsonl');
    function add({ user, role, method, route, status }) {
        try {
            fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
            try { if (fs.statSync(file).size > MAX_BYTES) fs.renameSync(file, file + '.1'); } catch (err) { /* no file yet */ }
            const clean = (v, n) => String(v).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, n);
            fs.appendFileSync(file, JSON.stringify({ t: now().toISOString(), user: clean(user, 64), role: clean(role, 20), m: clean(method, 8), r: clean(route, 120), s: status }) + '\n', { mode: 0o600 });
        } catch (err) { /* the audit trail must never break a request */ }
    }
    function last(n = 200, only = null) {
        let text = '';
        try { text = fs.readFileSync(file, 'utf8'); } catch (err) { return []; }
        const out = [];
        for (const line of text.split('\n').slice(-Math.min(Math.max(n, 1), 1000) - 1)) {
            if (!line.trim()) continue;
            try { const e = JSON.parse(line); if (!only || e.user === only) out.push(e); } catch (err) { /* skip a damaged line */ }
        }
        return out;
    }
    return { add, last, file };
}

module.exports = { createAudit };
