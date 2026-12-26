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
const { getVault } = require('./vault');

const MAGIC = Buffer.from('VSABAK1\n', 'utf8');
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };
const MAX_FILES = 300;
const MAX_FILE_BYTES = 32 * 1024 * 1024;
const MAX_TOTAL_BYTES = 96 * 1024 * 1024;
const MAX_DEPTH = 4;
const MIN_PASSWORD = 16; // for new backups (version 1 allowed 8)

// What goes in, per area. "vsa" and "r4r-app" are fixed lists; "r4r-config" is the whole folder (small files).
const VSA_FILES = ['tokens.json', 'config.json', 'state.json', 'stats.json', 'farm-history.json', 'library-meta.json', 'notification-inbox.json', 'module-manifest-history.json', 'notify-state.json', 'web-auth.json', 'goals.json', 'rep4rep.json', 'rep4rep-history.json', 'rep4rep-key', 'account-keys.json', 'account-scope.json'];
const R4R_APP_FILES = ['config.json', 'steamprofiles.db'];
const TAGS = ['vsa', 'r4r-config', 'r4r-app', 'r4r-control']; // r4r-control: only when the control folder is outside r4r-config (a container)

// ---------- collecting ----------

// Leftovers of hand edits and tools (steam-2fa.json.before-remove-X.bak, notes.old, *.tmp) are never backed up:
// they often hold secrets of accounts that were removed on purpose.
function isLeftover(name) {
    return /\.(bak|old|orig|tmp|swp)$/i.test(name) || /\.before-/i.test(name) || /~$/.test(name) || /\.bak\./i.test(name) ||
        /\.(prev|last-good)$/i.test(name) || /\.(damaged|broken)-/i.test(name);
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

// dirs: { vsa, r4rConfig, r4rApp, r4rControl? } (folders; missing ones are skipped). Returns [{ path: "vsa/tokens.json", abs }].
function collect(dirs) {
    const list = [];
    const exists = (f) => { try { return fs.statSync(f).isFile(); } catch (err) { return false; } };

    if (dirs.vsa) for (const name of VSA_FILES) if (exists(path.join(dirs.vsa, name))) list.push({ path: 'vsa/' + name, abs: path.join(dirs.vsa, name) });
    if (dirs.r4rConfig) {
        const found = [];
        walk(dirs.r4rConfig, '', found, 1);
        found.forEach((f) => list.push({ path: 'r4r-config/' + f.rel, abs: f.abs }));
    }
    if (dirs.r4rControl) {
        const found = [];
        walk(dirs.r4rControl, '', found, 1);
        found.forEach((f) => list.push({ path: 'r4r-control/' + f.rel, abs: f.abs }));
    }
    // The leftovers of the old separate bot (before 0.32.0); nothing is written there any more, a purge (r4r purge-old) removes them.
    if (dirs.r4rApp) for (const name of R4R_APP_FILES) if (exists(path.join(dirs.r4rApp, name))) list.push({ path: 'r4r-app/' + name, abs: path.join(dirs.r4rApp, name) });
    return list;
}

// ---------- sealed files ----------

// Files that the vault seals on disk. A backup holds them in plain form (the backup has its own password and must open on
// another machine, which has other keys); a restore seals them again with the keys of the machine they are restored to.
// The session columns of steamprofiles.db stay sealed with this machine's key: on another machine those sessions are simply
// not opened, and the bot signs the accounts in again.
function secretKind(name) {
    if (name === 'vsa/tokens.json') return { type: 'file', domain: 'sessions', aad: 'sessions|vsa/tokens.json' };
    if (name === 'vsa/rep4rep.json') return { type: 'file', domain: 'sessions', aad: 'sessions|vsa/rep4rep.json' };
    if (name === 'vsa/account-keys.json') return { type: 'file', domain: 'sessions', aad: 'sessions|vsa/account-keys.json' };
    if (name === 'vsa/rep4rep-key') return { type: 'file', domain: 'sessions', aad: 'sessions|vsa/rep4rep-key' };
    if (name === 'r4r-config/steam-passwords.json') return { type: 'file', domain: 'sessions', aad: 'sessions|r4r/steam-passwords.json' };
    if (name === 'r4r-config/steam-2fa.json') return { type: 'file', domain: 'guard', aad: 'guard|r4r/steam-2fa.json' };
    if (name === 'r4r-config/panel/qr-sessions.json') return { type: 'file', domain: 'sessions', aad: 'sessions|r4r/qr-sessions.json' };
    const pending = /^r4r-config\/([^/]+)\.2fa-pending\.json$/.exec(name);
    if (pending) return { type: 'file', domain: 'guard', aad: 'guard|r4r/pending/' + pending[1] };
    if (name === 'r4r-app/config.json') return { type: 'api-token' };
    if (name === 'vsa/config.json') return { type: 'config' }; // the message bot token and the backup password inside it (src/config-secrets.js)
    return null;
}

const API_TOKEN_AAD = 'sessions|r4r/config.json#apiToken';

// The bytes of a file as they go into a backup.
function readEntry(entry) {
    const raw = fs.readFileSync(entry.abs);
    const kind = secretKind(entry.path);
    if (!kind) return raw;
    const vault = getVault();
    const text = raw.toString('utf8');
    if (kind.type === 'file') {
        return vault.isSealed(text.trim()) ? Buffer.from(vault.open(kind.domain, kind.aad, text.trim()), 'utf8') : raw;
    }
    if (kind.type === 'config') {
        try {
            const cs = require('./config-secrets');
            const config = JSON.parse(text);
            if (cs.inspect(config).sealed.length === 0) return raw;
            return Buffer.from(JSON.stringify(cs.openSecrets(config, vault), null, 2) + '\n', 'utf8');
        } catch (err) {
            if (err instanceof SyntaxError) return raw;
            throw err;
        }
    }
    try {
        const config = JSON.parse(text);
        if (config && vault.isSealed(config.apiToken)) {
            config.apiToken = vault.open('sessions', API_TOKEN_AAD, config.apiToken);
            return Buffer.from(JSON.stringify(config, null, 2) + '\n', 'utf8');
        }
    } catch (err) {
        if (err instanceof SyntaxError) return raw; // a file that is not JSON is backed up as it is
        throw err;
    }
    return raw;
}

// The bytes of a file as they are written on restore: sealed again where this machine seals that file.
function restoreBytes(name, data) {
    const kind = secretKind(name);
    if (!kind) return data;
    const vault = getVault();
    const text = data.toString('utf8');
    if (kind.type === 'file') return vault.isSealed(text.trim()) ? data : Buffer.from(vault.seal(kind.domain, kind.aad, text.trim()) + '\n', 'utf8');
    if (kind.type === 'config') {
        try {
            const cs = require('./config-secrets');
            const config = JSON.parse(text);
            if (cs.inspect(config).plain.length === 0) return data;
            return Buffer.from(JSON.stringify(cs.sealSecrets(config, vault).raw, null, 2) + '\n', 'utf8');
        } catch (err) { return data; }
    }
    try {
        const config = JSON.parse(text);
        if (config && typeof config.apiToken === 'string' && config.apiToken && !vault.isSealed(config.apiToken) && !/^YOUR_/i.test(config.apiToken)) {
            config.apiToken = vault.seal('sessions', API_TOKEN_AAD, config.apiToken);
            return Buffer.from(JSON.stringify(config, null, 2) + '\n', 'utf8');
        }
    } catch (err) { /* written as it is */ }
    return data;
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

// Two formats are read. New backups are always written in VSABAK2:
//   "VSABAK2\n" | header length (2 bytes, big endian) | header (JSON: version, kdf and its parameters, salt, iv) | encrypted gzip(JSON) | GCM tag (16)
// The whole header (magic, length, parameters) is the authenticated data of the encryption, so a changed parameter fails the check.
// The parameters are read BEFORE the password is used, so they are limited first: a crafted file cannot ask for gigabytes or minutes of work.
// VSABAK1 (older files, scrypt 2^15, no hashes) is opened as before and never written again.
const MAGIC2 = Buffer.from('VSABAK2\n', 'utf8');
const KDF_V2 = { N: 1 << 17, r: 8, p: 1 };
const KDF_LIMITS = { Nmin: 1 << 15, Nmax: 1 << 18, r: 8, p: 1 };
const HEADER_MAX = 400;
const MAX_UNPACKED = 4 * MAX_TOTAL_BYTES;
const MIN_PASSWORD_LEGACY = 8; // what version 1 accepted; shown by the checks so an old short password gets a clear message

// scrypt needs 128 * N * r bytes: 128 MiB at 2^17, 256 MiB at the largest accepted value 2^18.
function kdf(password, salt, N, r, p) {
    return crypto.scryptSync(String(password), salt, 32, { N, r, p, maxmem: 384 * 1024 * 1024 });
}

function deriveKey(password, salt) {
    return crypto.scryptSync(String(password), salt, 32, SCRYPT);
}

function checkPassword(password, minimum = MIN_PASSWORD) {
    if (typeof password !== 'string' || password.length < minimum) throw new Error('The backup password must have at least ' + minimum + ' characters.');
}

// files: [{ path, data: Buffer }]. Returns a Buffer (the whole backup file). Options: { version: 1 } only for tests of the old reader.
function seal(files, password, now = Date.now, options = {}) {
    const version = options.version === 1 ? 1 : 2;
    checkPassword(password, version === 1 ? MIN_PASSWORD_LEGACY : MIN_PASSWORD);
    if (files.length === 0) throw new Error('There is nothing to back up.');
    if (files.length > MAX_FILES) throw new Error('There are too many files for one backup.');
    let total = 0;
    const manifest = { version, createdAt: new Date(now()).toISOString(), files: [] };
    const seen = new Set();
    for (const f of files) {
        if (!safePath(f.path)) throw new Error('Cannot back up this name: ' + f.path);
        if (seen.has(f.path)) throw new Error('The same name twice: ' + f.path);
        seen.add(f.path);
        if (f.data.length > MAX_FILE_BYTES) throw new Error(f.path + ' is too large for a backup.');
        total += f.data.length;
        if (total > MAX_TOTAL_BYTES) throw new Error('The files are too large for one backup.');
        const entry = { path: f.path, mode: 0o600 };
        if (version === 2) { entry.size = f.data.length; entry.sha256 = crypto.createHash('sha256').update(f.data).digest('hex'); }
        entry.data = f.data.toString('base64');
        manifest.files.push(entry);
    }
    const packed = zlib.gzipSync(Buffer.from(JSON.stringify(manifest), 'utf8'));
    const iv = crypto.randomBytes(IV_BYTES);
    const salt = crypto.randomBytes(SALT_BYTES);

    if (version === 1) {
        const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(password, salt), iv);
        cipher.setAAD(MAGIC);
        const body = Buffer.concat([cipher.update(packed), cipher.final()]);
        return Buffer.concat([MAGIC, salt, iv, body, cipher.getAuthTag()]);
    }
    const header = Buffer.from(JSON.stringify({ v: 2, kdf: 'scrypt', N: KDF_V2.N, r: KDF_V2.r, p: KDF_V2.p, salt: salt.toString('base64'), iv: iv.toString('base64') }), 'utf8');
    const length = Buffer.alloc(2);
    length.writeUInt16BE(header.length);
    const aad = Buffer.concat([MAGIC2, length, header]);
    const cipher = crypto.createCipheriv('aes-256-gcm', kdf(password, salt, KDF_V2.N, KDF_V2.r, KDF_V2.p), iv);
    cipher.setAAD(aad);
    const body = Buffer.concat([cipher.update(packed), cipher.final()]);
    return Buffer.concat([aad, body, cipher.getAuthTag()]);
}

const BAD_PASSWORD = 'Wrong password, or the backup file is damaged.';

function strictBase64(text) {
    if (typeof text !== 'string' || text.length > Math.ceil(MAX_FILE_BYTES / 3) * 4 + 4) return null;
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.length % 4 !== 0) return null;
    const data = Buffer.from(text, 'base64');
    return data.toString('base64') === text ? data : null; // canonical form only
}

