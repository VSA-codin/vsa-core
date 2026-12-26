/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Encryption at rest for the secrets of this project: login (refresh) tokens, Steam passwords, Steam Guard secrets,
// web session cookies, API keys.
//
// What it protects against: a stolen or copied data folder, a backup of the disk, a file read by another user, a
// bug that leaks a file. The encrypted file is useless without the KEY, and the key is NEVER in the same place as the data:
//   - data:  ~/.config/vsa-idle, ~/.config/r4r                (what backups of the program folders may contain)
//   - keys:  ~/.config/vsa-keys/{sessions,guard}.key          (their own folder, mode 700, files mode 600)
//     or, better, a systemd credential (LoadCredential=vsa-sessions.key:/etc/vsa-core/sessions.key), a file only root can read.
// There are two independent keys: "sessions" (tokens, passwords, cookies, API keys) and "guard" (Steam Guard secrets), so the
// theft of one does not open the other.
//
// What it does NOT protect against: someone who can run code as the same user while the program runs (they can read the key
// like the program does) or root. It is encryption at rest, not a sandbox. Process isolation of the panel modules (src/module-host.js)
// is the other half.
//
// Format of a sealed value:  vsa-enc1.<key id>.<base64url(iv 12 | tag 16 | ciphertext)>   (AES-256-GCM)
// The "aad" (what the value is, for example "sessions|tokens.json") is authenticated too, so a sealed value cannot be moved to
// another file or column. A key is never created when it is missing but data sealed with it exists: that would make the data
// unreadable for good, so the program stops with a clear message instead.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PREFIX = 'vsa-enc1.';
const DOMAINS = Object.freeze(['sessions', 'guard']);
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

class VaultError extends Error {
    constructor(message, code) {
        super(message);
        this.name = 'VaultError';
        this.code = code;
    }
}

const keyId = (key) => crypto.createHash('sha256').update(key).digest('hex').slice(0, 8);

function parseKeyText(text) {
    const value = String(text).trim();
    if (/^[0-9a-fA-F]{64}$/.test(value)) return Buffer.from(value, 'hex');
    const raw = Buffer.from(value, 'base64');
    if (raw.length === KEY_BYTES && /^[A-Za-z0-9+/=_-]+$/.test(value)) return raw;
    return null;
}

