/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Access tokens for the local read-only API (/api/v1, see src/api-v1.js). They are NOT the panel's sign-in: a panel session or the
// panel access token does not open /api/v1, and an API token does not open the panel.
//
// A token is 32 random bytes shown ONCE when it is made. Only its SHA-256 is stored (a token that long and random needs no slow
// hash), so the file cannot give a token back. Every token has a label, a scope (only "read" exists), a date it was made and a date it
// stops working (at most 365 days; 90 by default). At most 10 tokens at once. You can revoke one at any time, in the panel or with
// "vsa-idle api token revoke ID". "Last used" is kept in memory only.
//
// Stored: api-tokens.json { version: 1, tokens: [{ id, label, hash, scopes, createdAt, expiresAt }] }, mode 600.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FILE = 'api-tokens.json';
const PREFIX = 'vsa_';
const MAX_TOKENS = 10;
const DEFAULT_DAYS = 90;
const MAX_DAYS = 365;
const SCOPES = Object.freeze(['read']);
const TOKEN_RE = /^vsa_[A-Za-z0-9_-]{43}$/;

class ApiTokenError extends Error {}

const sha256 = (text) => crypto.createHash('sha256').update(text).digest();

function createApiTokens({ dir, now = () => Date.now() }) {
    const file = path.join(dir, FILE);
    const lastUsed = new Map(); // id -> ms, memory only

    function read() {
        try {
            const data = JSON.parse(fs.readFileSync(file, 'utf8'));
            if (!data || data.version !== 1 || !Array.isArray(data.tokens)) return [];
            return data.tokens.filter((t) => t && typeof t.id === 'string' && /^[0-9a-f]{8}$/.test(t.id) && typeof t.hash === 'string' && /^[0-9a-f]{64}$/.test(t.hash) && Array.isArray(t.scopes) && Number.isFinite(t.expiresAt) && Number.isFinite(t.createdAt)).slice(0, MAX_TOKENS);
        } catch (err) {
            return []; // missing or damaged: no token works
        }
    }

    function write(tokens) {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        const tmp = file + '.tmp-' + process.pid;
        fs.writeFileSync(tmp, JSON.stringify({ version: 1, tokens }, null, 2) + '\n', { mode: 0o600 });
        fs.renameSync(tmp, file);
    }

    const view = (t) => ({
        id: t.id, label: t.label, scopes: t.scopes.slice(), createdAt: t.createdAt, expiresAt: t.expiresAt,
        expired: t.expiresAt <= now(), lastUsedAt: lastUsed.has(t.id) ? lastUsed.get(t.id) : null
    });

    function list() {
        return read().map(view);
    }

    // Returns { token, ...view }: "token" is the only time the value exists.
    function create({ label, days = DEFAULT_DAYS, scopes = ['read'] } = {}) {
        const text = String(label === undefined || label === null ? '' : label).trim();
        if (!text || text.length > 40 || /[\u0000-\u001f]/.test(text)) throw new ApiTokenError('Give the token a label of 1 to 40 characters (what it is for).');
        const n = Number(days);
        if (!Number.isInteger(n) || n < 1 || n > MAX_DAYS) throw new ApiTokenError('"days" must be a whole number from 1 to ' + MAX_DAYS + '.');
        if (!Array.isArray(scopes) || scopes.length === 0 || scopes.some((s) => !SCOPES.includes(s))) throw new ApiTokenError('The only scope is: ' + SCOPES.join(', ') + '.');
        const tokens = read();
        if (tokens.length >= MAX_TOKENS) throw new ApiTokenError('At most ' + MAX_TOKENS + ' tokens. Revoke one first.');
        const token = PREFIX + crypto.randomBytes(32).toString('base64url');
        let id;
        do { id = crypto.randomBytes(4).toString('hex'); } while (tokens.some((t) => t.id === id));
        const record = { id, label: text, hash: sha256(token).toString('hex'), scopes: [...new Set(scopes)], createdAt: now(), expiresAt: now() + n * 86400000 };
        tokens.push(record);
        write(tokens);
        return Object.assign({ token }, view(record));
    }

    function revoke(id) {
        const tokens = read();
        const next = tokens.filter((t) => t.id !== id);
        if (next.length === tokens.length) return false;
        write(next);
        lastUsed.delete(id);
        return true;
    }

    // every token at once (clean room, lockdown): returns how many
    function revokeAll() {
        const tokens = read();
        write([]);
        lastUsed.clear();
        return tokens.length;
    }

    // The token a request brought -> { id, label, scopes } or null (wrong, unknown, expired or revoked). Compares hashes in constant time.
    function verify(raw) {
        if (typeof raw !== 'string' || !TOKEN_RE.test(raw)) return null;
        const given = sha256(raw);
        let found = null;
        for (const t of read()) {
            if (crypto.timingSafeEqual(given, Buffer.from(t.hash, 'hex')) && t.expiresAt > now()) found = t;
        }
        if (!found) return null;
        lastUsed.set(found.id, now());
        return { id: found.id, label: found.label, scopes: found.scopes.slice() };
    }

    return { list, create, revoke, revokeAll, verify, file };
}

module.exports = { createApiTokens, ApiTokenError, FILE, MAX_TOKENS, MAX_DAYS, DEFAULT_DAYS, SCOPES, TOKEN_RE };