function parseHeader(buffer) {
    if (buffer.length < MAGIC2.length + 2 + TAG_BYTES + 1) throw new Error('This is not a vsa-idle backup file.');
    const length = buffer.readUInt16BE(MAGIC2.length);
    if (length < 20 || length > HEADER_MAX || MAGIC2.length + 2 + length + TAG_BYTES >= buffer.length) throw new Error('The backup has an unknown format.');
    let header;
    try { header = JSON.parse(buffer.subarray(MAGIC2.length + 2, MAGIC2.length + 2 + length).toString('utf8')); } catch (err) { throw new Error('The backup has an unknown format.'); }
    const keys = Object.keys(header || {}).sort().join(',');
    if (!header || typeof header !== 'object' || keys !== 'N,iv,kdf,p,r,salt,v' || header.v !== 2 || header.kdf !== 'scrypt') throw new Error('The backup has an unknown format.');
    const power = Number.isInteger(header.N) && header.N >= KDF_LIMITS.Nmin && header.N <= KDF_LIMITS.Nmax && (header.N & (header.N - 1)) === 0;
    if (!power || header.r !== KDF_LIMITS.r || header.p !== KDF_LIMITS.p) throw new Error('The backup asks for key settings this program does not accept.');
    const salt = strictBase64(header.salt);
    const iv = strictBase64(header.iv);
    if (!salt || salt.length !== SALT_BYTES || !iv || iv.length !== IV_BYTES) throw new Error('The backup has an unknown format.');
    return { header, salt, iv, aadEnd: MAGIC2.length + 2 + length };
}