function createVault({ env = process.env, homedir = os.homedir(), platform = process.platform, fsMod = fs } = {}) {
    const cache = new Map(); // domain -> { key, kid, source, file }
    let provider = null;

    // Same base folder logic as the data folders (src/paths.js), but a folder of its own.
    const keyDir = () => require('./paths').resolveDirs({ env, platform, home: homedir }).keys;
    const fileName = (domain) => domain + '.key';
    const envName = (domain) => 'VSA_' + domain.toUpperCase() + '_KEY_FILE';
    const credName = (domain) => 'vsa-' + domain + '.key';

    function checkDomain(domain) {
        if (!DOMAINS.includes(domain)) throw new VaultError('Unknown key domain "' + domain + '".', 'EDOMAIN');
    }

    // A key file is read only if it is a regular file that is not a link, has one name, belongs to this user (or root) and, for a file
    // that this program or the owner placed (not a systemd credential), is not readable by others. O_NOFOLLOW makes the open itself
    // refuse a symbolic link (where the platform has it); the checks run on the opened file, not on its name, so they cannot be raced.
    function readKeyFile(file, source) {
        const noFollow = typeof fs.constants.O_NOFOLLOW === 'number' ? fs.constants.O_NOFOLLOW : 0;
        let fd;
        try {
            fd = fsMod.openSync(file, fs.constants.O_RDONLY | noFollow);
        } catch (err) {
            if (err && err.code === 'ELOOP') throw new VaultError('The key file ' + file + ' is a symbolic link; a key file must be a plain file.', 'EKEYFILE');
            throw err;
        }
        try {
            const stat = fsMod.fstatSync(fd);
            if (!stat.isFile()) throw new VaultError('The key file ' + file + ' is not a regular file.', 'EKEYFILE');
            if (platform !== 'win32') {
                if (stat.nlink > 1) throw new VaultError('The key file ' + file + ' has more than one name (a hard link); a key file must have exactly one.', 'EKEYFILE');
                const me = typeof process.getuid === 'function' ? process.getuid() : null;
                if (me !== null && stat.uid !== me && stat.uid !== 0) throw new VaultError('The key file ' + file + ' belongs to another user.', 'EKEYFILE');
                if (source !== 'credential' && (stat.mode & 0o077) !== 0) throw new VaultError('The key file ' + file + ' can be read by other users (mode ' + (stat.mode & 0o777).toString(8) + '). Run: chmod 600 on it.', 'EKEYPERM');
            }
            if (stat.size > 4096) throw new VaultError('The key file ' + file + ' is too large to be a key.', 'EKEYFORMAT');
            const key = parseKeyText(fsMod.readFileSync(fd, 'utf8'));
            if (!key) throw new VaultError('The key file ' + file + ' must hold 64 hex characters (a 32-byte key).', 'EKEYFORMAT');
            return key;
        } finally {
            fsMod.closeSync(fd);
        }
    }

    // Creates a file that must not exist yet (flag "wx"), writes it, forces it to disk, then renames it into place and forces the folder.
    function writeNewPrivateFile(file, text) {
        const tmp = file + '.tmp-' + process.pid;
        try { fsMod.unlinkSync(tmp); } catch (err) { /* none */ }
        const fd = fsMod.openSync(tmp, 'wx', 0o600);
        try { fsMod.writeFileSync(fd, text, 'utf8'); fsMod.fsyncSync(fd); } finally { fsMod.closeSync(fd); }
        fsMod.renameSync(tmp, file);
        syncDir(path.dirname(file));
    }
    function syncDir(dir) {
        if (platform === 'win32') return;
        try { const fd = fsMod.openSync(dir, 'r'); try { fsMod.fsyncSync(fd); } finally { fsMod.closeSync(fd); } } catch (err) { /* best effort */ }
    }

    // Where the key of a domain would come from, in order: set by a parent process, systemd credential, env file, default folder.
    function locate(domain) {
        if (provider) {
            const key = provider(domain);
            if (key) return { source: 'provided', key: Buffer.isBuffer(key) ? key : parseKeyText(key) };
        }
        const credDir = env.CREDENTIALS_DIRECTORY;
        if (credDir) {
            const file = path.join(credDir, credName(domain));
            if (fsMod.existsSync(file)) return { source: 'credential', file };
        }
        if (env[envName(domain)]) return { source: 'env-file', file: path.resolve(env[envName(domain)]) };
        return { source: 'file', file: path.join(keyDir(), fileName(domain)) };
    }

    // create: make a new key when there is none and none ever was (a marker next to the keys says whether one was).
    function keyFor(domain, { create = false } = {}) {
        checkDomain(domain);
        if (cache.has(domain)) return cache.get(domain);

        const where = locate(domain);
        let key = null;
        if (where.source === 'provided') {
            key = where.key;
            if (!key || key.length !== KEY_BYTES) throw new VaultError('The key given by the parent process for "' + domain + '" is not valid.', 'EKEYFORMAT');
        } else if (fsMod.existsSync(where.file)) {
            key = readKeyFile(where.file, where.source);
        } else if (where.source === 'file' && create) {
            const marker = path.join(keyDir(), '.created-' + domain);
            if (fsMod.existsSync(marker)) {
                throw new VaultError('The ' + domain + ' key ' + where.file + ' is missing, but it was created before. Restore it from your copy; a new key would make the sealed data unreadable.', 'EKEYLOST');
            }
            fsMod.mkdirSync(keyDir(), { recursive: true, mode: 0o700 });
            try { if (fsMod.lstatSync(keyDir()).isSymbolicLink()) throw new VaultError('The key folder ' + keyDir() + ' is a symbolic link; refusing to put a key there.', 'EKEYFILE'); } catch (err) { if (err instanceof VaultError) throw err; }
            try { fsMod.chmodSync(keyDir(), 0o700); } catch (err) { /* best effort */ }
            key = crypto.randomBytes(KEY_BYTES);
            writeNewPrivateFile(where.file, key.toString('hex') + '\n');
            writeNewPrivateFile(marker, new Date().toISOString() + '\n');
        } else {
            throw new VaultError('The ' + domain + ' key is not there (' + (where.file || where.source) + '). ' +
                (create ? '' : 'The data sealed with it cannot be read without it.'), 'EKEYMISSING');
        }

        const entry = { key, kid: keyId(key), source: where.source, file: where.file || null };
        cache.set(domain, entry);
        return entry;
    }

    function hasKey(domain) {
        try { keyFor(domain); return true; } catch (err) { return false; }
    }

    const isSealed = (value) => typeof value === 'string' && value.startsWith(PREFIX);

    function seal(domain, aad, text) {
        const { key, kid } = keyFor(domain, { create: true });
        const iv = crypto.randomBytes(IV_BYTES);
        const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
        cipher.setAAD(Buffer.from(String(aad), 'utf8'));
        const ct = Buffer.concat([cipher.update(Buffer.from(String(text), 'utf8')), cipher.final()]);
        return PREFIX + kid + '.' + Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('base64url');
    }

    function open(domain, aad, sealed) {
        if (!isSealed(sealed)) throw new VaultError('Not a sealed value.', 'ENOTSEALED');
        const rest = sealed.slice(PREFIX.length);
        const dot = rest.indexOf('.');
        if (dot !== 8) throw new VaultError('A sealed value is damaged.', 'ESEALFORMAT');
        const kid = rest.slice(0, dot);
        const raw = Buffer.from(rest.slice(dot + 1).trim(), 'base64url');
        if (raw.length < IV_BYTES + TAG_BYTES) throw new VaultError('A sealed value is damaged.', 'ESEALFORMAT');

        const entry = keyFor(domain);
        if (entry.kid !== kid) {
            throw new VaultError('This data was sealed with another ' + domain + ' key (' + kid + '); the key in use is ' + entry.kid + '. Restore the right key file.', 'EKEYMISMATCH');
        }
        try {
            const decipher = crypto.createDecipheriv('aes-256-gcm', entry.key, raw.subarray(0, IV_BYTES));
            decipher.setAAD(Buffer.from(String(aad), 'utf8'));
            decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
            return Buffer.concat([decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString('utf8');
        } catch (err) {
            throw new VaultError('A sealed value failed its check: it was changed, or it belongs to another file.', 'ESEALTAMPER');
        }
    }

    // A value that may be sealed or (an older version, or typed by hand) plain text.
    const openMaybe = (domain, aad, value) => (isSealed(value) ? open(domain, aad, value) : value);

    // ---- whole files ----
    // Files with secrets hold either a sealed text (this vault) or, from before the vault existed, plain JSON.
    function readFileText(file, domain, aad) {
        const text = fsMod.readFileSync(file, 'utf8');
        const trimmed = text.trim();
        return isSealed(trimmed) ? { text: open(domain, aad, trimmed), sealed: true } : { text, sealed: false };
    }

    function writeFileSealed(file, domain, aad, text) {
        fsMod.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
        const tmp = file + '.tmp-' + process.pid;
        const fd = fsMod.openSync(tmp, 'w', 0o600);
        try { fsMod.writeFileSync(fd, seal(domain, aad, text) + '\n', 'utf8'); fsMod.fsyncSync(fd); } finally { fsMod.closeSync(fd); }
        try { fsMod.chmodSync(tmp, 0o600); } catch (err) { /* best effort */ }
        fsMod.renameSync(tmp, file);
        syncDir(path.dirname(file));
        try { fsMod.chmodSync(file, 0o600); } catch (err) { /* best effort */ }
    }

    // ---- JSON files with secrets ----
    // A damaged file (cut-off write, hand edit) must not stop the program: the previous good version (NAME.prev, which is
    // sealed too) is put back, the damaged one is kept as NAME.damaged-TIME. A wrong or missing KEY is not damage: it is
    // reported (VaultError) and nothing is touched, because the data itself is fine.
    // A plain-text file from before the vault is read, then sealed in place, and its plain .prev copy is deleted.
    const DAMAGE = new Set(['ESEALFORMAT', 'ESEALTAMPER']);

    function parseObject(text) {
        const value = JSON.parse(text || 'null');
        if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new SyntaxError('not a JSON object');
        return value;
    }

    function loadJsonFile(file, domain, aad) {
        const { text, sealed } = readFileText(file, domain, aad);
        return { value: parseObject(text), sealed };
    }

    // strict: a damaged file is an error (nothing is moved or replaced); for files where a silent empty start would lose secrets.
    function readJsonFile(file, domain, aad, fallback, { warn = (m) => console.error(m), strict = false } = {}) {
        let loaded = null;
        try {
            loaded = loadJsonFile(file, domain, aad);
        } catch (err) {
            if (err.code === 'ENOENT') return fallback;
            if (!(err instanceof SyntaxError) && !(err instanceof VaultError && DAMAGE.has(err.code))) throw err;
        }
        if (loaded) {
            if (!loaded.sealed) {
                try {
                    writeJsonFile(file, domain, aad, loaded.value, { keepPrevious: false });
                    try { fsMod.unlinkSync(file + '.prev'); } catch (err) { /* none */ }
                } catch (err) {
                    warn('vsa: ' + path.basename(file) + ' is still stored as plain text (' + err.message + ')');
                }
            }
            return loaded.value;
        }
        if (strict) throw new VaultError(path.basename(file) + ' is damaged and was left untouched; restore it from its .prev copy or a backup.', 'EDAMAGED');
        let restored = null;
        try { restored = loadJsonFile(file + '.prev', domain, aad).value; } catch (err) { /* no usable copy */ }
        try { fsMod.renameSync(file, file + '.damaged-' + Date.now()); } catch (err) { /* keep going */ }
        warn('vsa: ' + path.basename(file) + ' was damaged and could not be read; ' + (restored ? 'the previous version was put back.' : 'starting without it (the damaged file was kept next to it).'));
        if (restored) {
            try { writeJsonFile(file, domain, aad, restored, { keepPrevious: false }); } catch (err) { /* the value is still returned */ }
            return restored;
        }
        return fallback;
    }

    function writeJsonFile(file, domain, aad, data, { keepPrevious = true } = {}) {
        if (keepPrevious) {
            try {
                if (loadJsonFile(file, domain, aad).sealed) { // a plain-text file is never copied: it would leave the secret in the clear
                    fsMod.copyFileSync(file, file + '.prev');
                    try { fsMod.chmodSync(file + '.prev', 0o600); } catch (err) { /* best effort */ }
                }
            } catch (err) {
                if (err instanceof VaultError && !DAMAGE.has(err.code)) throw err;
            }
        }
        writeFileSealed(file, domain, aad, JSON.stringify(data, null, 2));
    }

    // What is in use, for "vsa-idle vault status" and the doctor. dataDirs: folders that must not hold the keys.
    function status({ dataDirs = [] } = {}) {
        return DOMAINS.map((domain) => {
            const where = locate(domain);
            const problems = [];
            let kid = null;
            try {
                const entry = keyFor(domain);
                kid = entry.kid;
            } catch (err) {
                problems.push(err.message);
            }
            if (where.file) {
                const resolved = path.resolve(where.file);
                if (dataDirs.some((d) => resolved.startsWith(path.resolve(d) + path.sep))) problems.push('The key file is inside a data folder; keys and data must be kept apart.');
                if (platform !== 'win32' && where.source !== 'credential') {
                    try {
                        const st = fsMod.statSync(resolved);
                        if ((st.mode & 0o077) !== 0) problems.push('The key file can be read by other users.');
                    } catch (err) { /* missing: reported above */ }
                }
            }
            return { domain, source: where.source, file: where.file || null, kid, ok: problems.length === 0, problems };
        });
    }

    return {
        PREFIX, keyFor, hasKey, seal, open, writeNewPrivateFile, syncDir, openMaybe, isSealed, readFileText, writeFileSealed, readJsonFile, writeJsonFile, status,
        keyDir,
        // A parent process (the panel's module host) hands a key to a child that must not read the key folder.
        setKeyProvider(fn) { provider = fn; cache.clear(); },
        rawKey(domain) { return keyFor(domain, { create: true }).key; },
        clearCache() { cache.clear(); }
    };
}

// The program-wide vault (tests make their own with createVault()).
let shared = null;
function getVault() {
    if (!shared) shared = createVault();
    return shared;
}
function resetVault() { shared = null; }

module.exports = { createVault, getVault, resetVault, VaultError, PREFIX, DOMAINS, keyId };
