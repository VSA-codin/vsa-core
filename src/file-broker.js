/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// File Access Broker (spec 24.4): the only way Core hands a save game, a storage folder or an export file to a module or a tool.
// Read-only in this version. A module never gets a general file-system permission; it names a root the OWNER chose and a relative path.
//
// Rules, all checked here:
//  - roots are chosen by the owner (absolute folders); each is resolved with realpath once when opened;
//  - a requested path is relative; ".." , absolute paths, drive letters, NUL and backslash tricks are refused before touching the disk;
//  - the real path of the target (symlinks resolved) must be inside the real path of its root, so a link that leads outside is refused;
//  - only regular files are read (no devices, sockets, pipes, directories); a link at the last step is refused as well (lstat);
//  - limits: a file up to maxBytes (default 4 MB), a listing up to 500 entries, a path up to 260 characters, at most 30 reads a minute;
//  - nothing can be written, renamed or deleted through it (there is no such function);
//  - every call - allowed or refused - is passed to the audit callback with the root name and the relative path (never file content).
//
// Known limit: between the check and the read a file can still be swapped by someone who can write inside the root (a race that cannot be closed
// without O_NOFOLLOW on every path component). The read opens the file and checks the opened file's real path again (fstat + realpath of the
// path after open), which narrows it but does not prove it away. Save games are the owner's own data, so this is a hardening step, not a sandbox.

const fs = require('fs');
const path = require('path');

const MAX_BYTES = 4 * 1024 * 1024;
const MAX_ENTRIES = 500;
const MAX_PATH = 260;
const PER_MINUTE = 30;
const ROOT_NAME = /^[a-z][a-z0-9-]{1,31}$/;

class BrokerError extends Error { constructor(code, message) { super(message); this.name = 'FileBrokerError'; this.code = code; } }

const inside = (root, target) => target === root || target.startsWith(root.endsWith(path.sep) ? root : root + path.sep);