// Returns { createdAt, version, files: [{ path, data: Buffer }] }. Throws one message for a wrong password and for a damaged file
// (they cannot be told apart, on purpose).
function open(buffer, password) {
    if (Buffer.isBuffer(buffer) && buffer.length > MAX_TOTAL_BYTES * 2) throw new Error('This file is too large to be a backup.');
    if (Buffer.isBuffer(buffer) && buffer.length >= MAGIC2.length && buffer.subarray(0, MAGIC2.length).equals(MAGIC2)) return openV2(buffer, password);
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
        manifest = JSON.parse(zlib.gunzipSync(packed, { maxOutputLength: MAX_UNPACKED }).toString('utf8'));
    } catch (err) {
        throw new Error(BAD_PASSWORD);
    }
    return readManifest(manifest, 1);
}

function openV2(buffer, password) {
    const { header, salt, iv, aadEnd } = parseHeader(buffer);
    const body = buffer.subarray(aadEnd, buffer.length - TAG_BYTES);
    const tag = buffer.subarray(buffer.length - TAG_BYTES);
    let manifest;
    try {
        const decipher = crypto.createDecipheriv('aes-256-gcm', kdf(password, salt, header.N, header.r, header.p), iv);
        decipher.setAAD(buffer.subarray(0, aadEnd));
        decipher.setAuthTag(tag);
        const packed = Buffer.concat([decipher.update(body), decipher.final()]);
        manifest = JSON.parse(zlib.gunzipSync(packed, { maxOutputLength: MAX_UNPACKED }).toString('utf8'));
    } catch (err) {
        throw new Error(BAD_PASSWORD);
    }
    return readManifest(manifest, 2);
}

