/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// One encrypted backup file with everything needed to move to a new machine or recover from a lost disk:
// the login tokens and settings of vsa-idle, the Rep4Rep bot's passwords/Guard secrets and its profile database.
//
// The file is encrypted with a password you type (scrypt key, AES-256-GCM). Nothing is sent anywhere; the file
// is only written to the place you name. Without the password it cannot be read, and a wrong password or any
// change to the file is detected.
//
// Layout of the file: "VSABAK1\n" | salt (16) | iv (12) | encrypted gzip(JSON) | GCM tag (16).

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const MAGIC = Buffer.from('VSABAK1\n', 'utf8');
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };
const MAX_FILES = 300;
const MAX_FILE_BYTES = 32 * 1024 * 1024;
const MAX_TOTAL_BYTES = 96 * 1024 * 1024;
const MAX_DEPTH = 4;
const MIN_PASSWORD = 8;

// What goes in, per area. "vsa" and "r4r-app" are fixed lists; "r4r-config" is the whole folder (small files).
const VSA_FILES = ['tokens.json', 'config.json', 'state.json', 'stats.json', 'notify-state.json', 'web-auth.json', 'goals.json'];
const R4R_APP_FILES = ['config.json', 'steamprofiles.db'];
const TAGS = ['vsa', 'r4r-config', 'r4r-app'];

// ---------- collecting ----------

// Leftovers of hand edits and tools (steam-2fa.json.before-remove-X.bak, notes.old, *.tmp) are never backed up:
// they often hold secrets of accounts that were removed on purpose.
function isLeftover(name) {
    return /\.(bak|old|orig|tmp|swp)$/i.test(name) || /\.before-/i.test(name) || /~$/.test(name) || /\.bak\./i.test(name);
}

function walk(dir, rel, out, depth) {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (err) { return; }
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
        if (out.length >= MAX_FILES) return;
        const abs = path.join(dir, entry.name);
        const r = rel ? rel + '/' + entry.name : entry.name;
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) { if (depth < MAX_DEPTH) walk(abs, r, out, depth + 1); continue; }
        if (entry.isFile() && !isLeftover(entry.name)) out.push({ rel: r, abs });
    }
}

// dirs: { vsa, r4rConfig, r4rApp } (folders; missing ones are skipped). Returns [{ path: "vsa/tokens.json", abs }].
function collect(dirs) {
    const list = [];
    const exists = (f) => { try { return fs.statSync(f).isFile(); } catch (err) { return false; } };

    if (dirs.vsa) for (const name of VSA_FILES) if (exists(path.join(dirs.vsa, name))) list.push({ path: 'vsa/' + name, abs: path.join(dirs.vsa, name) });
    if (dirs.r4rConfig) {
        const found = [];
        walk(dirs.r4rConfig, '', found, 1);
        found.forEach((f) => list.push({ path: 'r4r-config/' + f.rel, abs: f.abs }));
    }
    if (dirs.r4rApp) for (const name of R4R_APP_FILES) if (exists(path.join(dirs.r4rApp, name))) list.push({ path: 'r4r-app/' + name, abs: path.join(dirs.r4rApp, name) });
    return list;
}

// ---------- names ----------

// Only these shapes are accepted when reading a backup, so a crafted file cannot write outside the target folders.
function safePath(p) {
    if (typeof p !== 'string' || p.length === 0 || p.length > 200) return false;
    if (!/^[A-Za-z0-9._ \/-]+$/.test(p)) return false;
    const parts = p.split('/');
    if (parts.length < 2 || parts.some((x) => x === '' || x === '.' || x === '..' || x.startsWith(' ') || x.endsWith(' '))) return false;
    if (!TAGS.includes(parts[0])) return false;
    if (parts[0] === 'vsa') return parts.length === 2 && VSA_FILES.includes(parts[1]);
    if (parts[0] === 'r4r-app') return parts.length === 2 && R4R_APP_FILES.includes(parts[1]);
    return parts.length <= MAX_DEPTH + 1;
}

// ---------- encrypt / decrypt ----------

function deriveKey(password, salt) {
    return crypto.scryptSync(String(password), salt, 32, SCRYPT);
}

function checkPassword(password) {
    if (typeof password !== 'string' || password.length < MIN_PASSWORD) throw new Error('The backup password must have at least ' + MIN_PASSWORD + ' characters.');
}

