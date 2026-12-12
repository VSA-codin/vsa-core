/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Optional user name + password for the web panel (instead of the access token).
//
// This is a password for the PANEL only. It has nothing to do with a Steam
// password, which is never typed into the panel. The password is stored as a
// salted scrypt hash, never as text. Hashing runs one at a time on the thread pool (see checkPasswordAsync).

const crypto = require('crypto');

// New hashes: scrypt N=2^17, r=8, p=1 (128 MiB while hashing), the OWASP minimum for scrypt. Hashes made before 0.37.0 used N=2^14;
// they still verify and are replaced by a new one at the next correct sign-in. Only these two N values are accepted when reading a hash,
// so a damaged or hand-edited file cannot make the program allocate a huge amount of memory.
const SCRYPT = { N: 131072, r: 8, p: 1, keylen: 32 };
const LEGACY_N = 16384;
const ACCEPTED_N = new Set([SCRYPT.N, LEGACY_N]);
const MAXMEM = 256 * 1024 * 1024;
// One hash at a time (128 MiB each), at most this many waiting: a flood of sign-ins gets "busy" instead of using all memory and CPU.
const MAX_WAITING = 4;
const MIN_PASSWORD = 10;
const MAX_PASSWORD = 200;

function checkUsername(username) {
    if (typeof username !== 'string' || !/^[A-Za-z0-9._-]{3,32}$/.test(username)) {
        throw new Error('The user name must be 3 to 32 characters: letters, digits, dot, dash or underscore.');
    }
    return username;
}

// Passwords that are never accepted, however long: the commonest ones and keyboard walks (lower-case compare).
const COMMON = new Set(['password', 'password1', 'password12', 'password123', 'passw0rd123', '1234567890', '12345678910', '0123456789', 'qwertyuiop', 'qwerty1234', 'qwerty12345', 'qwertyuiop1', 'asdfghjkl1', 'asdfghjklqwerty', 'iloveyou12', 'letmein123', 'welcome123', 'admin12345', 'administrator', 'changeme123', 'steamsteam1', 'steam12345', 'vsacore123', 'vsa-core123', 'abcdefghij', 'abcd123456', 'zaq12wsxcde3', '1q2w3e4r5t', '1qaz2wsx3edc']);

// Why a password is weak, for the person setting it (empty when nothing stands out). Local only; the password is never logged.
function passwordAdvice(password, username = '') {
    const p = String(password || '');
    const lower = p.toLowerCase();
    const out = [];
    if (COMMON.has(lower)) out.push('it is one of the most common passwords');
    if (new Set(lower).size <= 3) out.push('it uses only ' + new Set(lower).size + ' different character(s)');
    if (/^(?:0123456789|1234567890|abcdefghij|qwertyuiop)/.test(lower)) out.push('it starts with a keyboard or counting sequence');
    if (username && username.length >= 3 && lower.includes(String(username).toLowerCase())) out.push('it contains the user name');
    if (p.length < 14) out.push('a longer password (14 or more characters, or a few unrelated words) is stronger than a short one with symbols');
    return out;
}

function checkPassword(password, username = '') {
    if (typeof password !== 'string' || password.length < MIN_PASSWORD) {
        throw new Error('The password must be at least ' + MIN_PASSWORD + ' characters.');
    }
    if (password.length > MAX_PASSWORD) throw new Error('The password must be at most ' + MAX_PASSWORD + ' characters.');
    const hard = passwordAdvice(password, username).filter((x) => !/^a longer password/.test(x));
    if (hard.length) throw new Error('This password is too easy to guess: ' + hard.join('; ') + '. Choose another one.');
    return password;
}

function hashPassword(password) {
    checkPassword(password);
    const salt = crypto.randomBytes(16);
    const hash = crypto.scryptSync(password.normalize('NFKC'), salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, maxmem: MAXMEM });
    return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), hash.toString('base64')].join('$');
}

