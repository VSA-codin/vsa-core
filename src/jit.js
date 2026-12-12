/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Just-in-time permissions (spec 12.4): a short, single-use consent for ONE sensitive operation of ONE module on ONE account.
//
// Who issues it: the panel server, and only in the middle of a request that a signed-in panel user just made (a click on a button of the module's page).
// Who needs it: src/module-host.js, for the operations listed in JIT_OPERATIONS. A module that calls such an operation on its own (a timer, a loop,
// a compromised page without a user request) gets 403, because no consent exists.
// What it is: memory only (a restart drops every grant), bound to module + operation + account, valid for a few seconds, used at most `calls`
// times, never extended, never handed to the module (the module cannot read or pass one). It holds no token, password, cookie or key.
// It is enforced in the main process; the panel page only shows the confirmation.

const crypto = require('crypto');

const TTL_MS = 30 * 1000;
const MAX_TTL_MS = 120 * 1000;
const MAX_ACTIVE = 64;

// operation = "<capability>.<method>"; the panel route of the module that makes the user's click count as consent
const JIT_OPERATIONS = Object.freeze({
    'twofa.begin': 'POST begin',
    'twofa.finish': 'POST finish',
    'twofa.code': 'POST code'
});

function createJit({ now = () => Date.now(), ttlMs = TTL_MS } = {}) {
    const ttl = Math.min(Math.max(1000, ttlMs), MAX_TTL_MS);
    const grants = new Map(); // id -> { module, op, account, left, expiresAt }
    const counters = { issued: 0, used: 0, expired: 0, refused: 0, revoked: 0 };

    function sweep() {
        const t = now();
        for (const [id, g] of grants) if (g.expiresAt <= t) { grants.delete(id); counters.expired++; }
    }

    // account must be a plain text id (the panel's opaque account id); the module name and operation must be known names.
    function issue({ module, op, account, calls = 1 }) {
        sweep();
        if (typeof module !== 'string' || !/^[a-z][a-z0-9-]{1,23}$/.test(module)) return null;
        if (!Object.prototype.hasOwnProperty.call(JIT_OPERATIONS, op)) return null;
        if (typeof account !== 'string' || !account || account.length > 100) return null;
        if (grants.size >= MAX_ACTIVE) return null;
        const id = crypto.randomBytes(12).toString('hex');
        grants.set(id, { module, op, account, left: Math.min(Math.max(1, calls | 0), 3), expiresAt: now() + ttl });
        counters.issued++;
        return { id, expiresAt: now() + ttl };
    }

    // true once per call allowed; false when there is no matching, live grant.
    function consume({ module, op, account }) {
        sweep();
        for (const [id, g] of grants) {
            if (g.module === module && g.op === op && g.account === account) {
                g.left--;
                if (g.left <= 0) grants.delete(id);
                counters.used++;
                return true;
            }
        }
        counters.refused++;
        return false;
    }

    function drop(id) { return id ? grants.delete(id) : false; }

    // every grant of one module (instant revocation); returns how many were cancelled
    function revokeModule(module) {
        let n = 0;
        for (const [id, g] of grants) if (g.module === module) { grants.delete(id); n++; }
        counters.revoked += n;
        return n;
    }

    // every grant of every module (Emergency Lockdown); returns how many were cancelled
    function revokeAll() {
        const n = grants.size;
        grants.clear();
        counters.revoked += n;
        return n;
    }

    function active(module = null) {
        sweep();
        let n = 0;
        for (const g of grants.values()) if (!module || g.module === module) n++;
        return n;
    }

    return { issue, consume, drop, revokeModule, revokeAll, active, counters, ttlMs: ttl };
}

module.exports = { createJit, JIT_OPERATIONS, TTL_MS };
