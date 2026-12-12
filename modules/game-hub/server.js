/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Game Hub (spec 21.1): one catalog of games by AppID with your own tags, collections, notes and entries, and the public store and news data of
// each game, fetched only when you press Refresh. It has its own copy of everything: another module (Store Explorer, News Watch, ...) being
// switched on or off changes nothing here, and this one changes nothing there.
// Network: only through the Network Broker, only two catalog endpoints (store.details, news.app), one game per request, never automatic.
// No account, token, wishlist or inventory is read. It buys nothing and never runs or downloads anything from the Workshop.

const crypto = require('crypto');
const path = require('path');
const { readJson, writeJson } = require('../_shared/store');
const { createBrokerClient } = require('../_shared/broker');
const { parseAppId } = require('../_shared/text');
const { COUNTRIES, LANGUAGES, createStoreProvider: createStore, createNewsProvider: createNews } = require('./provider');
const H = require('./hub');

const httpError = (status, message) => Object.assign(new Error(message), { status });
const MAX_BODY = 700000;
const MAX_CACHE = 400;
const NEWS_KEEP = 8;

function create({ moduleData = null, network = null, events = null, deps = {} } = {}) {
    if (!moduleData) throw new Error('this module needs its data folder (manifest "sandbox": { "data": true }).');
    const now = deps.now || Date.now;
    const fetcher = deps.fetcher || (network ? createBrokerClient({ network, now }) : null);
    const store = deps.storeProvider || (fetcher ? createStore({ fetcher }) : null);
    const news = deps.newsProvider || (fetcher ? createNews({ fetcher }) : null);
    const file = path.join(moduleData, 'game-hub.json');
    const cacheFile = path.join(moduleData, 'cache.json');
    let state = null; let cache = null; let damaged = false;

    function load() {
        if (state) return state;
        const r = readJson(file, null); damaged = r.damaged;
        const v = r.value && typeof r.value === 'object' ? r.value : {};
        state = { settings: { cc: 'us', lang: 'english' }, games: Object.create(null), collections: [] };
        if (v.settings && COUNTRIES.includes(v.settings.cc) && LANGUAGES.includes(v.settings.lang)) state.settings = { cc: v.settings.cc, lang: v.settings.lang };
        for (const g of Array.isArray(v.games) ? v.games.slice(0, H.MAX_GAMES) : []) {
            try {
                const appid = parseAppId(g.appid); if (appid === null) throw new Error('id');
                const base = H.newGame(appid, '', Number.isFinite(g.addedAt) ? g.addedAt : now());
                const upd = { tags: Array.isArray(g.tags) ? g.tags : [], notes: typeof g.notes === 'string' ? g.notes : '', favorite: g.favorite === true, status: H.STATUSES.includes(g.status) ? g.status : null, dlc: Array.isArray(g.dlc) ? g.dlc : [] };
                let game = H.applyUpdate(base, upd, Number.isFinite(g.updatedAt) ? g.updatedAt : now());
                // stored provenance is kept as it was entered
                game.name = typeof g.name === 'string' ? g.name.slice(0, 120) : ''; game.nameSource = g.nameSource === 'manual' ? 'manual' : null; game.nameAt = Number.isFinite(g.nameAt) ? g.nameAt : null;
                if (g.ownership && ['owned', 'not-owned'].includes(g.ownership.state)) game.ownership = { state: g.ownership.state, source: 'manual', at: Number.isFinite(g.ownership.at) ? g.ownership.at : null };
                for (const k of ['deck', 'linux']) if (g[k]) { try { game[k] = Object.assign(H.applyUpdate(base, { [k]: { status: g[k].status, source: g[k].source, verifiedAt: g[k].verifiedAt || null } }, now())[k], { enteredAt: Number.isFinite(g[k].enteredAt) ? g[k].enteredAt : null }); } catch (e) { damaged = true; } }
                if (g.achievements) { try { game.achievements = Object.assign(H.applyUpdate(base, { achievements: { unlocked: g.achievements.unlocked, total: g.achievements.total, source: g.achievements.source } }, now()).achievements, { at: Number.isFinite(g.achievements.at) ? g.achievements.at : null }); } catch (e) { damaged = true; } }
                state.games[appid] = game;
            } catch (e) { damaged = true; }
        }
        for (const c of Array.isArray(v.collections) ? v.collections.slice(0, H.MAX_COLLECTIONS) : []) { try { if (/^c-[0-9a-f]{8}$/.test(c.id)) state.collections.push(H.cleanCollection({ name: c.name, appids: c.appids }, c.id)); } catch (e) { damaged = true; } }
        return state;
    }
    const save = () => writeJson(file, { version: 1, settings: state.settings, games: Object.values(state.games), collections: state.collections });
    function loadCache() {
        if (cache) return cache;
        const r = readJson(cacheFile, {}, { maxBytes: 3 * 1024 * 1024 }); const v = r.value && typeof r.value === 'object' ? r.value : {};
        cache = { store: Object.create(null), news: Object.create(null) };
        for (const [k, e] of Object.entries(v.store && typeof v.store === 'object' ? v.store : {}).slice(0, MAX_CACHE)) { const [cc, lang, id] = k.split('|'); if (COUNTRIES.includes(cc) && LANGUAGES.includes(lang) && parseAppId(id) !== null && e && Number.isFinite(e.at)) cache.store[k] = { at: e.at, value: e.value === null ? null : (e.value && typeof e.value === 'object' ? e.value : null) }; }
        for (const [k, e] of Object.entries(v.news && typeof v.news === 'object' ? v.news : {}).slice(0, MAX_CACHE)) if (parseAppId(k) !== null && e && Number.isFinite(e.at) && Array.isArray(e.items)) cache.news[k] = { at: e.at, items: e.items.slice(0, NEWS_KEEP) };
        return cache;
    }
    function saveCache() {
        for (const bucket of [cache.store, cache.news]) { const keys = Object.keys(bucket); if (keys.length > MAX_CACHE) keys.sort((a, b) => bucket[a].at - bucket[b].at).slice(0, keys.length - MAX_CACHE).forEach((k) => { delete bucket[k]; }); }
        try { writeJson(cacheFile, { version: 1, store: cache.store, news: cache.news }); } catch (e) { /* the cache is an optimisation */ }
    }

    const wrap = (fn) => { try { return fn(); } catch (err) { if (err instanceof H.HubError) throw httpError(400, err.message); throw err; } };
    const getGame = (appid) => { const id = parseAppId(appid); if (id === null) throw httpError(400, 'AppID must be a positive whole number.'); const g = state.games[id]; if (!g) throw httpError(404, 'This game is not in the catalog.'); return g; };
    const nameOf = (g) => g.name || (() => { const c = loadCache(); const e = c.store[state.settings.cc + '|' + state.settings.lang + '|' + g.appid]; return e && e.value ? e.value.name : ''; })();
    const cardOf = (g) => { const c = loadCache(); return H.card(g, { store: c.store, news: c.news[g.appid] || null, cc: state.settings.cc, lang: state.settings.lang, now: now() }); };
    const summary = (g) => ({ appid: g.appid, name: nameOf(g) || null, favorite: g.favorite, status: g.status || null, tags: g.tags, ownership: g.ownership ? g.ownership.state : null, deck: g.deck ? g.deck.status : null, updatedAt: g.updatedAt });

    function needNetwork() { if (!store || !news) throw httpError(503, 'This module was not granted the network capability.'); }
    async function failFromBroker(err) { throw httpError(err && err.status >= 400 && err.status < 600 ? err.status : 502, String(err && err.message ? err.message : 'request failed').slice(0, 300)); }

    // Tells Core's event bus (Notification Center listens there). Needs the "events" grant; without it, or when the bus refuses, nothing happens.
    function announce(type, data) { const ev = deps.events || events; if (!ev) return; try { Promise.resolve(ev.publish(type, data)).catch(() => {}); } catch (e) { /* not granted or refused: the module works without it */ } }

    async function handle({ method, route, body }) {
        const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
        if (JSON.stringify(input).length > MAX_BODY) throw httpError(413, 'Too much data.');
        const s = load(); loadCache();

        if (route === 'state' && method === 'GET') {
            return {
                damaged, settings: s.settings, countries: COUNTRIES, languages: LANGUAGES, games: Object.keys(s.games).length, collections: s.collections.map((c) => ({ id: c.id, name: c.name, count: c.appids.length })),
                networkGranted: Boolean(store), pausedUntil: fetcher && fetcher.blockedUntil ? (fetcher.blockedUntil() || null) : null,
                limits: { games: H.MAX_GAMES, collections: H.MAX_COLLECTIONS, perCollection: H.MAX_PER_COLLECTION },
                values: { ownership: H.OWNERSHIP, deck: H.DECK, linux: H.LINUX },
                notes: ['Store and news data are fetched only when you press Refresh, one game at a time, and kept per country and language.', 'Empty means "not entered" or "not fetched", never "no" or zero. Ownership, Deck/Linux status, achievements and DLC are what YOU enter; nothing is read from your account.', 'Other modules are separate: switching Store Explorer or News Watch on or off changes nothing here.']
            };
        }
        if (method !== 'POST') throw httpError(405, 'Use POST.');

        if (route === 'list') { const f = wrap(() => H.cleanFilter(input.filter)); const r = wrap(() => H.filterGames(Object.values(s.games), s.collections, f, nameOf)); return { total: r.total, games: r.games.map(summary) }; }
        if (route === 'game') return cardOf(getGame(input.appid));
        if (route === 'add') {
            const id = parseAppId(input.appid); if (id === null) throw httpError(400, 'AppID must be a positive whole number.');
            if (s.games[id]) throw httpError(409, 'This game is already in the catalog.');
            if (Object.keys(s.games).length >= H.MAX_GAMES) throw httpError(400, 'At most ' + H.MAX_GAMES + ' games.');
            const name = typeof input.name === 'string' ? input.name : '';
            s.games[id] = wrap(() => H.applyUpdate(H.newGame(id, '', now()), name ? { name } : {}, now()));
            save(); return { ok: true, game: cardOf(s.games[id]) };
        }
        if (route === 'update') { const g = getGame(input.appid); s.games[g.appid] = wrap(() => H.applyUpdate(g, input.fields, now())); save(); return { ok: true, game: cardOf(s.games[g.appid]) }; }
        if (route === 'delete') { const g = getGame(input.appid); delete s.games[g.appid]; s.collections.forEach((c) => { c.appids = c.appids.filter((a) => a !== g.appid); }); save(); return { ok: true }; }
        if (route === 'settings') {
            if (!COUNTRIES.includes(input.cc) || !LANGUAGES.includes(input.lang)) throw httpError(400, 'Country must be one of ' + COUNTRIES.join(', ') + ' and language one of ' + LANGUAGES.join(', ') + '.');
            s.settings = { cc: input.cc, lang: input.lang }; save(); return { ok: true, settings: s.settings };
        }
        if (route === 'refresh') {
            const g = getGame(input.appid); needNetwork();
            const what = input.what === undefined ? 'store' : input.what;
            if (!['store', 'news'].includes(what)) throw httpError(400, 'what must be "store" or "news".');
            const c = loadCache();
            try {
                if (what === 'store') {
                    const value = await store.details(g.appid, s.settings);
                    c.store[s.settings.cc + '|' + s.settings.lang + '|' + g.appid] = { at: now(), value };
                    announce('steam.game.metadata.updated', { appid: g.appid });
                } else {
                    const r = await news.fetch(g.appid, 10);
                    c.news[g.appid] = { at: now(), items: r.items.slice(0, NEWS_KEEP).map((i) => ({ gid: i.gid, title: i.title, at: i.at, feed: i.feed, link: i.link, external: i.external })) };
                }
                saveCache();
            } catch (err) { return failFromBroker(err); }
            return { ok: true, game: cardOf(g) };
        }
        if (route === 'collection') {
            const existing = input.id !== undefined ? s.collections.findIndex((c) => c.id === input.id) : -1;
            if (input.id !== undefined && existing < 0) throw httpError(404, 'No such collection.');
            if (existing < 0 && s.collections.length >= H.MAX_COLLECTIONS) throw httpError(400, 'At most ' + H.MAX_COLLECTIONS + ' collections.');
            const clean = wrap(() => H.cleanCollection(input.collection, existing >= 0 ? s.collections[existing].id : 'c-' + crypto.randomBytes(4).toString('hex')));
            const missing = clean.appids.filter((a) => !s.games[a]);
            if (missing.length) throw httpError(400, 'These AppIDs are not in the catalog yet: ' + missing.slice(0, 5).join(', ') + (missing.length > 5 ? '...' : '') + '. Add the games first.');
            if (existing >= 0) s.collections[existing] = clean; else s.collections.push(clean);
            save(); return { ok: true, collection: clean };
        }
        if (route === 'collection/delete') { const n = s.collections.length; s.collections = s.collections.filter((c) => c.id !== input.id); if (s.collections.length === n) throw httpError(404, 'No such collection.'); save(); return { ok: true }; }
        if (route === 'export') {
            let games = Object.values(s.games); let cols = s.collections;
            if (input.collection !== undefined) { const col = s.collections.find((c) => c.id === input.collection); if (!col) throw httpError(404, 'No such collection.'); games = games.filter((g) => col.appids.includes(g.appid)); cols = [col]; }
            games.sort((a, b) => a.appid - b.appid);
            if (input.format === 'csv') return { format: 'csv', text: H.exportCsv(games, cols), count: games.length };
            return { format: 'json', text: H.exportDoc(games, cols, { exportedAt: new Date(now()).toISOString() }), count: games.length };
        }
        if (route === 'import') {
            const doc = wrap(() => (input.format === 'csv' ? H.parseImportCsv(input.text, now()) : H.parseImport(input.text, now())));
            const total = new Set(Object.keys(s.games).map(Number).concat(doc.games.map((g) => g.appid))).size;
            if (total > H.MAX_GAMES) throw httpError(400, 'At most ' + H.MAX_GAMES + ' games.');
            const nextGames = Object.assign(Object.create(null), s.games);
            wrap(() => { for (const g of doc.games) nextGames[g.appid] = H.applyUpdate(nextGames[g.appid] || H.newGame(g.appid, '', now()), g.update, now()); });
            const nextCols = s.collections.slice();
            for (const c of doc.collections) {
                const known = c.appids.filter((a) => nextGames[a]);
                const i = nextCols.findIndex((x) => x.name === c.name);
                if (i >= 0) nextCols[i] = Object.assign({}, nextCols[i], { appids: [...new Set(nextCols[i].appids.concat(known))] });
                else if (nextCols.length < H.MAX_COLLECTIONS) nextCols.push({ id: 'c-' + crypto.randomBytes(4).toString('hex'), name: c.name, appids: known });
            }
            s.games = nextGames; s.collections = nextCols; save();
            return { ok: true, games: doc.games.length, note: 'Games in the file were set from it; games not in the file were left as they were.' };
        }
        throw httpError(404, 'Unknown route.');
    }

    function stop() { /* no timers */ }
    return { handle, stop };
}

module.exports = { create };