// The same checks for both versions; version 2 adds sizes and hashes, unknown fields and non-canonical Base64 are refused.
function readManifest(manifest, version) {
    const bad = (text) => { throw new Error(text || 'The backup has an unknown format.'); };
    if (!manifest || typeof manifest !== 'object' || manifest.version !== version || !Array.isArray(manifest.files) || manifest.files.length === 0 || manifest.files.length > MAX_FILES) bad();
    const topAllowed = ['version', 'createdAt', 'files'];
    if (version === 2 && Object.keys(manifest).some((k) => !topAllowed.includes(k))) bad();
    const fileKeys = version === 2 ? 'data,mode,path,sha256,size' : null;
    const seen = new Set();
    let total = 0;
    const files = manifest.files.map((f) => {
        if (!f || typeof f !== 'object' || !safePath(f.path) || typeof f.data !== 'string' || seen.has(f.path)) bad('The backup contains a name that is not allowed.');
        if (fileKeys && Object.keys(f).sort().join(',') !== fileKeys) bad();
        seen.add(f.path);
        let data;
        if (version === 2) {
            data = strictBase64(f.data);
            if (!data) bad('The backup holds a file that is not valid.');
            if (!Number.isInteger(f.size) || f.size !== data.length) bad('The backup holds a file whose size does not match.');
            if (typeof f.sha256 !== 'string' || crypto.createHash('sha256').update(data).digest('hex') !== f.sha256) bad('The backup holds a file whose checksum does not match.');
        } else {
            data = Buffer.from(f.data, 'base64');
        }
        if (data.length > MAX_FILE_BYTES) bad('The backup holds a file that is too large.');
        total += data.length;
        if (total > MAX_TOTAL_BYTES) bad('The backup holds too much data.');
        return { path: f.path, data };
    });
    return { createdAt: typeof manifest.createdAt === 'string' ? manifest.createdAt.slice(0, 40) : null, version, files };
}