// files: [{ path, data: Buffer, mode }]. Returns a Buffer (the whole backup file).
function seal(files, password, now = Date.now) {
    checkPassword(password);
    if (files.length === 0) throw new Error('There is nothing to back up.');
    let total = 0;
    const manifest = { version: 1, createdAt: new Date(now()).toISOString(), files: [] };
    for (const f of files) {
        if (!safePath(f.path)) throw new Error('Cannot back up this name: ' + f.path);
        if (f.data.length > MAX_FILE_BYTES) throw new Error(f.path + ' is too large for a backup.');
        total += f.data.length;
        if (total > MAX_TOTAL_BYTES) throw new Error('The files are too large for one backup.');
        manifest.files.push({ path: f.path, mode: 0o600, data: f.data.toString('base64') });
    }

    const salt = crypto.randomBytes(SALT_BYTES);
    const iv = crypto.randomBytes(IV_BYTES);
    const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(password, salt), iv);
    cipher.setAAD(MAGIC);
    const body = Buffer.concat([cipher.update(zlib.gzipSync(Buffer.from(JSON.stringify(manifest), 'utf8'))), cipher.final()]);
    return Buffer.concat([MAGIC, salt, iv, body, cipher.getAuthTag()]);
}

// Returns { createdAt, files: [{ path, data: Buffer }] }. Throws one message for a wrong password and for a damaged file
// (they cannot be told apart, on purpose).
function open(buffer, password) {
    const minimum = MAGIC.length + SALT_BYTES + IV_BYTES + TAG_BYTES + 1;
    if (!Buffer.isBuffer(buffer) || buffer.length < minimum || !buffer.subarray(0, MAGIC.length).equals(MAGIC)) {
        throw new Error('This is not a vsa-idle backup file.');
    }
    const salt = buffer.subarray(MAGIC.length, MAGIC.length + SALT_BYTES);
    const iv = buffer.subarray(MAGIC.length + SALT_BYTES, MAGIC.length + SALT_BYTES + IV_BYTES);
    const body = buffer.subarray(MAGIC.length + SALT_BYTES + IV_BYTES, buffer.length - TAG_BYTES);
    const tag = buffer.subarray(buffer.length - TAG_BYTES);

    let manifest;
    try {
        const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(password, salt), iv);
        decipher.setAAD(MAGIC);
        decipher.setAuthTag(tag);
        const packed = Buffer.concat([decipher.update(body), decipher.final()]);
        manifest = JSON.parse(zlib.gunzipSync(packed, { maxOutputLength: 4 * MAX_TOTAL_BYTES }).toString('utf8'));
    } catch (err) {
        throw new Error('Wrong password, or the backup file is damaged.');
    }

    if (!manifest || manifest.version !== 1 || !Array.isArray(manifest.files) || manifest.files.length > MAX_FILES) throw new Error('The backup has an unknown format.');
    const seen = new Set();
    const files = manifest.files.map((f) => {
        if (!f || !safePath(f.path) || typeof f.data !== 'string' || seen.has(f.path)) throw new Error('The backup contains a name that is not allowed.');
        seen.add(f.path);
        return { path: f.path, data: Buffer.from(f.data, 'base64') };
    });
    return { createdAt: typeof manifest.createdAt === 'string' ? manifest.createdAt.slice(0, 40) : null, files };
}

// What a backup holds, without touching anything: { createdAt, count, bytes, paths }.
function summarize(opened) {
    return {
        createdAt: opened.createdAt,
        count: opened.files.length,
        bytes: opened.files.reduce((sum, f) => sum + f.data.length, 0),
        paths: opened.files.map((f) => f.path)
    };
}

// ---------- restore ----------

// dirs: { vsa, r4rConfig, r4rApp }. Returns [{ path, target, exists, size }] without touching anything.
function plan(files, dirs) {
    const roots = { vsa: dirs.vsa, 'r4r-config': dirs.r4rConfig, 'r4r-app': dirs.r4rApp };
    return files.map((f) => {
        const [tag, ...rest] = f.path.split('/');
        const root = roots[tag];
        if (!root) throw new Error('No folder is known for ' + tag + '.');
        const base = path.resolve(root);
        const target = path.resolve(base, ...rest);
        if (target !== base && !target.startsWith(base + path.sep)) throw new Error('Refusing to write outside ' + tag + '.');
        let exists = false;
        try { exists = fs.statSync(target).isFile(); } catch (err) { /* not there */ }
        return { path: f.path, target, exists, size: f.data.length };
    });
}

// Writes the planned files. A file that already exists is first moved to "<name>.before-restore".
function apply(files, planned) {
    let written = 0;
    planned.forEach((item, i) => {
        fs.mkdirSync(path.dirname(item.target), { recursive: true, mode: 0o700 });
        if (item.exists) {
            try { fs.renameSync(item.target, item.target + '.before-restore'); } catch (err) { throw new Error('Could not keep the old ' + item.path + ': ' + err.code); }
        }
        const tmp = item.target + '.tmp-' + process.pid;
        fs.writeFileSync(tmp, files[i].data, { mode: 0o600 });
        try { fs.chmodSync(tmp, 0o600); } catch (err) { /* best effort */ }
        fs.renameSync(tmp, item.target);
        written++;
    });
    return written;
}

module.exports = { collect, isLeftover, seal, open, summarize, plan, apply, safePath, MIN_PASSWORD, VSA_FILES, R4R_APP_FILES };
