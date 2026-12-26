/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Steam Guard codes from a shared secret that already exists on this machine
// (for example the file written by the R4R bot's Steam Guard tool).
//
// The secret is read for one login, kept in memory only for that call, and is
// never copied, logged or stored by vsa-idle. Only "shared_secret" is read from
// the file: identity_secret and revocation_code are not touched.
//
// File format (same as the R4R bot): { "account": { "shared_secret": "<base64>", ... } }

const fs = require('fs');
const crypto = require('crypto');

const ALPHABET = '23456789BCDFGHJKMNPQRTVWXY';
const STEP_SECONDS = 30;
const MAX_FILE_BYTES = 1024 * 1024;

// Pure: the 5-character code for a base64 shared secret at a given time (ms since epoch).
// offsetSeconds is the difference between this machine's clock and Steam's, if known.
function generateCode(sharedSecret, nowMs = Date.now(), offsetSeconds = 0) {
    if (typeof sharedSecret !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(sharedSecret)) {
        throw new Error('The shared secret is not valid base64.');
    }
    const key = Buffer.from(sharedSecret, 'base64');
    if (key.length !== 20) throw new Error('The shared secret has an unexpected length (' + key.length + ' bytes, expected 20).');

    const step = Math.floor((Math.floor(nowMs / 1000) + offsetSeconds) / STEP_SECONDS);
    const message = Buffer.alloc(8);
    message.writeUInt32BE(Math.floor(step / 0x100000000), 0);
    message.writeUInt32BE(step % 0x100000000, 4);

    const hmac = crypto.createHmac('sha1', key).update(message).digest();
    const start = hmac[19] & 0x0f;
    let value = hmac.readUInt32BE(start) & 0x7fffffff;

    let code = '';
    for (let i = 0; i < 5; i++) {
        code += ALPHABET[value % ALPHABET.length];
        value = Math.floor(value / ALPHABET.length);
    }
    return code;
}

// Seconds the current code stays valid.
function secondsLeft(nowMs = Date.now()) {
    return STEP_SECONDS - (Math.floor(nowMs / 1000) % STEP_SECONDS);
}

// Reads the shared secret for one account. The error messages never contain the secret.
function readSharedSecret(file, account) {
    let text;
    try {
        const stat = fs.statSync(file);
        if (!stat.isFile() || stat.size > MAX_FILE_BYTES) throw new Error('Guard file: this is not a normal small file: ' + file);
        text = fs.readFileSync(file, 'utf8');
    } catch (err) {
        if (err.code === 'ENOENT') throw new Error('Guard file not found: ' + file);
        if (err.code === 'EACCES') throw new Error('Guard file cannot be read (permission denied): ' + file);
        throw err;
    }

    let data;
    try { data = JSON.parse(text); } catch (err) { throw new Error('Guard file is not valid JSON: ' + file); }
    if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new Error('Guard file must contain a JSON object with one entry per account.');

    const wanted = String(account).toLowerCase();
    const names = Object.keys(data).filter((k) => k.toLowerCase() === wanted);
    if (names.length === 0) throw new Error('Guard file has no entry for this account (it lists ' + Object.keys(data).length + ' account(s)).');
    if (names.length > 1) throw new Error('Guard file has more than one entry matching this account.');

    const entry = data[names[0]];
    const secret = entry && typeof entry === 'object' ? entry.shared_secret : undefined;
    if (typeof secret !== 'string' || !secret) throw new Error('Guard file entry has no shared_secret.');
    return secret;
}

// A warning text when other users on this machine can read the file, else null.
function permissionWarning(file) {
    if (process.platform === 'win32') return null;
    try {
        const mode = fs.statSync(file).mode & 0o777;
        if (mode & 0o077) return 'Guard file ' + file + ' is readable by other users (mode ' + mode.toString(8) + '). Run: chmod 600 ' + file;
    } catch (err) { /* reading will report the real problem */ }
    return null;
}

module.exports = { generateCode, secondsLeft, readSharedSecret, permissionWarning, ALPHABET };
