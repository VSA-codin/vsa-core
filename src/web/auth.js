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
// salted scrypt hash, never as text.

const crypto = require('crypto');

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32 };
const MIN_PASSWORD = 10;
const MAX_PASSWORD = 200;

function checkUsername(username) {
    if (typeof username !== 'string' || !/^[A-Za-z0-9._-]{3,32}$/.test(username)) {
        throw new Error('The user name must be 3 to 32 characters: letters, digits, dot, dash or underscore.');
    }
    return username;
}

function checkPassword(password) {
    if (typeof password !== 'string' || password.length < MIN_PASSWORD) {
        throw new Error('The password must be at least ' + MIN_PASSWORD + ' characters.');
    }
    if (password.length > MAX_PASSWORD) throw new Error('The password must be at most ' + MAX_PASSWORD + ' characters.');
    return password;
}

function hashPassword(password) {
    checkPassword(password);
    const salt = crypto.randomBytes(16);
    const hash = crypto.scryptSync(password.normalize('NFKC'), salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
    return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), hash.toString('base64')].join('$');
}

// Always does the same amount of work, also for a malformed or missing stored hash.
const DUMMY = hashPassword('dummy-password-for-timing');

function verifyPassword(password, stored) {
    let ok = false;
    try {
        const parts = String(stored || DUMMY).split('$');
        if (parts.length === 6 && parts[0] === 'scrypt') {
            const [, n, r, p, salt, hash] = parts;
            const expected = Buffer.from(hash, 'base64');
            if (Number(n) === SCRYPT.N && Number(r) === SCRYPT.r && Number(p) === SCRYPT.p && expected.length === SCRYPT.keylen) {
                const got = crypto.scryptSync(String(password).normalize('NFKC').slice(0, MAX_PASSWORD), Buffer.from(salt, 'base64'), expected.length, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
                ok = crypto.timingSafeEqual(got, expected);
            }
        }
    } catch (err) { ok = false; }
    return ok;
}

// username: compared in constant time; the password check runs either way.
function verifyLogin(username, password, entry) {
    const sha = (v) => crypto.createHash('sha256').update(String(v)).digest();
    const userOk = crypto.timingSafeEqual(sha(username), sha(entry ? entry.username : ''));
    const passOk = verifyPassword(password, entry ? entry.hash : null);
    return Boolean(entry) && userOk && passOk;
}

module.exports = { hashPassword, verifyPassword, verifyLogin, checkUsername, checkPassword, MIN_PASSWORD };
