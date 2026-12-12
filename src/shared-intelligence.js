/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Shared Intelligence API (spec 24.2): a narrow, read-only view of PUBLIC game metadata that Core and (later) modules can use.
// Contract version 1. The names below were chosen here; they are not an existing Steam API.
//
//   games.getByAppId(appId)          -> { appid, name|null, ownedByAccounts, provenance } | null
//   games.search(query, { limit })   -> [{ appid, name, ownedByAccounts }]   (case-insensitive substring of the name, or the exact app id)
//   games.getMetadataStatus(appId)   -> { appid, known, hasName, ownedByAccounts, status, ageSeconds }
//   cache.get(source, key)           -> value | undefined
//   cache.invalidate(source, key?)   -> number of entries removed
//   events.subscribe(types, fn)      -> unsubscribe function (only events whose privacy class is "public")
//   cache.registerSource(id, { ttlMs, parserVersion, maxEntries, maxRequestsPerHour, kind })   (Core only; spec 21.9)
//   cache.acquire(source)            -> { ok, remaining, retryAfterSeconds }  counts one outward request against the source's hourly limit
//   cache.set(source, 'app/<appid>', value)  publishes the local event steam.game.metadata.updated when the stored value changed
//   status()                         -> sources with freshness, parser version and limits; the catalog; what is deliberately NOT kept here
//   clear(source?)                   -> entries removed (the owner can empty the shared cache at any time)
//
// Where the data comes from: the game names and types the running accounts already received from Steam (the local app info cache). That is
// all there is. So: only games that at least one signed-in account owns are known; a game nobody here owns is "unknown", not "missing"; no
// store price, review score or release date exists here. Provenance status is "partial" for exactly that reason.
// What is NOT offered: which account owns which game (only a count), logins, tokens, library sizes per account.
//
// Limits: query up to 64 characters, at most 50 results (default 20), app id a positive 32-bit integer, cache values plain JSON up to 16 KB,
// 256 entries per source, only sources registered by Core (registerSource) can hold entries.

const prov = require('./provenance');
const { scanText } = require('./secret-scan');

const CONTRACT_VERSION = 1;
const MAX_QUERY = 64;
const MAX_RESULTS = 50;
const DEFAULT_RESULTS = 20;
const SNAPSHOT_TTL_MS = 60 * 1000;
const CATALOG_SOURCE = 'steam.pics.local';
const PARSER = '1.0.0';
const MAX_VALUE_BYTES = 16 * 1024;
const MAX_ENTRIES = 256;
const MAX_SOURCES = 32;
const SOURCE_KINDS = Object.freeze(['steam-local', 'steam-public', 'third-party-public']);
const APP_KEY = /^app\/([1-9]\d{0,9})$/;
const NOT_CENTRALIZED = Object.freeze(['tokens', 'sessions and cookies', 'account history', 'private wishlists', 'notes', 'any other private data (it stays in the module that owns it)']);

const validAppId = (v) => Number.isInteger(v) && v > 0 && v <= 0xffffffff;
const cleanName = (s) => String(s).replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, '').trim().slice(0, 128);

