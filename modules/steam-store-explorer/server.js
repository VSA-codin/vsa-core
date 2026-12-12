/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Steam Store Explorer: find a game's AppID by name, read public store data, keep a list of "my AppIDs" with tags, export it.
// Public data only: no account, no cookie, no token, no key. Hosts are fixed in provider.js; the input is a name or a number, never a URL.
// It never changes VSA settings: it exports a text that you paste into config.json yourself.

const path = require('path');
const { readJson, writeJson } = require('../_shared/store');
const { createBrokerClient } = require('../_shared/broker');
const { cleanLabel, parseAppId } = require('../_shared/text');
const { COUNTRIES, LANGUAGES, createProvider } = require('./provider');
const tools = require('./tools');

const TAGS = Object.freeze(['test', 'rotation', 'do-not-run', 'cards']);
const CACHE_TTL_MS = 6 * 3600000;       // answers are reused for six hours
const MISSING_TTL_MS = 3600000;         // "no such app" is remembered for an hour
const MAX_FAVORITES = 500;
const MAX_RECENT = 15;
const MAX_CACHE_SEARCH = 100;
const MAX_CACHE_DETAILS = 300;

const httpError = (status, message) => Object.assign(new Error(message), { status });

function create({ moduleData = null, network = null, deps = {} } = {}) {
    if (!moduleData) throw new Error('this module needs its data folder (manifest "sandbox": { "data": true }).');
    const now = deps.now || Date.now;
    const fetcher = deps.fetcher || createBrokerClient({ network, now });
    const provider = deps.provider || createProvider({ fetcher });
    const listFile = path.join(moduleData, 'my-appids.json');
    const cacheFile = path.join(moduleData, 'cache.json');

    let mine = null;   // { settings: { cc, lang }, favorites: [{ appid, name, tags, addedAt }], recent: [term] }
    let cache = null;  // { search: { key: { at, results } }, details: { key: { at, value|null } } }
    let damaged = false;

    function loadMine() {
        if (mine) return mine;
        const read = readJson(listFile, {});
        damaged = damaged || read.damaged;
        const v = read.value && typeof read.value === 'object' ? read.value : {};
        const s = v.settings && typeof v.settings === 'object' ? v.settings : {};
        const favorites = [];
        for (const f of Array.isArray(v.favorites) ? v.favorites.slice(0, MAX_FAVORITES) : []) {
            const appid = f && parseAppId(f.appid);
            if (!appid || favorites.some((x) => x.appid === appid)) continue;
            favorites.push({ appid, name: cleanLabel(f.name, 120), tags: (Array.isArray(f.tags) ? f.tags : []).filter((t) => TAGS.includes(t)).filter((t, i, a) => a.indexOf(t) === i), addedAt: Number(f.addedAt) || 0 });
        }
        mine = {
            settings: { cc: COUNTRIES.includes(s.cc) ? s.cc : 'us', lang: LANGUAGES.includes(s.lang) ? s.lang : 'english' },
            favorites,
            recent: (Array.isArray(v.recent) ? v.recent : []).filter((t) => typeof t === 'string').map((t) => cleanLabel(t, 60)).filter(Boolean).slice(0, MAX_RECENT)
        };
        return mine;
    }
    const saveMine = () => writeJson(listFile, { version: 1, settings: mine.settings, favorites: mine.favorites, recent: mine.recent });

    function loadCache() {
        if (cache) return cache;
        const read = readJson(cacheFile, {}, { maxBytes: 3 * 1024 * 1024 });
        const v = read.value && typeof read.value === 'object' ? read.value : {};
        cache = { search: v.search && typeof v.search === 'object' ? v.search : {}, details: v.details && typeof v.details === 'object' ? v.details : {} };
        return cache;
    }
    function trim(bucket, max) {
        const keys = Object.keys(bucket);
        if (keys.length <= max) return;
        keys.sort((a, b) => (bucket[a].at || 0) - (bucket[b].at || 0)).slice(0, keys.length - max).forEach((k) => { delete bucket[k]; });
    }
    function saveCache() {
        trim(cache.search, MAX_CACHE_SEARCH);
        trim(cache.details, MAX_CACHE_DETAILS);
        try { writeJson(cacheFile, { version: 1, search: cache.search, details: cache.details }); } catch (err) { /* the cache is an optimisation only */ }
    }

    // Fresh cache -> no request. Otherwise ask the store; if that fails, an older cached answer is returned with stale: true.
    async function cached(bucketName, key, ttl, fetchFn) {
        const bucket = loadCache()[bucketName];
        const hit = bucket[key];
        const age = hit && Number.isFinite(hit.at) ? now() - hit.at : Infinity;
        const ttlHere = hit && hit.value === null ? MISSING_TTL_MS : ttl;
        if (hit && age >= 0 && age < ttlHere) return { value: hit.value !== undefined ? hit.value : hit.results, at: hit.at, stale: false, cached: true };
        try {
            const value = await fetchFn();
            bucket[key] = bucketName === 'search' ? { at: now(), results: value } : { at: now(), value };
            saveCache();
            return { value, at: bucket[key].at, stale: false, cached: false };
        } catch (err) {
            if (hit) return { value: hit.value !== undefined ? hit.value : hit.results, at: hit.at, stale: true, cached: true, error: err.message, retryAt: err.retryAt || null };
            throw httpError(err.status && err.status >= 400 && err.status < 600 ? err.status : 502, err.message);
        }
    }

    const opts = () => ({ cc: loadMine().settings.cc, lang: loadMine().settings.lang });

    function remember(term) {
        const m = loadMine();
        m.recent = [term].concat(m.recent.filter((t) => t.toLowerCase() !== term.toLowerCase())).slice(0, MAX_RECENT);
        saveMine();
    }

    async function details(appid) {
        const o = opts();
        const r = await cached('details', o.cc + '|' + o.lang + '|' + appid, CACHE_TTL_MS, () => provider.details(appid, o));
        return { app: r.value, fetchedAt: r.at, stale: r.stale, cached: r.cached, error: r.error || null };
    }

    // ---- spec 23.6: collections, deal rules, imported wishlist and observation history (watch.json) ----
    const watchFile = path.join(moduleData, 'watch.json');
    let watch = null;
    const DEAL_MAX_AGE_MS = 2 * CACHE_TTL_MS;
    function loadWatch() {
        if (watch) return watch;
        const v = readJson(watchFile, {}).value;
        const o = v && typeof v === 'object' ? v : {};
        watch = { collections: [], wishlist: [], rules: [], obs: {} };
        for (const c of (Array.isArray(o.collections) ? o.collections : []).slice(0, tools.MAX_COLLECTIONS)) {
            try { if (typeof c.id === 'string' && /^c-[0-9a-f]{8}$/.test(c.id)) watch.collections.push(Object.assign({ id: c.id }, tools.cleanCollection({ name: c.name, appids: c.appids }))); } catch (e) { /* dropped */ }
        }
        watch.wishlist = (Array.isArray(o.wishlist) ? o.wishlist : []).filter((a) => Number.isInteger(a) && a > 0 && a <= 2147483647).slice(0, tools.MAX_WISHLIST);
        for (const r of (Array.isArray(o.rules) ? o.rules : []).slice(0, tools.MAX_WATCH)) {
            try { if (typeof r.cc === 'string' && COUNTRIES.includes(r.cc)) watch.rules.push(tools.cleanDealRule({ appid: r.appid, targetFinal: r.targetFinal, minDiscount: r.minDiscount }, { cc: r.cc })); } catch (e) { /* dropped */ }
        }
        const ob = o.obs && typeof o.obs === 'object' ? o.obs : {};
        for (const k of Object.keys(ob).slice(0, 600)) {
            const appid = parseAppId(k);
            if (!appid || !Array.isArray(ob[k])) continue;
            watch.obs[appid] = ob[k].slice(-tools.MAX_OBS).filter((x) => x && Number.isFinite(x.t) && COUNTRIES.includes(x.cc)).map((x) => ({ t: x.t, cc: x.cc, source: tools.SOURCE, currency: /^[A-Z]{3}$/.test(x.currency) ? x.currency : null, final: Number.isFinite(x.final) ? x.final : null, initial: Number.isFinite(x.initial) ? x.initial : null, discount: Number.isInteger(x.discount) ? x.discount : null, isFree: typeof x.isFree === 'boolean' ? x.isFree : null }));
        }
        return watch;
    }
    const saveWatch = () => writeJson(watchFile, { version: 1, collections: watch.collections, wishlist: watch.wishlist, rules: watch.rules, obs: watch.obs });
    const lastObs = (appid, cc) => { const h = (loadWatch().obs[appid] || []).filter((x) => x.cc === cc); return h.length ? h[h.length - 1] : null; };

    async function checkDeals(max = 10) {
        const w = loadWatch(); const cc = opts().cc;
        const results = [];
        for (const rule of w.rules.slice(0, max)) {
            if (rule.cc !== cc) { results.push({ appid: rule.appid, skipped: 'region differs: the rule is for ' + rule.cc.toUpperCase() + ', the module is set to ' + cc.toUpperCase() }); continue; }
            try {
                const d = await details(rule.appid);
                if (d.app === null) { results.push({ appid: rule.appid, found: false }); continue; }
                const r = tools.observe(w.obs[rule.appid] || [], { t: now(), cc, app: d.app, fetchedAt: d.fetchedAt });
                w.obs[rule.appid] = r.history;
                results.push({ appid: rule.appid, changed: r.changed, stale: d.stale, error: d.error });
            } catch (err) { results.push({ appid: rule.appid, error: String(err.message).slice(0, 120), status: err.status }); if (err.status === 429) break; }
        }
        saveWatch();
        return results;
    }

    function dealRows() {
        const w = loadWatch(); const cc = opts().cc;
        return w.rules.map((rule) => { const obs = lastObs(rule.appid, rule.cc); return Object.assign({}, rule, { last: obs, state: tools.dealState(rule, obs, { now: now(), maxAgeMs: DEAL_MAX_AGE_MS }), regionMatches: rule.cc === cc, name: (loadMine().favorites.find((f) => f.appid === rule.appid) || {}).name || null }); });
    }

    async function handle({ method, route, body }) {
        if (route === 'collection' || route === 'collection/delete' || route === 'wishlist/import' || route === 'wishlist/remove' || route === 'deal' || route === 'deal/delete' || route === 'deals' || route === 'deals/check' || route === 'history' || route === 'compare' || route === 'list') return handleWatch({ method, route, body });
        return handleBase({ method, route, body });
    }

    async function handleWatch({ method, route, body }) {
        const input = body && typeof body === 'object' ? body : {};
        const w = loadWatch(); const m = loadMine();
        if (method !== 'POST') throw httpError(405, 'Use POST.');
        if (route === 'collection') {
            const clean = tools.cleanCollection(input.collection);
            if (typeof input.id === 'string' && input.id) {
                const at = w.collections.findIndex((c) => c.id === input.id);
                if (at === -1) throw httpError(404, 'No such collection.');
                w.collections[at] = Object.assign({ id: input.id }, clean);
            } else {
                if (w.collections.length >= tools.MAX_COLLECTIONS) throw httpError(409, 'There are ' + tools.MAX_COLLECTIONS + ' collections; delete one first.');
                w.collections.push(Object.assign({ id: (deps.newId || (() => 'c-' + require('crypto').randomBytes(4).toString('hex')))() }, clean));
            }
            saveWatch(); return { collections: w.collections };
        }
        if (route === 'collection/delete') {
            const at = w.collections.findIndex((c) => c.id === input.id);
            if (at === -1) throw httpError(404, 'No such collection.');
            w.collections.splice(at, 1); saveWatch(); return { collections: w.collections };
        }
        if (route === 'wishlist/import') {     // a list YOU paste; nothing is read from a Steam account
            const p = tools.parseWishlist(input.text);
            const base = input.replace === true ? [] : w.wishlist;
            const merged = [...new Set(base.concat(p.ids))];
            if (merged.length > tools.MAX_WISHLIST) throw httpError(409, 'The wishlist can hold ' + tools.MAX_WISHLIST + ' games.');
            w.wishlist = merged; saveWatch();
            return { count: merged.length, imported: p.ids.length, rejected: p.rejected, rejectedCount: p.rejectedCount };
        }
        if (route === 'wishlist/remove') {
            const appid = parseAppId(input.appid); const at = w.wishlist.indexOf(appid);
            if (at === -1) throw httpError(404, 'This AppID is not on the wishlist.');
            w.wishlist.splice(at, 1); saveWatch(); return { count: w.wishlist.length };
        }
        if (route === 'deal') {
            const rule = tools.cleanDealRule(input.rule, { cc: opts().cc });
            const at = w.rules.findIndex((r) => r.appid === rule.appid && r.cc === rule.cc);
            if (at === -1) { if (w.rules.length >= tools.MAX_WATCH) throw httpError(409, 'You can watch at most ' + tools.MAX_WATCH + ' games for deals.'); w.rules.push(rule); } else w.rules[at] = rule;
            saveWatch(); return { rules: dealRows() };
        }
        if (route === 'deal/delete') {
            const appid = parseAppId(input.appid); const at = w.rules.findIndex((r) => r.appid === appid);
            if (at === -1) throw httpError(404, 'This game is not watched for deals.');
            w.rules.splice(at, 1); saveWatch(); return { rules: dealRows() };
        }
        if (route === 'deals') return { rules: dealRows(), source: tools.SOURCE, note: 'Deals are judged from the last reading only; a reading older than ' + (DEAL_MAX_AGE_MS / 3600000) + ' hours never reports a deal. Nothing is bought and no notification leaves this module.' };
        if (route === 'deals/check') {         // manual: one request per game at most (answers are cached for six hours)
            const results = await checkDeals(10);
            return { results, rules: dealRows() };
        }
        if (route === 'history') {
            const appid = parseAppId(input.appid);
            if (appid === null) throw httpError(400, 'AppID must be a positive whole number.');
            return { appid, observations: w.obs[appid] || [], source: tools.SOURCE, note: 'A reading is stored only when the price, discount or free flag changed. Each has its region and currency; do not compare across regions.' };
        }
        if (route === 'compare') {
            if (!Array.isArray(input.appids) || input.appids.some((a) => parseAppId(a) === null)) throw httpError(400, 'Give 2 to 5 AppIDs.');
            const entries = [];
            for (const appid of [...new Set(input.appids.map(Number))].slice(0, 5)) { const d = await details(appid); entries.push({ appid, app: d.app, fetchedAt: d.fetchedAt, stale: d.stale }); }
            return Object.assign(tools.compare(entries), { region: opts().cc, language: opts().lang });
        }
        if (route === 'list') {
            const f = tools.cleanListFilter(input.filter); const cc = opts().cc;
            const ids = new Set(m.favorites.map((x) => x.appid).concat(w.wishlist, w.rules.map((r) => r.appid)));
            const items = [...ids].map((appid) => { const fav = m.favorites.find((x) => x.appid === appid); return { appid, name: fav ? fav.name : '', tags: fav ? fav.tags : [], inWishlist: w.wishlist.includes(appid), collections: w.collections.filter((c) => c.appids.includes(appid)).map((c) => c.id), last: lastObs(appid, cc) }; });
            return { items: tools.applyListFilter(items, f).slice(0, 300), collections: w.collections, region: cc, note: 'Price data appears only for games checked under Deal Watch; nothing is fetched for this list.' };
        }
        throw httpError(404, 'Unknown route.');
    }

    async function handleBase({ method, route, body }) {
        const input = body && typeof body === 'object' ? body : {};
        const m = loadMine();

        if (route === 'state' && method === 'GET') {
            return { settings: m.settings, favorites: m.favorites, recent: m.recent, tags: TAGS, countries: COUNTRIES, languages: LANGUAGES, damaged, limits: { favorites: MAX_FAVORITES }, pausedUntil: fetcher.blockedUntil ? (fetcher.blockedUntil() || null) : null };
        }
        if (method !== 'POST') throw httpError(405, 'Use POST.');

        if (route === 'search') {
            const term = cleanLabel(input.term, 61);
            if (term.length < 2 || term.length > 60) throw httpError(400, 'Type 2 to 60 characters, or an AppID.');
            const asId = /^\d{1,10}$/.test(term) ? parseAppId(term) : null;
            if (asId !== null) {
                const d = await details(asId);
                remember(term);
                return { mode: 'appid', appid: asId, app: d.app, found: d.app !== null, fetchedAt: d.fetchedAt, stale: d.stale, cached: d.cached, error: d.error };
            }
            const o = opts();
            const r = await cached('search', o.cc + '|' + o.lang + '|' + term.toLowerCase(), CACHE_TTL_MS, async () => (await provider.search(term, o)).results);
            remember(term);
            return { mode: 'name', results: r.value, fetchedAt: r.at, stale: r.stale, cached: r.cached, error: r.error || null };
        }

        if (route === 'details') {
            const appid = parseAppId(input.appid);
            if (appid === null) throw httpError(400, 'AppID must be a positive whole number.');
            return Object.assign({ appid }, await details(appid));
        }

        if (route === 'settings') {
            if (!COUNTRIES.includes(input.cc) || !LANGUAGES.includes(input.lang)) throw httpError(400, 'Unknown country or language.');
            m.settings = { cc: input.cc, lang: input.lang };
            saveMine();
            return { settings: m.settings };
        }

        if (route === 'favorite') {
            const appid = parseAppId(input.appid);
            if (appid === null) throw httpError(400, 'AppID must be a positive whole number.');
            const tags = (Array.isArray(input.tags) ? input.tags : []).filter((t, i, a) => TAGS.includes(t) && a.indexOf(t) === i);
            if (Array.isArray(input.tags) && input.tags.some((t) => !TAGS.includes(t))) throw httpError(400, 'Unknown tag. Allowed: ' + TAGS.join(', ') + '.');
            const at = m.favorites.findIndex((f) => f.appid === appid);
            const name = cleanLabel(input.name, 120);
            if (at === -1) {
                if (m.favorites.length >= MAX_FAVORITES) throw httpError(409, 'The list is full (' + MAX_FAVORITES + ' games).');
                m.favorites.push({ appid, name, tags, addedAt: now() });
            } else {
                if (name) m.favorites[at].name = name;
                if (Array.isArray(input.tags)) m.favorites[at].tags = tags;
            }
            saveMine();
            return { favorites: m.favorites };
        }

        if (route === 'favorite/delete') {
            const appid = parseAppId(input.appid);
            const at = m.favorites.findIndex((f) => f.appid === appid);
            if (at === -1) throw httpError(404, 'This AppID is not in your list.');
            m.favorites.splice(at, 1);
            saveMine();
            return { favorites: m.favorites };
        }

        if (route === 'export') {
            const format = input.format === 'csv' ? 'csv' : 'json';
            if (format === 'csv') {
                const esc = (s) => '"' + String(s).replace(/"/g, '""') + '"';
                const lines = ['appid,name,tags'].concat(m.favorites.map((f) => f.appid + ',' + esc(f.name.replace(/^[=+\-@]/, "'$&")) + ',' + esc(f.tags.join(' '))));
                return { text: lines.join('\n') + '\n', format };
            }
            // Only AppIDs, no account data. "rotation" games become idle.selectedApps, "do-not-run" games idle.excludeApps.
            const sel = m.favorites.filter((f) => f.tags.includes('rotation') && !f.tags.includes('do-not-run')).map((f) => f.appid);
            const exc = m.favorites.filter((f) => f.tags.includes('do-not-run')).map((f) => f.appid);
            const idle = {};
            if (sel.length) { idle.mode = 'selected'; idle.selectedApps = sel; }
            if (exc.length) idle.excludeApps = exc;
            return { text: JSON.stringify(Object.keys(idle).length ? { idle } : {}, null, 2) + '\n', format, selected: sel.length, excluded: exc.length, note: 'Paste into config.json yourself. This module never writes it.' };
        }

        if (route === 'check') {                                        // what does the source answer right now? (one request)
            const o = opts();
            try {
                const out = await fetcher.get('store.search', { term: 'portal', cc: o.cc, l: o.lang });
                const parsed = require('./provider').parseSearch(out.body);
                return { ok: parsed.results.length > 0, items: parsed.results.length, dropped: parsed.dropped, message: parsed.results.length ? 'The source answered and the answer could be read.' : 'The source answered, but no result could be read.' };
            } catch (err) {
                return { ok: false, items: 0, dropped: 0, message: err.message, retryAt: err.retryAt || null };
            }
        }

        throw httpError(404, 'Unknown route.');
    }

    return { handle, stop() {} };
}

module.exports = { create, TAGS };
