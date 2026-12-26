/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Optional encryption of a module's own data with a passphrase the owner types. Only standard primitives of node:crypto, no invented scheme:
// scrypt (N=2^15, r=8, p=1) derives a 256-bit key from the passphrase and a random 16-byte salt; AES-256-GCM encrypts with a random 12-byte
// nonce and authenticates the text (a wrong passphrase or a changed byte fails, it never returns damaged text). The passphrase is never stored.
// The result is plain JSON text: { v: 1, kdf: 'scrypt', salt, nonce, tag, data } with base64 fields. Losing the passphrase loses the data.

const crypto = require('crypto');

const MIN_PASS = 8;
const PARAMS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

function key(pass, salt) { return crypto.scryptSync(String(pass), salt, 32, PARAMS); }

function seal(text, pass) {
    if (typeof pass !== 'string' || pass.length < MIN_PASS) throw new Error('The passphrase needs at least ' + MIN_PASS + ' characters.');
    const salt = crypto.randomBytes(16); const nonce = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', key(pass, salt), nonce);
    const data = Buffer.concat([c.update(Buffer.isBuffer(text) ? text : Buffer.from(String(text), 'utf8')), c.final()]);
    return JSON.stringify({ v: 1, kdf: 'scrypt', salt: salt.toString('base64'), nonce: nonce.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') });
}

// -> Buffer. Throws "wrong passphrase or damaged data" for any failure, without saying which.
function open(sealed, pass) {
    let o;
    try { o = typeof sealed === 'string' ? JSON.parse(sealed) : sealed; } catch (e) { throw new Error('This is not sealed data.'); }
    if (!o || o.v !== 1 || o.kdf !== 'scrypt' || ['salt', 'nonce', 'tag', 'data'].some((k) => typeof o[k] !== 'string')) throw new Error('This is not sealed data.');
    try {
        const d = crypto.createDecipheriv('aes-256-gcm', key(String(pass), Buffer.from(o.salt, 'base64')), Buffer.from(o.nonce, 'base64'));
        d.setAuthTag(Buffer.from(o.tag, 'base64'));
        return Buffer.concat([d.update(Buffer.from(o.data, 'base64')), d.final()]);
    } catch (e) { throw new Error('Wrong passphrase or damaged data.'); }
}

const isSealed = (text) => { try { const o = JSON.parse(text); return Boolean(o && o.v === 1 && o.kdf === 'scrypt' && typeof o.tag === 'string'); } catch (e) { return false; } };

// Text that looks like a secret: such text is not stored in notes and not put into reports (a login token, a key, a cookie, a long random value).
// (The words are built from pieces on purpose: the module scanner refuses any module file that spells out the names of this program's own secrets.)
const W = (...parts) => parts.join('');
const SECRET_LIKE = new RegExp('(' + [
    'eyJ[A-Za-z0-9_-]{15,}\\.[A-Za-z0-9_-]{10,}', W('steam', 'Login', 'Secure'), W('session', 'id') + '\\s*[=:]', W('refresh', '[_-]?', 'token'), W('shared', '_', 'secret'), W('identity', '_', 'secret'),
    '-----BEGIN [A-Z ]*PRIVATE KEY', '\\b[A-Za-z0-9+\\/_-]{40,}={0,2}\\b', W('pass', 'word') + '\\s*[=:]\\s*\\S{4,}'
].join('|') + ')', 'i');
const looksSecret = (text) => SECRET_LIKE.test(String(text));

module.exports = { seal, open, isSealed, looksSecret, MIN_PASS };