// idlers: () => array of objects with library() -> [{appid, name}] (src/idler.js). bus: src/event-bus.js or null.
function createIntelligence({ idlers = () => [], bus = null, now = Date.now } = {}) {
    let snap = null; // { at, byId: Map(appid -> {name, count}) }
    function catalog() {
        const t = now();
        if (snap && t - snap.at < SNAPSHOT_TTL_MS) return snap;
        const byId = new Map();
        for (const idler of idlers()) {
            if (!idler || idler.quarantined || typeof idler.library !== 'function') continue; // an account in quarantine is invisible, as for modules
            let lib = [];
            try { lib = idler.library(); } catch (err) { lib = []; }
            for (const g of Array.isArray(lib) ? lib.slice(0, 20000) : []) {
                if (!g || !validAppId(g.appid)) continue;
                const e = byId.get(g.appid) || { name: '', count: 0 };
                e.count++;
                if (!e.name && typeof g.name === 'string') e.name = cleanName(g.name);
                byId.set(g.appid, e);
            }
        }
        snap = { at: t, byId };
        return snap;
    }
    const provenance = (c) => prov.make({ source: CATALOG_SOURCE, parserVersion: PARSER, status: c.byId.size ? 'partial' : 'unavailable', now: c.at, ttlMs: SNAPSHOT_TTL_MS });

    const games = {
        getByAppId(appId) {
            if (!validAppId(appId)) throw new RangeError('appId must be a positive integer');
            const c = catalog(); const e = c.byId.get(appId);
            if (!e) return null;
            return { appid: appId, name: e.name || null, ownedByAccounts: e.count, provenance: provenance(c) };
        },
        search(query, { limit = DEFAULT_RESULTS } = {}) {
            if (typeof query !== 'string' || query.length === 0 || query.length > MAX_QUERY) throw new RangeError('query must be 1 to ' + MAX_QUERY + ' characters');
            const n = Math.max(1, Math.min(MAX_RESULTS, Number.isInteger(limit) ? limit : DEFAULT_RESULTS));
            const q = query.toLowerCase().trim();
            const c = catalog(); const out = [];
            for (const [appid, e] of c.byId) {
                if (String(appid) === q || (e.name && e.name.toLowerCase().includes(q))) out.push({ appid, name: e.name || null, ownedByAccounts: e.count });
            }
            return out.sort((a, b) => (a.name || '￿').localeCompare(b.name || '￿') || a.appid - b.appid).slice(0, n);
        },
        getMetadataStatus(appId) {
            if (!validAppId(appId)) throw new RangeError('appId must be a positive integer');
            const c = catalog(); const e = c.byId.get(appId);
            const rec = provenance(c);
            return { appid: appId, known: Boolean(e), hasName: Boolean(e && e.name), ownedByAccounts: e ? e.count : 0, status: e ? prov.effectiveStatus(rec, now()) : 'not-verified', ageSeconds: prov.ageSeconds(rec, now()) };
        }
    };

    const sources = new Map(); // id -> { ttlMs, parserVersion, maxEntries, maxRequestsPerHour, kind, entries: Map(key -> {text, at}), requests: [t...], parserResets }
    const PV = /^[0-9][0-9A-Za-z.\-]{0,15}$/;
    const cache = {
        registerSource(id, { ttlMs = 3600000, parserVersion = '1', maxEntries = MAX_ENTRIES, maxRequestsPerHour = 60, kind = 'steam-public' } = {}) {
            if (typeof id !== 'string' || !/^[a-z][a-z0-9.-]{1,47}$/.test(id)) throw new Error('bad source id');
            if (!Number.isFinite(ttlMs) || ttlMs <= 0 || ttlMs > 7 * 86400000) throw new Error('ttlMs must be between 1 ms and 7 days');
            if (typeof parserVersion !== 'string' || !PV.test(parserVersion)) throw new Error('bad parser version');
            if (!Number.isInteger(maxEntries) || maxEntries < 1 || maxEntries > MAX_ENTRIES) throw new Error('maxEntries must be 1 to ' + MAX_ENTRIES);
            if (!Number.isInteger(maxRequestsPerHour) || maxRequestsPerHour < 1 || maxRequestsPerHour > 3600) throw new Error('maxRequestsPerHour must be 1 to 3600');
            if (!SOURCE_KINDS.includes(kind)) throw new Error('bad source kind');
            const have = sources.get(id);
            if (have) {
                // A new parser version means the stored values were read by other code: they are dropped, not reinterpreted.
                if (have.parserVersion !== parserVersion) { have.entries.clear(); have.parserVersion = parserVersion; have.parserResets++; }
                return;
            }
            if (sources.size >= MAX_SOURCES) throw new Error('too many cache sources');
            sources.set(id, { ttlMs, parserVersion, maxEntries, maxRequestsPerHour, kind, entries: new Map(), requests: [], parserResets: 0 });
        },
        set(source, key, value) {
            const s = sources.get(source);
            if (!s) throw new Error('unknown cache source');
            if (typeof key !== 'string' || key.length === 0 || key.length > 96) throw new RangeError('bad key');
            const text = JSON.stringify(value);
            if (text === undefined || text.length > MAX_VALUE_BYTES) throw new RangeError('value is not plain JSON or is too large');
            // Private data is not centralized here: a Steam ID, a token-like string or a key of a known secret format is refused.
            if (/7656119\d{10}/.test(key + text) || scanText(key + '\n' + text).length) throw new RangeError('private data is not kept in the shared cache');
            const before = s.entries.get(key);
            const changed = !before || before.text !== text || now() - before.at >= s.ttlMs;
            if (!before && s.entries.size >= s.maxEntries) s.entries.delete(s.entries.keys().next().value);
            s.entries.set(key, { text, at: now() });
            const m = APP_KEY.exec(key);
            if (changed && m && bus) { try { bus.publish('steam.game.metadata.updated', { source: 'shared-intelligence', data: { appid: Number(m[1]) } }); } catch (err) { /* an event never fails a cache write */ } }
        },
        get(source, key) {
            const s = sources.get(source);
            if (!s) return undefined;
            const e = s.entries.get(key);
            if (!e) return undefined;
            if (now() - e.at >= s.ttlMs) { s.entries.delete(key); return undefined; }
            return JSON.parse(e.text); // a copy: a caller cannot change what is stored
        },
        // One outward request of a module or of Core is counted here before it is made. This does not make the request and does not
        // reach the network; it only keeps the hourly limit of the source in one place.
        acquire(source) {
            const s = sources.get(source);
            if (!s) throw new Error('unknown cache source');
            const t = now();
            s.requests = s.requests.filter((x) => t - x < 3600000);
            if (s.requests.length >= s.maxRequestsPerHour) return { ok: false, remaining: 0, retryAfterSeconds: Math.max(1, Math.ceil((s.requests[0] + 3600000 - t) / 1000)) };
            s.requests.push(t);
            return { ok: true, remaining: s.maxRequestsPerHour - s.requests.length, retryAfterSeconds: 0 };
        },
        invalidate(source, key = null) {
            const s = sources.get(source);
            if (!s) return 0;
            if (key === null) { const n = s.entries.size; s.entries.clear(); return n; }
            return s.entries.delete(key) ? 1 : 0;
        }
    };

    function sourceRows() {
        const t = now();
        return Array.from(sources, ([id, s]) => {
            const ages = Array.from(s.entries.values()).map((e) => t - e.at);
            const fresh = ages.filter((a) => a < s.ttlMs).length;
            const recent = s.requests.filter((x) => t - x < 3600000).length;
            return { id, kind: s.kind, parserVersion: s.parserVersion, parserResets: s.parserResets, ttlSeconds: Math.round(s.ttlMs / 1000), entries: s.entries.size, fresh, stale: s.entries.size - fresh, oldestAgeSeconds: ages.length ? Math.floor(Math.max(...ages) / 1000) : null, maxEntries: s.maxEntries, requestsLastHour: recent, maxRequestsPerHour: s.maxRequestsPerHour };
        });
    }
    // What the owner sees: sources with freshness and limits, the catalog, and what is deliberately not kept. Read-only.
    function status() {
        const c = catalog();
        return {
            contractVersion: CONTRACT_VERSION, storage: 'memory only; the cache is empty after every restart',
            catalog: { source: CATALOG_SOURCE, parserVersion: PARSER, games: c.byId.size, ageSeconds: Math.floor((now() - c.at) / 1000), limits: 'only games a signed-in account owns; no prices, reviews or release dates' },
            sources: sourceRows(), notCentralized: NOT_CENTRALIZED.slice(),
            notYetConnected: 'No module reads or fills this cache yet (there is no module capability for it); today it is a Core service.'
        };
    }
    function clear(source = null) {
        if (source !== null) return cache.invalidate(source);
        let n = 0; for (const id of sources.keys()) n += cache.invalidate(id);
        snap = null;
        return n;
    }

    const events = {
        subscribe(types, fn) {
            if (!bus) throw new Error('no event bus');
            return bus.subscribe(types, fn, { privacy: ['public'] });
        }
    };

    return { contractVersion: CONTRACT_VERSION, games, cache, events, status, clear, refresh: () => { snap = null; } };
}

module.exports = { createIntelligence, CONTRACT_VERSION, MAX_QUERY, MAX_RESULTS, SOURCE_KINDS, NOT_CENTRALIZED };
