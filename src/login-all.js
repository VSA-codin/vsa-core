/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Several logins in one go, from files that already exist on this machine (the R4R bot keeps
// steam-passwords.json and steam-2fa.json for its own unattended logins).
//
// Nothing is stored or copied: each password and Guard secret is read, used for one login and dropped;
// only the resulting login token is saved (by the caller, as with "login"). Nothing is printed except
// masked names. Accounts that need a typed code (e-mail Guard) are skipped, never prompted for.
//
// Password file format: { "login": "password", ... }   Guard file format: see guard.js.

const fs = require('fs');
const guard = require('./guard');

const MAX_FILE_BYTES = 1024 * 1024;

function readPasswords(file) {
    let text;
    try {
        const stat = fs.statSync(file);
        if (!stat.isFile() || stat.size > MAX_FILE_BYTES) throw new Error('Password file: this is not a normal small file: ' + file);
        text = fs.readFileSync(file, 'utf8');
    } catch (err) {
        if (err.code === 'ENOENT') throw new Error('Password file not found: ' + file);
        if (err.code === 'EACCES') throw new Error('Password file cannot be read (permission denied): ' + file);
        throw err;
    }
    let data;
    try { data = JSON.parse(text); } catch (err) { throw new Error('Password file is not valid JSON: ' + file); }
    if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new Error('Password file must contain a JSON object: { "login": "password" }.');

    const out = new Map();
    for (const [login, password] of Object.entries(data)) {
        if (typeof password === 'string' && password && login.trim() && login.length <= 64) out.set(login, password);
    }
    return out;
}

// Decides which logins to attempt. Pure, so it can be checked without Steam.
//   logins:    array of login names (from the password file)
//   only:      null or array of names (case-insensitive) to restrict to
//   hasToken:  (login) => boolean, an account that is already signed in is skipped unless force
//   hasSecret: (login) => boolean, an account without an authenticator secret is skipped
function planLogins({ logins, only = null, force = false, hasToken, hasSecret }) {
    const wanted = only ? new Set(only.map((n) => n.toLowerCase())) : null;
    const todo = [];
    const skipped = [];
    for (const login of logins) {
        if (wanted && !wanted.has(login.toLowerCase())) continue;
        if (!force && hasToken(login)) { skipped.push({ login, reason: 'already signed in' }); continue; }
        if (!hasSecret(login)) { skipped.push({ login, reason: 'no authenticator secret in the Guard file' }); continue; }
        todo.push(login);
    }
    return { todo, skipped };
}

function secretLookup(guardFile) {
    return (login) => {
        try { return Boolean(guard.readSharedSecret(guardFile, login)); } catch (err) { return false; }
    };
}

// Steam asks for a pause when many logins come from one address.
function isRateLimit(err, EResult) {
    const code = err && err.eresult;
    return code === EResult.RateLimitExceeded || code === EResult.AccountLoginDeniedThrottle;
}

module.exports = { readPasswords, planLogins, secretLookup, isRateLimit, MAX_FILE_BYTES };
