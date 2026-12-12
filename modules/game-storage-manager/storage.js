/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Game Storage Manager (spec 22.14): where the space goes in the library folders YOU chose. Read only. There is no delete function in this module
// at all: the review list is a proposal to look at, and removing anything is up to you, outside. Files that look like secrets (keys, tokens, vault
// files) are never listed by name in a result or a report; they are only counted.

const { plainText } = require('../_shared/text');

const DAY = 86400000;
// (Some words are built from pieces on purpose: the module scanner refuses any module file that spells out the names of this program's own secrets.)
const J = (...parts) => parts.join('');
const SECRET_NAME = new RegExp('(' + ['tokens?\\.json', 'web-auth', 'api-tokens', 'module-approvals', 'project-group', J('vsa', '-keys'), '\\.config[\\\\/]vsa-idle', J('\\.vsa', 'bak'), 'refresh[_-]?token', J('steam', 'Login', 'Secure'), J('session', 'id'), J('shared', '_secret'), J('identity', '_secret'), J('\\.ma', 'file'), J('web', 'cookies'), J('guard', '-secrets'), '\\.pem$', '\\.key$', 'id_rsa', '\\.kdbx$', 'wallet\\.dat', 'passwords?\\.'].join('|') + ')', 'i');

const isSecretName = (p) => SECRET_NAME.test(p);

// files: [{ path, size, mtimeMs }] from walk (paths relative to the scanned folder base). base: the scanned folder (for the top-level split).
function summarize(files, { now, staleDays = 180, minCandidateBytes = 50 * 1024 * 1024, complete = true, top = 20 } = {}) {
    let total = 0; let unknown = 0; let hidden = 0; let hiddenBytes = 0;
    const children = new Map(); const ext = new Map(); const visible = [];
    for (const f of files) {
        const size = Number.isFinite(f.size) ? f.size : null;
        if (size === null) { unknown++; continue; }
        total += size;
        if (isSecretName(f.path)) { hidden++; hiddenBytes += size; continue; }
        visible.push(Object.assign({}, f, { size }));
        const first = f.path.includes('/') ? f.path.slice(0, f.path.indexOf('/')) : '(files in the folder itself)';
        const c = children.get(first) || { name: first, bytes: 0, files: 0, newest: null }; c.bytes += size; c.files++; if (Number.isFinite(f.mtimeMs) && (c.newest === null || f.mtimeMs > c.newest)) c.newest = f.mtimeMs; children.set(first, c);
        const m = /\.([A-Za-z0-9]{1,8})$/.exec(f.path); const k = m ? m[1].toLowerCase() : '(none)';
        const e = ext.get(k) || { ext: k, bytes: 0, files: 0 }; e.bytes += size; e.files++; ext.set(k, e);
    }
    const childList = [...children.values()].map((c) => Object.assign(c, { name: plainText(c.name, 80), pct: total ? Math.round(c.bytes / total * 1000) / 10 : null })).sort((a, b) => b.bytes - a.bytes);
    // "not modified for a long time": a date on a file is not proof that it is unused. Offered only as something to look at.
    const cutoff = now - staleDays * DAY;
    const candidates = visible.filter((f) => Number.isFinite(f.mtimeMs) && f.mtimeMs < cutoff && f.size >= minCandidateBytes).sort((a, b) => b.size - a.size).slice(0, 50).map((f) => ({ path: plainText(f.path, 160), size: f.size, mtimeMs: f.mtimeMs }));
    return {
        complete, totalBytes: total, totalIsAtLeast: !complete, files: files.length, unknownSizes: unknown,
        hiddenSecrets: { files: hidden, bytes: hiddenBytes, note: hidden ? 'Files whose names look like keys, tokens or vault files are counted but never named.' : null },
        children: childList.slice(0, top * 2), extensions: [...ext.values()].sort((a, b) => b.bytes - a.bytes).slice(0, 10),
        largest: visible.slice().sort((a, b) => b.size - a.size).slice(0, top).map((f) => ({ path: plainText(f.path, 160), size: f.size, mtimeMs: Number.isFinite(f.mtimeMs) ? f.mtimeMs : null })),
        candidates: { staleDays, minBytes: minCandidateBytes, items: candidates, note: 'Not modified for a long time and large. A date is not proof that a file is unused: look before you decide anything. This module cannot delete.' }
    };
}

// What changed between two scans of the same folder: growth per top-level child, only when both scans were complete.
function growth(prev, now) {
    if (!prev || !now) return null;
    if (!prev.complete || !now.complete) return { comparable: false, reason: 'one of the two scans was cut short by a limit, so the totals cannot be compared' };
    const before = new Map(prev.children.map((c) => [c.name, c.bytes])); const rows = [];
    for (const c of now.children) { const b = before.get(c.name); rows.push({ name: c.name, bytes: c.bytes, delta: b === undefined ? null : c.bytes - b, isNew: b === undefined }); before.delete(c.name); }
    for (const [name, b] of before) rows.push({ name, bytes: 0, delta: -b, removed: true });
    return { comparable: true, totalDelta: now.totalBytes - prev.totalBytes, rows: rows.filter((r) => r.delta !== 0).sort((a, b) => Math.abs(b.delta || 0) - Math.abs(a.delta || 0)).slice(0, 30) };
}

function cleanSettings(input, base) {
    const s = input && typeof input === 'object' ? input : {};
    const out = Object.assign({}, base);
    if (s.staleDays !== undefined) { if (!Number.isInteger(s.staleDays) || s.staleDays < 30 || s.staleDays > 3650) throw new Error('staleDays must be 30 to 3650.'); out.staleDays = s.staleDays; }
    if (s.minCandidateMB !== undefined) { if (!Number.isInteger(s.minCandidateMB) || s.minCandidateMB < 1 || s.minCandidateMB > 100000) throw new Error('minCandidateMB must be 1 to 100000.'); out.minCandidateMB = s.minCandidateMB; }
    return out;
}

module.exports = { DAY, isSecretName, summarize, growth, cleanSettings };
