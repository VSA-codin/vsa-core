/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// The Network Broker (spec 4.7): the ONE place where a panel module's request reaches the internet.
//
// A module never gives an address. It names an endpoint from the CATALOG below and gives a few plain parameters; this code builds the
// request itself (host, port 443, path, query, headers), resolves the host, refuses every non-public address (src/network-guard.js),
// connects to the address it checked (the TLS name stays the host name, the certificate is verified as usual), refuses redirects,
// limits time, size and rate, checks the content type and the shape of the answer, and hands back the text. A module cannot send
// headers, cookies, a proxy or a port, and nothing of the owner's accounts is ever attached.
//
// What this does NOT do: it cannot stop a module that opens a socket itself. That is stopped only by the system-level sandbox
// (src/sandbox-provider.js, "no network" in its self-test); a bundled module under the Node permission model alone still could. See SECURITY.md.

const dns = require('dns');
const https = require('https');
const { resolvePublic, isPublicAddress } = require('./network-guard');
const flow = require('./flow');
const { createBreakerSet } = require('./circuit-breaker');
const { monoNow } = require('./trusted-time');

const MAX_PATH = 600;
const UNSAFE_TEXT = /[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// One entry per operation. "params" are the only things a module can set; "fixed" is added by Core. No entry allows redirects.
//   mode: "default" = used by a bundled module that the owner enabled (every module is opt-in anyway); the data sent is listed in "sends".
const CATALOG = Object.freeze({
    'news.app': Object.freeze({
        host: 'api.steampowered.com', method: 'GET', path: '/ISteamNews/GetNewsForApp/v2/',
        params: { appid: { type: 'int', min: 1, max: 2147483647 }, count: { type: 'int', min: 1, max: 50 } },
        fixed: { maxlength: '600', format: 'json' },
        contentType: /^application\/json\b/i, maxBytes: 512 * 1024, timeoutMs: 10000, minGapMs: 1500, pauseOn429Ms: 15 * 60000, cacheMs: 10 * 60000,
        check: (d) => isObject(d) && isObject(d.appnews),
        reason: 'Public Steam news posts of one game.', sends: 'the game id (appid) and how many posts', mode: 'default'
    }),
    'store.search': Object.freeze({
        host: 'store.steampowered.com', method: 'GET', path: '/api/storesearch/',
        params: { term: { type: 'text', min: 1, max: 80 }, cc: { type: 'enum', values: ['us', 'gb', 'de', 'fr', 'es', 'it', 'pl', 'nl', 'se', 'no', 'dk', 'fi', 'cz', 'br', 'ca', 'au', 'jp', 'kr', 'tr', 'ua'] }, l: { type: 'enum', values: ['english', 'polish', 'german', 'french', 'spanish', 'russian'] } },
        fixed: {},
        contentType: /^application\/json\b/i, maxBytes: 1024 * 1024, timeoutMs: 10000, minGapMs: 1500, pauseOn429Ms: 10 * 60000, cacheMs: 5 * 60000,
        check: (d) => isObject(d) && Array.isArray(d.items),
        reason: 'Search of the public Steam store.', sends: 'the search text you typed, a country code and a language', mode: 'default'
    }),
    'store.details': Object.freeze({
        host: 'store.steampowered.com', method: 'GET', path: '/api/appdetails',
        params: { appids: { type: 'int', min: 1, max: 2147483647 }, cc: { type: 'enum', values: ['us', 'gb', 'de', 'fr', 'es', 'it', 'pl', 'nl', 'se', 'no', 'dk', 'fi', 'cz', 'br', 'ca', 'au', 'jp', 'kr', 'tr', 'ua'] }, l: { type: 'enum', values: ['english', 'polish', 'german', 'french', 'spanish', 'russian'] } },
        fixed: {},
        contentType: /^application\/json\b/i, maxBytes: 1024 * 1024, timeoutMs: 10000, minGapMs: 1500, pauseOn429Ms: 10 * 60000, cacheMs: 30 * 60000,
        check: (d) => isObject(d),
        reason: 'Public store page data of one game.', sends: 'the game id, a country code and a language', mode: 'default'
    }),
    // The public review summary and the newest public reviews of one game. The game id is part of the path (a {name} in "path" is filled from the
    // validated parameter of that name). The answer holds author ids; the module that reads it must not keep them (Review Pulse drops them).
    'store.reviews': Object.freeze({
        host: 'store.steampowered.com', method: 'GET', path: '/appreviews/{appid}',
        params: { appid: { type: 'int', min: 1, max: 2147483647, inPath: true }, language: { type: 'enum', values: ['all', 'english', 'polish', 'german', 'french', 'spanish', 'russian'] }, filter: { type: 'enum', values: ['recent', 'updated', 'all'] }, num_per_page: { type: 'int', min: 0, max: 20 } },
        fixed: { json: '1', review_type: 'all', purchase_type: 'all' },
        contentType: /^application\/json\b/i, maxBytes: 1024 * 1024, timeoutMs: 10000, minGapMs: 1500, pauseOn429Ms: 10 * 60000, cacheMs: 10 * 60000,
        check: (d) => isObject(d) && isObject(d.query_summary),
        reason: 'Public review counts and the newest public reviews of one game (read only).', sends: 'the game id, a language, a filter and how many reviews', mode: 'default'
    }),
    'market.priceoverview': Object.freeze({
        host: 'steamcommunity.com', method: 'GET', path: '/market/priceoverview/',
        params: { appid: { type: 'int', min: 1, max: 2147483647 }, currency: { type: 'int', min: 1, max: 100 }, market_hash_name: { type: 'text', min: 1, max: 200 } },
        fixed: {},
        contentType: /^application\/json\b/i, maxBytes: 64 * 1024, timeoutMs: 10000, minGapMs: 4000, pauseOn429Ms: 30 * 60000, cacheMs: 2 * 60000,
        check: (d) => isObject(d) && typeof d.success === 'boolean',
        reason: 'Public Steam Community Market price of one item (read only).', sends: 'the game id, a currency code and the exact item name', mode: 'default'
    })
});

const err = (message, status, code, extra) => Object.assign(new Error(message), { status, code }, extra || {});

// -> the query string for one endpoint, from validated parameters only. Unknown or missing parameters are refused.
function buildQuery(def, params) {
    if (!isObject(params)) throw err('The parameters must be an object.', 400, 'BAD_PARAMS');
    const names = Object.keys(def.params);
    for (const key of Object.keys(params)) if (!Object.prototype.hasOwnProperty.call(def.params, key)) throw err('Unknown parameter "' + String(key).slice(0, 30) + '".', 400, 'BAD_PARAMS');
    const pairs = [];
    for (const name of names) {
        const spec = def.params[name];
        const value = params[name];
        if (value === undefined || value === null) throw err('Missing parameter "' + name + '".', 400, 'BAD_PARAMS');
        let text;
        if (spec.type === 'int') {
            const n = typeof value === 'number' ? value : (typeof value === 'string' && /^\d{1,10}$/.test(value) ? Number(value) : NaN);
            if (!Number.isInteger(n) || n < spec.min || n > spec.max) throw err('Parameter "' + name + '" is out of range.', 400, 'BAD_PARAMS');
            text = String(n);
        } else if (spec.type === 'enum') {
            if (typeof value !== 'string' || !spec.values.includes(value)) throw err('Parameter "' + name + '" is not an allowed value.', 400, 'BAD_PARAMS');
            text = value;
        } else {
            if (typeof value !== 'string') throw err('Parameter "' + name + '" must be text.', 400, 'BAD_PARAMS');
            const s = value.trim();
            if (s.length < spec.min || s.length > spec.max || UNSAFE_TEXT.test(s)) throw err('Parameter "' + name + '" is not valid text.', 400, 'BAD_PARAMS');
            text = s;
        }
        if (!spec.inPath) pairs.push([name, text]);
    }
    for (const [k, v] of Object.entries(def.fixed || {})) pairs.push([k, v]);
    return pairs.map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&');
}

// The path of a request: a {name} in the catalog path is replaced by the validated whole number of that parameter (after buildQuery checked it).
const pathOf = (def, params) => def.path.replace(/\{(\w+)\}/g, (m, n) => String(Number(params[n])));

// The full address of a request, for documentation and tests (it is never given to a module and never read from one).
function describe(endpointId, params) {
    const def = CATALOG[endpointId];
    if (!def) throw err('Unknown endpoint.', 404, 'UNKNOWN_ENDPOINT');
    const q = buildQuery(def, params);
    return 'https://' + def.host + pathOf(def, params) + '?' + q;
}

// The real transport. It connects to the ADDRESS that was checked (no second lookup), keeps the host name for TLS (SNI and certificate
// check) and for the Host header, and looks at the address of the socket again once connected. { port, ca, isAllowed } exist for the tests only (nothing a module sends can reach them).
function makeHttpsTransport({ port = 443, ca = undefined, lib = https, isAllowed = isPublicAddress } = {}) {
    return function transport({ ip, host, path, timeoutMs, maxBytes, headers }) {
        return new Promise((resolve, reject) => {
            let done = false;
            const finish = (fn, value) => { if (!done) { done = true; fn(value); } };
            const req = lib.request({ host: ip, port, servername: host, method: 'GET', path, headers: Object.assign({ Host: host }, headers), timeout: timeoutMs, agent: false, rejectUnauthorized: true, ca }, (res) => {
                const chunks = [];
                let size = 0;
                res.on('data', (chunk) => {
                    size += chunk.length;
                    if (size > maxBytes) { finish(reject, err('The answer is larger than ' + maxBytes + ' bytes.', 502, 'TOO_LARGE')); req.destroy(); return; }
                    chunks.push(chunk);
                });
                res.on('end', () => finish(resolve, { status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
                res.on('error', () => finish(reject, err('The connection failed.', 502, 'NETWORK')));
            });
            req.on('socket', (socket) => {
                const check = () => { if (!isAllowed(socket.remoteAddress)) { finish(reject, err('The connection went to a non-public address.', 403, 'ADDRESS_NOT_ALLOWED')); req.destroy(); } };
                if (socket.connecting) socket.once('secureConnect', check); else check();
            });
            req.on('timeout', () => { finish(reject, err('No answer in ' + timeoutMs / 1000 + ' s.', 504, 'TIMEOUT')); req.destroy(); });
            req.on('error', () => finish(reject, err('The connection failed.', 502, 'NETWORK')));
            req.end();
        });
    };
}

function retryAfterMs(value, fallback, now) {
    const text = String(value || '').trim();
    if (/^\d{1,6}$/.test(text)) return Math.min(Math.max(Number(text) * 1000, 60000), 6 * 3600000);
    const when = Date.parse(text);
    if (Number.isFinite(when) && when > now) return Math.min(Math.max(when - now, 60000), 6 * 3600000);
    return fallback;
}

const defaultLookup = (host) => dns.promises.lookup(host, { all: true, verbatim: true });

// transport / lookup / now / sleep are injectable for the tests. log gets only: module, endpoint, status, milliseconds.
// gate (optional): (kind) => ({ ok, reason, retryInMs }), the resource governor: while the machine is under pressure a NEW request is refused (503).
// perMinute (optional): () => number, the most requests that may reach the outside world in one minute, all endpoints together (the profile's budget).
// A request answered from the small cache (public data only, short time) costs no budget and no network.
function createBroker({ transport = makeHttpsTransport(), lookup = defaultLookup, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = null, maxParallelTotal = 4, userAgent = 'VSA-Core-module (+https://github.com/VSA-codin/vsa-core)', gate = null, perMinute = null, breakerOptions = {} } = {}) {
    // Durations (breaker windows, request spacing, cache lifetime, the per-minute window) use a clock that cannot go back (spec 12.19); when a test
    // injects its own `now`, that one is used for both. Dates (a Retry-After header, "retry at") stay on the wall clock.
    const tick = now === Date.now ? monoNow : now;
    const breakers = createBreakerSet(breakerOptions, tick);
    const cache = new Map(); // endpoint + query -> { at, text }
    const MAX_CACHE = 100;
    let sent = []; // start times of real requests in the last minute
    const state = new Map(); // moduleId + endpoint -> { active, lastStart, blockedUntil, waiters }
    let total = 0;
    const totalWaiters = [];
    const slot = (key) => { if (!state.has(key)) state.set(key, { active: 0, lastStart: 0, blockedUntil: 0, waiters: [] }); return state.get(key); };
    const say = (text) => { if (log && typeof log.info === 'function') log.info('network broker: ' + text); };

    async function acquire(s, def) {
        if (s.active >= 1) await new Promise((resolve) => s.waiters.push(resolve));
        s.active++;
        if (total >= maxParallelTotal) await new Promise((resolve) => totalWaiters.push(resolve));
        total++;
        const wait = s.lastStart + def.minGapMs - tick();
        s.lastStart = Math.max(tick(), s.lastStart + def.minGapMs);
        if (wait > 0) await sleep(wait);
    }
    function release(s) {
        s.active--; total--;
        const a = s.waiters.shift(); if (a) a();
        const b = totalWaiters.shift(); if (b) b();
    }

    // moduleId: who asks. allowed: the endpoint ids this module's manifest lists ("network.endpoints"). Returns { status, body, blockedUntil }.
    async function request({ moduleId, endpoint, params, allowed }) {
        const def = Object.prototype.hasOwnProperty.call(CATALOG, endpoint) ? CATALOG[endpoint] : null;
        if (!def) throw err('Unknown endpoint.', 404, 'UNKNOWN_ENDPOINT');
        if (!Array.isArray(allowed) || !allowed.includes(endpoint)) throw err('This module did not declare the endpoint "' + endpoint + '" (module.json, network.endpoints).', 403, 'ENDPOINT_NOT_DECLARED');
        const query = buildQuery(def, params);
        // the data-flow policy (src/flow.js): only Public data leaves the machine, whatever the host
        const flowCheck = flow.check('broker', params);
        if (!flowCheck.ok) { say(String(moduleId) + ' ' + endpoint + ' refused by the data-flow policy (' + flowCheck.class + ')'); throw err('The data-flow policy does not let this value leave the machine (it looks like ' + flowCheck.class + ' data).', 403, 'FLOW_BLOCKED'); }
        const path = pathOf(def, params) + '?' + query;
        if (path.length > MAX_PATH) throw err('The request is too long.', 400, 'BAD_PARAMS');
        const cacheKey = endpoint + '|' + path;
        const hit = cache.get(cacheKey);
        if (hit && tick() - hit.at < def.cacheMs) return { status: 200, body: hit.text, blockedUntil: 0, cached: true };
        if (hit) cache.delete(cacheKey);
        const s = slot(String(moduleId) + '|' + endpoint);
        const paused = () => err('Steam asked to slow down; paused until ' + new Date(s.blockedUntil).toISOString(), 429, 'RATE_LIMITED', { retryAt: s.blockedUntil });
        if (now() < s.blockedUntil) throw paused();
        if (gate) { const g = gate('network'); if (g && g.ok === false) throw err('New requests are held: ' + String(g.reason || 'the machine is busy') + '.', 503, 'HELD', { retryAt: now() + (Number(g.retryInMs) || 15000) }); }
        const breaker = breakers.get(def.host);
        const b = breaker.allow();
        if (!b.ok) throw err('This server did not answer several times; it is not called again until ' + new Date(now() + b.retryInMs).toISOString() + '.', 503, 'CIRCUIT_OPEN', { retryAt: now() + b.retryInMs });
        sent = sent.filter((t) => tick() - t < 60000);
        const budget = typeof perMinute === 'function' ? perMinute() : 0;
        if (budget > 0 && sent.length >= budget) { breaker.neutral(); throw err('The request budget of this minute is used (' + budget + '). Try again later.', 429, 'BUDGET', { retryAt: sent[0] + 60000 }); }
        sent.push(tick());
        const started = tick();
        let health = 'neutral';
        try { await acquire(s, def); } catch (e) { breaker.neutral(); throw e; }
        let status = 0;
        try {
            if (now() < s.blockedUntil) throw paused();
            const addresses = await resolvePublic(def.host, lookup);
            let res;
            try {
                res = await transport({ ip: addresses[0], host: def.host, path, timeoutMs: def.timeoutMs, maxBytes: def.maxBytes, headers: { 'User-Agent': userAgent, Accept: 'application/json', 'Accept-Encoding': 'identity' } });
            } catch (e) {
                if (e && (e.code === 'NETWORK' || e.code === 'TIMEOUT')) health = 'bad';
                throw e;
            }
            status = res.status;
            if (res.status >= 500) health = 'bad';
            if (res.status === 429) {
                s.blockedUntil = now() + retryAfterMs(res.headers && res.headers['retry-after'], def.pauseOn429Ms, now());
                throw paused();
            }
            if (res.status >= 300 && res.status < 400) throw err('The server tried to redirect; redirects are not followed.', 502, 'REDIRECT_REFUSED');
            if (res.status < 200 || res.status > 299) throw err('Steam answered ' + res.status + '.', 502, 'HTTP_' + res.status);
            const encoding = String((res.headers && res.headers['content-encoding']) || 'identity').toLowerCase();
            if (encoding !== 'identity') throw err('The answer is compressed; only plain answers are accepted.', 502, 'BAD_FORMAT');
            if (!def.contentType.test(String((res.headers && res.headers['content-type']) || ''))) throw err('The answer has an unexpected content type.', 502, 'BAD_FORMAT');
            const text = Buffer.isBuffer(res.body) ? res.body.toString('utf8') : String(res.body);
            let data;
            try { data = JSON.parse(text); } catch (e) { throw err('The answer is not JSON.', 502, 'BAD_FORMAT'); }
            if (!def.check(data)) throw err('The answer does not have the expected shape (the format may have changed).', 502, 'BAD_FORMAT');
            health = 'good';
            if (def.cacheMs > 0) {
                if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value);
                cache.set(cacheKey, { at: tick(), text });
            }
            return { status: res.status, body: text, blockedUntil: s.blockedUntil };
        } finally {
            if (health === 'good') breaker.success(); else if (health === 'bad') breaker.failure(); else breaker.neutral();
            release(s);
            say(String(moduleId) + ' ' + endpoint + ' status ' + status + ' ' + (tick() - started) + ' ms');
        }
    }

    return {
        request,
        breakers: () => breakers.snapshot(),
        blockedUntil: (moduleId, endpoint) => { const s = state.get(String(moduleId) + '|' + endpoint); return s && s.blockedUntil > now() ? s.blockedUntil : 0; }
    };
}

module.exports = { CATALOG, createBroker, makeHttpsTransport, buildQuery, describe };
