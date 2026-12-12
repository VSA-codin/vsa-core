/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Local Event Bus (spec 24.1). Versioned, sanitized, in-memory, one process. Nothing is sent over the network and nothing is stored on disk.
//
// Every event: { eventId, schemaVersion, type, occurredAt, source, scope, privacy, data }.
//  - `type` must be one of EVENT_TYPES. An unknown type is refused, so a typo cannot create a new kind of event.
//  - `data` may hold ONLY the keys listed for that type, with the listed kind of value (short token string, integer, boolean). Anything else is
//    dropped; a value that looks like a secret is refused. There is no free text, so nothing from Steam pages, chat or logs travels on the bus.
//  - Accounts appear only as the masked label the panel uses (never a login) and only for events whose scope is "account".
//  - `privacy` is the class of the event: "public" (metadata of games, safe for any module that may listen) or "local" (about this installation).
//
// Limits: 200 events kept for history; 64 listeners; at most 120 events a minute per type (extra ones are counted, not delivered).
// A listener that throws is skipped and counted; it never stops other listeners or the code that published.

const crypto = require('crypto');

const SCHEMA_VERSION = 1;
const MAX_HISTORY = 200;
const MAX_LISTENERS = 64;
const PER_MINUTE = 120;
const TOKEN_RE = /^[A-Za-z0-9._:\-]{1,64}$/;
const SECRETISH = /(?:[A-Za-z0-9+\/_-]{40,}|eyJ[A-Za-z0-9_-]{10,}|bearer\s|password|secret|token=|cookie)/i;

const EVENT_TYPES = Object.freeze({
    'account.status.changed': { scope: 'account', privacy: 'local', data: { from: 'token', to: 'token' } },
    'farm.progress.updated': { scope: 'account', privacy: 'local', data: { games: 'int', dropsLeft: 'int' } },
    'farm.read.failed': { scope: 'account', privacy: 'local', data: { kind: 'token' } },
    'resource.threshold.exceeded': { scope: 'global', privacy: 'local', data: { metric: 'token', level: 'token' } },
    'steam.game.metadata.updated': { scope: 'global', privacy: 'public', data: { appid: 'int' } },
    'steam.news.item.detected': { scope: 'global', privacy: 'public', data: { appid: 'int' } },
    'market.price.threshold.crossed': { scope: 'global', privacy: 'public', data: { appid: 'int', direction: 'token' } },
    'module.crashed': { scope: 'module', privacy: 'local', data: { moduleId: 'token' } },
    'module.permission.revoked': { scope: 'module', privacy: 'local', data: { moduleId: 'token', capability: 'token' } },
    'backup.verification.completed': { scope: 'global', privacy: 'local', data: { ok: 'bool' } }
});

const KINDS = {
    token: (v) => typeof v === 'string' && TOKEN_RE.test(v) && !SECRETISH.test(v),
    int: (v) => Number.isSafeInteger(v) && v >= 0 && v <= 2 ** 40,
    bool: (v) => typeof v === 'boolean'
};

const own = (obj, key) => typeof key === 'string' && Object.prototype.hasOwnProperty.call(obj, key);

function sanitizeData(type, data) {
    const spec = EVENT_TYPES[type].data;
    const out = {};
    const src = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    for (const [key, kind] of Object.entries(spec)) {
        if (!(key in src)) continue;
        if (!KINDS[kind](src[key])) throw new Error('event ' + type + ': "' + key + '" is not a valid ' + kind);
        out[key] = src[key];
    }
    return out;
}

function createEventBus({ now = Date.now, idFn = () => crypto.randomBytes(8).toString('hex') } = {}) {
    const listeners = new Set();
    const history = [];
    const counters = { published: 0, delivered: 0, listenerErrors: 0, rejected: 0, rateLimited: 0 };
    const windows = new Map(); // type -> [windowStart, count]

    function publish(type, { source, scope = null, data = {}, account = null } = {}) {
        const def = own(EVENT_TYPES, type) ? EVENT_TYPES[type] : null;
        if (!def) { counters.rejected++; throw new Error('unknown event type'); }
        if (typeof source !== 'string' || !/^[a-z][a-z0-9-]{1,31}$/.test(source)) { counters.rejected++; throw new Error('event ' + type + ': "source" must be a short lowercase id'); }
        if (scope !== null && scope !== def.scope) { counters.rejected++; throw new Error('event ' + type + ': scope must be "' + def.scope + '"'); }
        let clean;
        try { clean = sanitizeData(type, data); } catch (err) { counters.rejected++; throw err; }
        const t = now();
        const w = windows.get(type);
        if (!w || t - w[0] >= 60000) windows.set(type, [t, 1]);
        else if (++w[1] > PER_MINUTE) { counters.rateLimited++; return null; }
        const event = { eventId: idFn(), schemaVersion: SCHEMA_VERSION, type, occurredAt: new Date(t).toISOString(), source, scope: def.scope, privacy: def.privacy, data: clean };
        if (def.scope === 'account') {
            if (typeof account !== 'string' || account.length === 0 || account.length > 40 || /[\u0000-\u001f]/.test(account)) { counters.rejected++; throw new Error('event ' + type + ': needs the masked account label'); }
            event.account = account;
        }
        Object.freeze(event.data); Object.freeze(event);
        counters.published++;
        history.push(event);
        if (history.length > MAX_HISTORY) history.shift();
        for (const l of Array.from(listeners)) {
            if (l.types && !l.types.has(type)) continue;
            if (l.privacy && !l.privacy.has(event.privacy)) continue;
            try { l.fn(event); counters.delivered++; } catch (err) { counters.listenerErrors++; }
        }
        return event;
    }

    // types: an array of event types, or null for every type. privacy: optional array of classes the listener may see.
    function subscribe(types, fn, { privacy = null } = {}) {
        if (typeof fn !== 'function') throw new Error('a listener must be a function');
        if (listeners.size >= MAX_LISTENERS) throw new Error('too many listeners');
        let set = null;
        if (types !== null) {
            if (!Array.isArray(types) || types.length === 0 || types.some((x) => !own(EVENT_TYPES, x))) throw new Error('unknown event type in the subscription');
            set = new Set(types);
        }
        const entry = { fn, types: set, privacy: Array.isArray(privacy) ? new Set(privacy) : null };
        listeners.add(entry);
        return () => { listeners.delete(entry); };
    }

    function recent({ type = null, limit = 50, account = null } = {}) {
        const n = Math.max(1, Math.min(MAX_HISTORY, Number.isInteger(limit) ? limit : 50));
        return history.filter((e) => (!type || e.type === type) && (!account || e.account === account)).slice(-n);
    }

    const stats = () => ({ schemaVersion: SCHEMA_VERSION, listeners: listeners.size, kept: history.length, ...counters });

    return { publish, subscribe, recent, stats };
}

module.exports = { createEventBus, EVENT_TYPES, SCHEMA_VERSION, MAX_HISTORY, PER_MINUTE };