// Reads "scrypt$N$r$p$salt$hash" strictly; null for anything else (wrong shape, unknown cost, wrong lengths).
function parseHash(stored) {
    const parts = String(stored || '').split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return null;
    const [, n, r, p, salt, hash] = parts;
    if (!ACCEPTED_N.has(Number(n)) || Number(r) !== SCRYPT.r || Number(p) !== SCRYPT.p) return null;
    const expected = Buffer.from(hash, 'base64');
    const saltBytes = Buffer.from(salt, 'base64');
    if (expected.length !== SCRYPT.keylen || saltBytes.length !== 16) return null;
    return { N: Number(n), salt: saltBytes, expected };
}

// Lazy: made at the first use, not when the file is loaded (it costs about a third of a second).
let dummy = null;
const dummyHash = () => (dummy || (dummy = hashPassword('dummy-password-for-timing')));

// scrypt on the thread pool, one at a time, so a sign-in never blocks the event loop and a flood cannot use all memory.
let running = false;
const waiting = [];
function slot() {
    return new Promise((resolve, reject) => {
        const go = () => { running = true; resolve(); };
        if (!running) return go();
        if (waiting.length >= MAX_WAITING) return reject(Object.assign(new Error('busy'), { busy: true }));
        waiting.push(go);
    });
}
function release() {
    const next = waiting.shift();
    if (next) next(); else running = false;
}
function scryptAsync(password, salt, N) {
    return new Promise((resolve, reject) => {
        crypto.scrypt(password, salt, SCRYPT.keylen, { N, r: SCRYPT.r, p: SCRYPT.p, maxmem: MAXMEM }, (err, key) => (err ? reject(err) : resolve(key)));
    });
}

// -> { ok, upgrade } ; upgrade is a new hash when the stored one is older than the current cost (only after a CORRECT password).
// A missing or malformed stored hash still costs one hash. Rejects with { busy: true } when too many checks are waiting.
async function checkPasswordAsync(password, stored) {
    const parsed = parseHash(stored) || parseHash(dummyHash());
    const real = parseHash(stored) !== null;
    await slot();
    try {
        const got = await scryptAsync(String(password).normalize('NFKC').slice(0, MAX_PASSWORD), parsed.salt, parsed.N);
        const ok = real && crypto.timingSafeEqual(got, parsed.expected);
        return { ok, upgrade: ok && parsed.N !== SCRYPT.N ? hashPassword(String(password).normalize('NFKC').slice(0, MAX_PASSWORD)) : null };
    } catch (err) {
        if (err && err.busy) throw err;
        return { ok: false, upgrade: null };
    } finally { release(); }
}

// Synchronous check (command line and tests). The web panel uses verifyLoginAsync.
function verifyPassword(password, stored) {
    let ok = false;
    try {
        const parsed = parseHash(stored) || parseHash(dummyHash());
        const got = crypto.scryptSync(String(password).normalize('NFKC').slice(0, MAX_PASSWORD), parsed.salt, SCRYPT.keylen, { N: parsed.N, r: SCRYPT.r, p: SCRYPT.p, maxmem: MAXMEM });
        ok = parseHash(stored) !== null && crypto.timingSafeEqual(got, parsed.expected);
    } catch (err) { ok = false; }
    return ok;
}

const sha = (v) => crypto.createHash('sha256').update(String(v)).digest();

// username: compared in constant time; the password check runs either way.
function verifyLogin(username, password, entry) {
    const userOk = crypto.timingSafeEqual(sha(username), sha(entry ? entry.username : ''));
    const passOk = verifyPassword(password, entry ? entry.hash : null);
    return Boolean(entry) && userOk && passOk;
}

async function verifyLoginAsync(username, password, entry) {
    const userOk = crypto.timingSafeEqual(sha(username), sha(entry ? entry.username : ''));
    const r = await checkPasswordAsync(password, entry ? entry.hash : null);
    const ok = Boolean(entry) && userOk && r.ok;
    return { ok, upgrade: ok ? r.upgrade : null };
}

module.exports = { hashPassword, verifyPassword, verifyLogin, verifyLoginAsync, parseHash, SCRYPT, checkUsername, checkPassword, passwordAdvice, MIN_PASSWORD };
