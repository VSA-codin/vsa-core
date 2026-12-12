/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Release Transparency Log and reproducible zip (spec 12.49).
//  - buildZip(root, opts): a zip of the release tree where the same files give the same bytes: names sorted, one fixed time stamp, fixed
//    modes (0644, or 0755 when the source has an execute bit), nothing from the machine that built it. The compressed bytes also depend on
//    the zlib that Node ships: a build on another Node version may differ in the compressed parts even when every file is identical, so the
//    provenance records the zlib version; the file CONTENTS (the manifest hashes) are what stays comparable.
//  - provenance: what went into the artifact (version, hash of the manifest, hash of the lock file, builder versions). It is NOT signed and it is not
//    evidence against the person who made the release: it lets someone else rebuild and compare.
//  - the log: an append-only list in release-log.json, each entry holding the hash of the one before. A cut or edited entry breaks the chain. A log
//    that travels INSIDE the release proves nothing against a malicious release; its value is a copy kept somewhere else (for example the public
//    repository) that you compare against.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const LOG_FILE = 'release-log.json';
const FIXED_TIME = Date.UTC(2026, 0, 1, 0, 0, 0); // used unless SOURCE_DATE_EPOCH (seconds) is given
const SKIP = new Set(['node_modules', '.git']);
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function dosTime(ms) {
    const d = new Date(Math.max(ms, Date.UTC(1980, 0, 1)));
    return { time: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1), date: ((d.getUTCFullYear() - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate() };
}

function listFiles(root, rel = '', out = []) {
    for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
        if (SKIP.has(e.name) && rel === '') continue;
        const r = rel ? rel + '/' + e.name : e.name;
        if (e.isSymbolicLink()) throw new Error('a symbolic link is in the release tree: ' + r);
        if (e.isDirectory()) listFiles(root, r, out); else if (e.isFile()) out.push(r);
    }
    return out;
}

function buildZip(root, { top = 'vsa-core', epochMs = null } = {}) {
    const stamp = dosTime(epochMs !== null ? epochMs : (process.env.SOURCE_DATE_EPOCH ? Number(process.env.SOURCE_DATE_EPOCH) * 1000 : FIXED_TIME));
    const files = listFiles(root).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const locals = []; const central = []; let off = 0;
    for (const rel of files) {
        const full = path.join(root, rel);
        const raw = fs.readFileSync(full);
        const exec = (fs.statSync(full).mode & 0o111) !== 0;
        const name = Buffer.from(top + '/' + rel, 'utf8');
        const body = zlib.deflateRawSync(raw, { level: 9 });
        const crc = zlib.crc32(raw) >>> 0;
        const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(8, 8); lh.writeUInt16LE(stamp.time, 10); lh.writeUInt16LE(stamp.date, 12);
        lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(name.length, 26);
        const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE((3 << 8) | 20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(8, 10); ch.writeUInt16LE(stamp.time, 12); ch.writeUInt16LE(stamp.date, 14);
        ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(name.length, 28);
        ch.writeUInt32LE(((exec ? 0o100755 : 0o100644) << 16) >>> 0, 38); ch.writeUInt32LE(off, 42);
        locals.push(lh, name, body); central.push(ch, name);
        off += 30 + name.length + body.length;
    }
    const cd = Buffer.concat(central);
    const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
    return { zip: Buffer.concat([...locals, cd, end]), files: files.length };
}

function provenance(root, zip, { name = null, commit = null } = {}) {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    const hashOf = (f) => { try { return sha256(fs.readFileSync(path.join(root, f))); } catch (err) { return null; } };
    return {
        kind: 'vsa-release-provenance', v: 1, signed: false,
        artifact: { name, sha256: sha256(zip), size: zip.length },
        source: { version: pkg.version, commit: commit || process.env.VSA_SOURCE_COMMIT || null, manifestSha256: hashOf('integrity-manifest.json'), lockSha256: hashOf('package-lock.json'), packageJsonSha256: hashOf('package.json') },
        builder: { tool: 'scripts/build-release.js', node: process.version, zlib: process.versions.zlib, platform: process.platform + '/' + process.arch },
        note: 'Not signed. The same files give the same file hashes on any machine; the zip bytes also depend on the zlib version. Rebuild and compare manifestSha256 and lockSha256 first, then the zip hash.'
    };
}

const entryHash = (e) => sha256(JSON.stringify({ version: e.version, at: e.at, artifactSha256: e.artifactSha256, manifestSha256: e.manifestSha256, note: e.note, prev: e.prev }));

function readLog(root) { try { const l = JSON.parse(fs.readFileSync(path.join(root, LOG_FILE), 'utf8')); return l && Array.isArray(l.entries) ? l : { entries: [] }; } catch (err) { return { entries: [] }; } }

// Adds one entry (a version that is already in the log is refused: a release is never re-written, a new version is added instead).
function appendEntry(root, { version, artifactSha256, manifestSha256, note = '', at = new Date().toISOString().slice(0, 10) }) {
    const log = readLog(root);
    if (log.entries.some((e) => e.version === version)) throw new Error('version ' + version + ' is already in the release log; the log is append-only');
    if (!/^[0-9a-f]{64}$/.test(String(artifactSha256))) throw new Error('artifactSha256 must be a SHA-256 in hex');
    const prev = log.entries.length ? log.entries[log.entries.length - 1].hash : null;
    const e = { version, at, artifactSha256, manifestSha256: manifestSha256 || null, note: String(note).slice(0, 300), prev };
    e.hash = entryHash(e);
    log.entries.push(e);
    require('./atomic-write').writeAtomic(path.join(root, LOG_FILE), JSON.stringify({ note: 'Append-only. Every entry holds the hash of the one before it. A copy kept somewhere else is what makes it useful.', entries: log.entries }, null, 2) + '\n', { mode: 0o644 });
    return e;
}

// -> { ok, entries, problems }. anchor: an expected hash of the LAST entry that you got from somewhere else.
function verifyLog(root, { anchor = null } = {}) {
    const log = readLog(root); const problems = [];
    let prev = null;
    log.entries.forEach((e, i) => {
        if (e.prev !== prev) problems.push('entry ' + (i + 1) + ' (' + e.version + '): the link to the entry before it is wrong');
        if (e.hash !== entryHash(e)) problems.push('entry ' + (i + 1) + ' (' + e.version + '): its hash does not match its content');
        prev = e.hash;
    });
    const last = log.entries.length ? log.entries[log.entries.length - 1].hash : null;
    if (anchor && anchor !== last) problems.push('the last entry is ' + String(last).slice(0, 12) + ', not the ' + String(anchor).slice(0, 12) + ' you hold: entries were removed, changed or added');
    return { ok: problems.length === 0, entries: log.entries.length, last, problems };
}

module.exports = { buildZip, provenance, appendEntry, verifyLog, readLog, listFiles, sha256, LOG_FILE };
