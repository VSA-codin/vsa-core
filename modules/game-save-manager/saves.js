/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Game Save Manager (spec 22.11): local snapshots of save-game folders you chose, a history of versions, a check of every snapshot, and a restore
// PLAN (what would change, which files on disk are newer). Pure functions: no I/O of their own except the Buffer work.
//
// A snapshot is one data blob (all files one after another) and a manifest { files: [{ path, size, sha256, mtimeMs, offset }] }. The blob may be
// sealed with a passphrase (scrypt + AES-256-GCM, see _shared/seal.js). The files are only ever READ from the owner's folder (File Access Broker).

const crypto = require('crypto');
const { plainText, cleanLabel, parseAppId } = require('../_shared/text');
const { safeRel } = require('../_shared/filewalk');

const MAX_PROFILES = 40;
const MAX_SNAPSHOTS_PER_PROFILE = 20;
const MAX_FILES = 2000;
const MAX_TOTAL_BYTES = 50 * 1024 * 1024;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const SYSTEMS = Object.freeze(['windows', 'linux', 'mac', 'any']);

class SaveError extends Error {}
const fail = (m) => { throw new SaveError(m); };
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

// profile: { name, appid|null, system, root, path, note }. "root" is a name the owner gave with `vsa-idle file-root add`; "path" is inside it.
function cleanProfile(input, existing, now, knownRoots) {
    const name = plainText(cleanLabel(input.name === undefined && existing ? existing.name : input.name, 80), 80); if (!name) fail('A profile needs a name.');
    const system = input.system === undefined ? (existing ? existing.system : 'any') : String(input.system).toLowerCase(); if (!SYSTEMS.includes(system)) fail('system must be one of ' + SYSTEMS.join(', ') + '.');
    const root = input.root === undefined && existing ? existing.root : String(input.root || '');
    if (!/^[a-z][a-z0-9-]{1,31}$/.test(root)) fail('Choose one of the folders you shared with modules (vsa-idle file-root add).');
    if (Array.isArray(knownRoots) && !knownRoots.includes(root)) fail('"' + root + '" is not a folder shared with modules. Shared: ' + (knownRoots.join(', ') || 'none') + '.');
    const p = safeRel(input.path === undefined && existing ? existing.path : String(input.path || ''));
    if (p === null) fail('The path must be inside the shared folder: no "..", no drive letters, no backslashes.');
    let appid = existing ? existing.appid : null; if (input.appid !== undefined) { appid = input.appid === null || input.appid === '' ? null : parseAppId(input.appid); if (input.appid !== null && input.appid !== '' && appid === null) fail('appid must be a positive whole number.'); }
    return { id: existing ? existing.id : null, name, appid, system, root, path: p, note: input.note === undefined ? (existing ? existing.note : '') : plainText(String(input.note), 300), createdAt: existing ? existing.createdAt : now, updatedAt: now };
}

// files: [{ path, size, mtimeMs, data: Buffer }] -> { manifest, blob }
function pack(files) {
    if (!files.length) fail('There are no files to keep in that folder.');
    if (files.length > MAX_FILES) fail('More than ' + MAX_FILES + ' files.');
    let total = 0; let offset = 0; const entries = []; const parts = []; const seen = new Set();
    for (const f of files) {
        if (!safeRel(f.path, { allowEmpty: false })) fail('A file name is not safe: ' + plainText(String(f.path), 40));
        if (seen.has(f.path)) fail('A file appears twice: ' + plainText(f.path, 40)); seen.add(f.path);
        if (f.data.length > MAX_FILE_BYTES) fail('A file is larger than ' + MAX_FILE_BYTES / 1048576 + ' MB: ' + plainText(f.path, 40));
        total += f.data.length; if (total > MAX_TOTAL_BYTES) fail('More than ' + MAX_TOTAL_BYTES / 1048576 + ' MB in total.');
        entries.push({ path: f.path, size: f.data.length, sha256: sha(f.data), mtimeMs: Number.isFinite(f.mtimeMs) ? f.mtimeMs : null, offset }); parts.push(f.data); offset += f.data.length;
    }
    return { manifest: { files: entries, totalBytes: total }, blob: Buffer.concat(parts) };
}

// -> the same manifest checked against the blob: { ok, problems[] }
function verify(manifest, blob) {
    const problems = []; let expect = 0;
    if (!manifest || !Array.isArray(manifest.files)) return { ok: false, problems: ['the manifest is damaged'] };
    for (const f of manifest.files) {
        if (!safeRel(f.path, { allowEmpty: false }) || !Number.isSafeInteger(f.size) || !Number.isSafeInteger(f.offset) || f.offset !== expect || f.offset + f.size > blob.length) { problems.push('entry ' + plainText(String(f.path), 40) + ' is not valid'); continue; }
        if (sha(blob.subarray(f.offset, f.offset + f.size)) !== f.sha256) problems.push(plainText(f.path, 60) + ': the content does not match its checksum');
        expect += f.size;
    }
    if (expect !== blob.length) problems.push('the data is ' + (blob.length > expect ? 'longer' : 'shorter') + ' than the manifest says');
    return { ok: problems.length === 0, problems };
}

// What restoring would do, against the files that are on disk NOW (current: [{ path, size, mtimeMs }]).
// "newer-on-disk" is a conflict: the file on disk was changed after the snapshot was taken. Nothing is ever overwritten silently.
function plan(manifest, current, snapshotTakenAt) {
    const cur = new Map(current.map((f) => [f.path, f]));
    const rows = []; const names = new Set();
    for (const f of manifest.files) {
        names.add(f.path); const c = cur.get(f.path);
        if (!c) rows.push({ path: f.path, state: 'missing-on-disk', action: 'would be created' });
        else if (c.size === f.size && c.mtimeMs !== null && f.mtimeMs !== null && c.mtimeMs === f.mtimeMs) rows.push({ path: f.path, state: 'same', action: 'unchanged' });
        else if (c.mtimeMs !== null && c.mtimeMs > snapshotTakenAt) rows.push({ path: f.path, state: 'newer-on-disk', action: 'CONFLICT: the file on disk is newer than the snapshot', conflict: true });
        else rows.push({ path: f.path, state: 'differs', action: 'would be replaced by the snapshot version' });
    }
    for (const c of current) if (!names.has(c.path)) rows.push({ path: c.path, state: 'only-on-disk', action: 'not in the snapshot; left alone' });
    const count = (s) => rows.filter((r) => r.state === s).length;
    return { rows, summary: { same: count('same'), differs: count('differs'), missing: count('missing-on-disk'), newerOnDisk: count('newer-on-disk'), onlyOnDisk: count('only-on-disk') }, conflicts: rows.filter((r) => r.conflict).length };
}

module.exports = { SaveError, MAX_PROFILES, MAX_SNAPSHOTS_PER_PROFILE, MAX_FILES, MAX_TOTAL_BYTES, MAX_FILE_BYTES, SYSTEMS, cleanProfile, pack, verify, plan, sha };