// roots: { name: absoluteFolder }. audit: (event, data) => void. Throws when a root is not an existing folder.
function createFileBroker({ roots, audit = () => {}, maxBytes = MAX_BYTES, now = Date.now, fsApi = fs, perMinute = PER_MINUTE } = {}) {
    const real = new Map();
    for (const [name, dir] of Object.entries(roots || {})) {
        if (!ROOT_NAME.test(name)) throw new Error('bad root name: ' + name);
        if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw new Error('root "' + name + '" must be an absolute folder');
        const r = fsApi.realpathSync(dir);
        if (!fsApi.statSync(r).isDirectory()) throw new Error('root "' + name + '" is not a folder');
        real.set(name, r);
    }
    let windowStart = 0; let count = 0;
    const note = (event, data) => { try { audit(event, data); } catch (err) { /* the audit callback must not break the broker */ } };
    const fail = (op, root, rel, code, message) => { note('file-broker.' + op + '.refused', { root, path: String(rel).slice(0, 80), code }); throw new BrokerError(code, message); };

    function limit(op, root, rel) {
        const t = now();
        if (t - windowStart >= 60000) { windowStart = t; count = 0; }
        if (++count > perMinute) fail(op, root, rel, 'RATE', 'too many file requests; try again in a minute');
    }

    function resolve(op, root, rel) {
        const base = real.get(root);
        if (!base) fail(op, root, rel, 'NO_ROOT', 'unknown root');
        if (typeof rel !== 'string' || rel.length > MAX_PATH) fail(op, root, rel, 'BAD_PATH', 'the path is not valid');
        if (rel !== '' && (/[\u0000-\u001f]/.test(rel) || rel.includes('\\') || path.isAbsolute(rel) || /^[A-Za-z]:/.test(rel) || rel.split('/').some((p) => p === '..'))) fail(op, root, rel, 'BAD_PATH', 'the path is not valid');
        const joined = path.join(base, rel);
        if (!inside(base, joined)) fail(op, root, rel, 'OUTSIDE', 'the path leaves the folder');
        return { base, joined };
    }

    function realInside(op, root, rel, base, joined) {
        let r;
        try { r = fsApi.realpathSync(joined); } catch (err) { fail(op, root, rel, 'NOT_FOUND', 'not found'); }
        if (!inside(base, r)) fail(op, root, rel, 'OUTSIDE', 'the path leaves the folder');
        return r;
    }

    function readFile(root, rel) {
        limit('read', root, rel);
        const { base, joined } = resolve('read', root, rel);
        let lst;
        try { lst = fsApi.lstatSync(joined); } catch (err) { fail('read', root, rel, 'NOT_FOUND', 'not found'); }
        if (lst.isSymbolicLink()) fail('read', root, rel, 'SYMLINK', 'links are not followed');
        if (!lst.isFile()) fail('read', root, rel, 'NOT_FILE', 'not a regular file');
        if (lst.size > maxBytes) fail('read', root, rel, 'TOO_BIG', 'the file is larger than ' + maxBytes + ' bytes');
        realInside('read', root, rel, base, joined);
        let fd;
        try {
            fd = fsApi.openSync(joined, 'r');
            const st = fsApi.fstatSync(fd);
            if (!st.isFile() || st.size > maxBytes) fail('read', root, rel, 'TOO_BIG', 'not a regular file or too large');
            realInside('read', root, rel, base, joined);
            const buf = Buffer.alloc(st.size);
            let off = 0;
            while (off < st.size) { const n = fsApi.readSync(fd, buf, off, st.size - off, off); if (n <= 0) break; off += n; }
            note('file-broker.read', { root, path: rel.slice(0, 80), bytes: off });
            return buf.subarray(0, off);
        } finally { if (fd !== undefined) { try { fsApi.closeSync(fd); } catch (err) { /* closed */ } } }
    }

    // A piece of a file: { size, offset, data }. Same checks as readFile; the file may be larger than maxBytes (a save game), only the piece
    // (at most 256 KB) is read, so a module's answer stays small. A file larger than 512 MB is refused.
    function readRange(root, rel, offset = 0, length = 262144) {
        limit('read', root, rel);
        const { base, joined } = resolve('read', root, rel);
        if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 1 || length > 262144) fail('read', root, rel, 'BAD_RANGE', 'the range is not valid');
        let lst;
        try { lst = fsApi.lstatSync(joined); } catch (err) { fail('read', root, rel, 'NOT_FOUND', 'not found'); }
        if (lst.isSymbolicLink()) fail('read', root, rel, 'SYMLINK', 'links are not followed');
        if (!lst.isFile()) fail('read', root, rel, 'NOT_FILE', 'not a regular file');
        if (lst.size > 512 * 1024 * 1024) fail('read', root, rel, 'TOO_BIG', 'the file is larger than 512 MB');
        realInside('read', root, rel, base, joined);
        let fd;
        try {
            fd = fsApi.openSync(joined, 'r');
            const st = fsApi.fstatSync(fd);
            if (!st.isFile()) fail('read', root, rel, 'NOT_FILE', 'not a regular file');
            realInside('read', root, rel, base, joined);
            const want = Math.max(0, Math.min(length, st.size - offset));
            const buf = Buffer.alloc(want);
            let off = 0;
            while (off < want) { const n = fsApi.readSync(fd, buf, off, want - off, offset + off); if (n <= 0) break; off += n; }
            note('file-broker.read', { root, path: rel.slice(0, 80), bytes: off });
            return { size: st.size, offset, data: buf.subarray(0, off) };
        } finally { if (fd !== undefined) { try { fsApi.closeSync(fd); } catch (err) { /* closed */ } } }
    }

    // -> [{ name, type: 'file'|'dir', size|null, mtimeMs|null }]; links and special files are left out.
    function list(root, rel = '') {
        limit('list', root, rel);
        const { base, joined } = resolve('list', root, rel);
        const r = realInside('list', root, rel, base, joined);
        let names;
        try { names = fsApi.readdirSync(r, { withFileTypes: true }); } catch (err) { fail('list', root, rel, 'NOT_DIR', 'not a folder'); }
        const out = [];
        for (const d of names.sort((a, b) => (a.name < b.name ? -1 : 1))) {
            if (out.length >= MAX_ENTRIES) break;
            if (d.isSymbolicLink()) continue;
            if (d.isDirectory()) out.push({ name: d.name, type: 'dir', size: null, mtimeMs: null });
            else if (d.isFile()) { let size = null; let mtimeMs = null; try { const st = fsApi.lstatSync(path.join(r, d.name)); size = st.size; mtimeMs = Math.round(st.mtimeMs); } catch (err) { /* gone */ } out.push({ name: d.name, type: 'file', size, mtimeMs }); }
        }
        note('file-broker.list', { root, path: rel.slice(0, 80), entries: out.length });
        return out;
    }

    return { readFile, readRange, list, roots: () => Array.from(real.keys()), readOnly: true };
}

module.exports = { createFileBroker, BrokerError, MAX_BYTES, MAX_ENTRIES, PER_MINUTE };
