/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Small, dependable local storage for panel modules: one JSON file written atomically, and an append-only JSON-lines log that
// survives a killed process (a half-written last line is skipped, never fatal) and keeps itself inside a retention and a size limit.
// Only node:fs and node:path. A module gets its folder from create({ moduleData }) (manifest "sandbox": { "data": true }).

const fs = require('fs');
const path = require('path');

function ensureDir(dir) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
}

// Reads a JSON file. A missing file gives the fallback. A damaged or oversized file is moved aside (file + ".damaged", the newest one
// only) and the fallback is returned, so a bad file is neither crashed on nor silently overwritten the next time.
function readJson(file, fallback, { maxBytes = 5 * 1024 * 1024 } = {}) {
    let text;
    try {
        if (fs.statSync(file).size > maxBytes) throw Object.assign(new Error('too large'), { code: 'TOO_LARGE' });
        text = fs.readFileSync(file, 'utf8');
        return { value: JSON.parse(text), damaged: false };
    } catch (err) {
        if (err && err.code === 'ENOENT') return { value: fallback, damaged: false };
        try { fs.renameSync(file, file + '.damaged'); } catch (e) { /* cannot move it: still not used */ }
        return { value: fallback, damaged: true };
    }
}

function writeJson(file, value) {
    ensureDir(path.dirname(file));
    const tmp = file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(value) + '\n', { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, file);
}

// records: one JSON object per line, each with a numeric "t" (epoch ms).
function createJsonl(file, { maxBytes = 4 * 1024 * 1024, retentionMs = 90 * 86400000, now = Date.now } = {}) {
    let checkedTail = false;

    // A killed process can leave a last line without its newline; the next record must not be glued onto it.
    function sealTail() {
        if (checkedTail) return;
        checkedTail = true;
        let fd = null;
        try {
            fd = fs.openSync(file, 'r');
            const size = fs.fstatSync(fd).size;
            if (size === 0) return;
            const last = Buffer.alloc(1);
            fs.readSync(fd, last, 0, 1, size - 1);
            if (last[0] !== 0x0a) fs.appendFileSync(file, '\n', { mode: 0o600 });
        } catch (err) { /* no file yet */ } finally { if (fd !== null) { try { fs.closeSync(fd); } catch (e) { /* ignore */ } } }
    }

    function readAll() {
        let text = '';
        try {
            const size = fs.statSync(file).size;
            if (size > maxBytes * 4) return { records: [], skipped: 0, tooLarge: true };
            text = fs.readFileSync(file, 'utf8');
        } catch (err) { return { records: [], skipped: 0 }; }
        const records = [];
        let skipped = 0;
        for (const line of text.split('\n')) {
            if (!line.trim()) continue;
            try {
                const r = JSON.parse(line);
                if (r && typeof r === 'object' && !Array.isArray(r) && Number.isFinite(r.t)) records.push(r);
                else skipped++;
            } catch (err) { skipped++; }
        }
        return { records, skipped };
    }

    function rewrite(records) {
        ensureDir(path.dirname(file));
        const tmp = file + '.tmp-' + process.pid;
        fs.writeFileSync(tmp, records.map((r) => JSON.stringify(r)).join('\n') + (records.length ? '\n' : ''), { encoding: 'utf8', mode: 0o600 });
        fs.renameSync(tmp, file);
    }

    // Drops what is older than the retention, then the oldest records until the file fits 80 % of the size limit.
    function compact() {
        const { records } = readAll();
        const cutoff = now() - retentionMs;
        let keep = records.filter((r) => r.t >= cutoff);
        const lines = keep.map((r) => JSON.stringify(r).length + 1);
        let total = lines.reduce((a, b) => a + b, 0);
        let drop = 0;
        while (total > maxBytes * 0.8 && drop < keep.length) total -= lines[drop++];
        keep = keep.slice(drop);
        rewrite(keep);
        return keep.length;
    }

    function append(record) {
        if (!record || !Number.isFinite(record.t)) throw new Error('a record needs a numeric "t".');
        ensureDir(path.dirname(file));
        sealTail();
        fs.appendFileSync(file, JSON.stringify(record) + '\n', { encoding: 'utf8', mode: 0o600 });
        try { if (fs.statSync(file).size > maxBytes) compact(); } catch (err) { /* ignore */ }
    }

    return { append, readAll, compact, rewrite, file };
}

module.exports = { readJson, writeJson, createJsonl, ensureDir };
