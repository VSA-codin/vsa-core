/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Walking and reading a folder through the File Access Broker capability (fileRead: roots, list, read). Read-only; it never leaves the folder the owner
// chose, because it only asks the broker, and every name it gets back is checked again before it is used as a path of this module's own.

const CHUNK = 262144;

// A relative path made of safe segments only. Used for what the broker lists and for what the owner types.
function safeRel(rel, { allowEmpty = true } = {}) {
    if (typeof rel !== 'string') return null;
    if (rel === '') return allowEmpty ? '' : null;
    if (rel.length > 240 || /[\u0000-\u001f\\]/.test(rel) || rel.startsWith('/') || /^[A-Za-z]:/.test(rel)) return null;
    const parts = rel.split('/');
    if (parts.some((p) => p === '' || p === '.' || p === '..' || p.length > 120)) return null;
    return parts.join('/');
}
const join = (a, b) => (a ? a + '/' + b : b);

// -> { files: [{ path, size, mtimeMs }], dirs: number, truncated: null | 'files' | 'depth' | 'bytes', skipped: number }
async function walk(fileRead, root, rel = '', { maxDepth = 6, maxFiles = 2000, maxBytes = 50 * 1024 * 1024, maxDirs = 5000 } = {}) {
    const files = []; let dirs = 0; let truncated = null; let skipped = 0; let bytes = 0;
    const base = safeRel(rel); if (base === null) throw new Error('The path is not valid.');
    async function visit(dir, depth) {
        if (truncated === 'files' || truncated === 'dirs') return;
        const entries = await fileRead.list(root, dir);
        for (const e of entries) {
            const name = e && typeof e.name === 'string' ? e.name : '';
            if (!safeRel(name, { allowEmpty: false })) { skipped++; continue; }
            const p = join(dir, name);
            if (e.type === 'dir') { dirs++; if (dirs > maxDirs) { truncated = 'dirs'; return; } if (depth + 1 > maxDepth) { truncated = truncated || 'depth'; continue; } await visit(p, depth + 1); if (truncated === 'dirs') return; }
            else if (e.type === 'file') {
                if (files.length >= maxFiles) { truncated = 'files'; return; }
                const size = Number.isFinite(e.size) && e.size >= 0 ? e.size : null;
                if (size !== null) bytes += size;
                if (bytes > maxBytes) { truncated = 'bytes'; return; }
                files.push({ path: p, size, mtimeMs: Number.isFinite(e.mtimeMs) ? e.mtimeMs : null });
            }
        }
    }
    await visit(base, 0);
    return { files, dirs, truncated, skipped, bytes };
}

// -> Buffer of the whole file, read in pieces; the size seen while reading must match the size given.
async function readFile(fileRead, root, rel, expectedSize) {
    const chunks = []; let offset = 0; let size = expectedSize;
    for (;;) {
        const r = await fileRead.read(root, rel, offset, CHUNK);
        if (size === null || size === undefined) size = r.size;
        if (r.size !== size) throw new Error('The file changed while it was being read: ' + rel);
        if (r.length === 0) break;
        chunks.push(Buffer.from(r.base64, 'base64')); offset += r.length;
        if (offset >= r.size) break;
    }
    const buf = Buffer.concat(chunks);
    if (buf.length !== size) throw new Error('The file changed while it was being read: ' + rel);
    return buf;
}

module.exports = { safeRel, join, walk, readFile, CHUNK };