// What a backup holds, without touching anything: { createdAt, version, count, bytes, paths, notRestored }.
// "notRestored" lists what a restore never brings back (it is not in a backup at all), so nobody expects it.
const NOT_RESTORED = [
    'module code and module approvals / grants (install and approve the modules again)',
    'the panel access token and the tokens of the local API (they are created again)',
    'caches, logs and leftovers of hand edits (*.bak, *.old, *.before-*, *.tmp)'
];
function summarize(opened) {
    return {
        createdAt: opened.createdAt,
        version: opened.version || 1,
        count: opened.files.length,
        bytes: opened.files.reduce((sum, f) => sum + f.data.length, 0),
        paths: opened.files.map((f) => f.path),
        notRestored: NOT_RESTORED.slice()
    };
}

// ---------- restore ----------

// Looks at every part of the path below the folder that exists: a link anywhere on the way (or as the file itself), a file that
// is not a regular one or that has other hard links is refused, so a restore cannot be steered outside the data folders.
// Returns { exists }. The folder itself may be reached through a link (a mounted volume); what lies below it may not.
function checkTarget(base, rest, label) {
    let current = base;
    for (let i = 0; i < rest.length; i++) {
        current = path.join(current, rest[i]);
        let st;
        try { st = fs.lstatSync(current); } catch (err) {
            if (err && err.code === 'ENOENT') return { exists: false };
            throw new Error('Cannot look at ' + label + ' (' + (err && err.code ? err.code : 'error') + ').');
        }
        const last = i === rest.length - 1;
        if (st.isSymbolicLink()) throw new Error('Refusing to restore ' + label + ': a link is in the way.');
        if (!last && !st.isDirectory()) throw new Error('Refusing to restore ' + label + ': a file is where a folder should be.');
        if (last) {
            if (!st.isFile()) throw new Error('Refusing to restore ' + label + ': the target is not a regular file.');
            if (st.nlink > 1) throw new Error('Refusing to restore ' + label + ': the target has other hard links.');
            return { exists: true };
        }
    }
    return { exists: false };
}

// dirs: { vsa, r4rConfig, r4rApp, r4rControl? }. Returns [{ path, target, exists, size }] without touching anything.
function plan(files, dirs) {
    const roots = { vsa: dirs.vsa, 'r4r-config': dirs.r4rConfig, 'r4r-app': dirs.r4rApp, 'r4r-control': dirs.r4rControl };
    return files.map((f) => {
        if (!safePath(f.path)) throw new Error('The backup contains a name that is not allowed.');
        const [tag, ...rest] = f.path.split('/');
        const root = roots[tag];
        if (!root) throw new Error('No folder is known for ' + tag + '.');
        const base = path.resolve(root);
        const target = path.resolve(base, ...rest);
        if (target !== base && !target.startsWith(base + path.sep)) throw new Error('Refusing to write outside ' + tag + '.');
        let real = base;
        try { real = fs.realpathSync(base); } catch (err) { /* the folder is made on restore */ }
        const { exists } = checkTarget(real, rest, f.path);
        return { path: f.path, target: path.join(real, ...rest), exists, size: f.data.length };
    });
}

// Restores all files or none. Step 1 writes every new file next to its target under a temporary name (nothing existing is touched),
// step 2 moves each old file to "<name>.before-restore" and puts the new one in its place. If any step fails, everything already
// done is undone and the temporary files are removed. `hook(step, index)` exists for tests that interrupt the restore.
// journal (optional): src/journal.js. With it, every step is written down BEFORE it is done, so that a crash or a power cut in the middle of
// the moves can be put back at the next start (restoreJournalHandler below). Without a working journal the restore does not start.
function apply(files, planned, hook = null, journal = null) {
    const txn = journal ? journal.begin('restore', { count: planned.length }) : null;
    const temps = [];
    const done = []; // { target, kept }
    const madeDirs = [];
    const stamp = process.pid + '-' + Date.now().toString(36);
    const undo = () => {
        for (const d of done.reverse()) {
            try { fs.rmSync(d.target, { force: true }); } catch (err) { /* best effort */ }
            if (d.kept) { try { fs.renameSync(d.kept, d.target); } catch (err) { /* the old file stays under its new name */ } }
        }
        for (const t of temps) { if (t) try { fs.rmSync(t, { force: true }); } catch (err) { /* ignore */ } }
        for (const dir of madeDirs.reverse()) { try { fs.rmdirSync(dir); } catch (err) { /* not empty or gone */ } }
    };
    try {
        planned.forEach((item, i) => {
            const dir = path.dirname(item.target);
            // create missing folders one by one so only the ones that did not exist are removed on a failure
            const missing = [];
            for (let d = dir; !fs.existsSync(d) && !missing.includes(d); d = path.dirname(d)) missing.push(d);
            for (const d of missing.reverse()) { fs.mkdirSync(d, { mode: 0o700 }); madeDirs.push(d); }
            const tmp = item.target + '.restore-' + stamp + '-' + i;
            if (txn) txn.step('stage', { tmp });
            const bytes = restoreBytes(item.path, files[i].data);
            const fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, 0o600);
            temps.push(tmp);
            try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
            if (hook) hook('write', i);
        });
        planned.forEach((item, i) => {
            const tmp = temps[i];
            // checked again right before the move: the target must still be what the plan saw
            const again = checkTarget(path.dirname(item.target), [path.basename(item.target)], item.path);
            // an older copy from an earlier restore is never overwritten (a rollback must not put THAT file back)
            const keptBase = item.target + '.before-restore';
            const kept = again.exists ? (fs.existsSync(keptBase) ? keptBase + '-' + stamp : keptBase) : null;
            if (txn) txn.step('commit', { target: item.target, kept: kept || '', tmp }); // the intention first, then the moves
            if (kept) fs.renameSync(item.target, kept);
            done.push({ target: item.target, kept });
            fs.renameSync(tmp, item.target);
            temps[i] = null;
            if (hook) hook('commit', i);
        });
    } catch (err) {
        undo();
        if (txn) { try { txn.rolledBack('undone in the same run: ' + String(err && err.message).slice(0, 120)); } catch (e) { /* the journal says interrupted at the next start */ } }
        throw new Error('The restore was stopped and undone; nothing was changed (' + (err && err.message ? err.message : 'error') + ').');
    }
    if (txn) { txn.step('all-renamed'); txn.commit(); }
    return planned.length;
}

// Recovery of a restore that was cut off (crash, power cut, killed process): put every file back as it was.
const restoreJournalHandler = {
    completed: (txn) => txn.steps.some((s) => s.name === 'all-renamed'),
    rollback(txn) {
        let back = 0;
        for (const s of txn.steps.slice().reverse()) {
            const m = s.meta || {};
            try {
                if (s.name === 'stage' && m.tmp) fs.rmSync(m.tmp, { force: true });
                if (s.name === 'commit' && m.target) {
                    if (m.tmp) fs.rmSync(m.tmp, { force: true });
                    if (m.kept && fs.existsSync(m.kept)) { fs.rmSync(m.target, { force: true }); fs.renameSync(m.kept, m.target); back++; }
                    else if (!m.kept) { fs.rmSync(m.target, { force: true }); back++; } // the file did not exist before the restore
                }
            } catch (err) { return { ok: false, note: 'could not put back ' + path.basename(String(m.target || m.tmp || '?')) + ' (' + (err.code || 'error') + ')' }; }
        }
        return { ok: true, note: back + ' file(s) put back as they were before the restore' };
    }
};

module.exports = { restoreJournalHandler, readEntry, restoreBytes, secretKind, collect, isLeftover, seal, open, summarize, plan, apply, safePath, MIN_PASSWORD, MIN_PASSPHRASE: MIN_PASSWORD, MIN_PASSWORD_LEGACY, NOT_RESTORED, VSA_FILES, R4R_APP_FILES };
