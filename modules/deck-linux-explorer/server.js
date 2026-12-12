/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Steam Deck & Linux Explorer (spec 22.3). The only request is "store.details" through the Network Broker, when you press Refresh on one game.

const path = require('path');
const { readJson, writeJson } = require('../_shared/store');
const { createBrokerClient } = require('../_shared/broker');
const { csvCell, parseCsv } = require('../_shared/csv');
const { cleanLabel, plainText } = require('../_shared/text');
const C = require('./compat');

const httpError = (status, message) => Object.assign(new Error(message), { status });
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

function create({ moduleData = null, network = null, deps = {} } = {}) {
    if (!moduleData) throw new Error('this module needs its data folder (manifest "sandbox": { "data": true }).');
    const now = deps.now || Date.now;
    const fetcher = deps.fetcher || (network ? createBrokerClient({ network, now }) : null);
    const file = path.join(moduleData, 'compat.json');
    let games = Object.create(null); let damaged = false;
    { const r = readJson(file, null, { maxBytes: 3 * 1024 * 1024 }); damaged = r.damaged;
      for (const g of isObj(r.value) && Array.isArray(r.value.games) ? r.value.games.slice(0, C.MAX_GAMES) : []) {
        try {
            const appid = C.parseAppId(g.appid); if (appid === null) throw new Error('id');
            const store = isObj(g.store) && Number.isFinite(g.store.at) ? { name: g.store.name ? plainText(String(g.store.name), 120) : null, linux: typeof g.store.linux === 'boolean' ? g.store.linux : null, mac: typeof g.store.mac === 'boolean' ? g.store.mac : null, windows: typeof g.store.windows === 'boolean' ? g.store.windows : null, at: g.store.at } : null;
            games[appid] = { appid, name: plainText(cleanLabel(g.name || '', 120), 120), deck: C.cleanEntry(g.deck === undefined ? null : g.deck, C.DECK, 'deck'), linux: C.cleanEntry(g.linux === undefined ? null : g.linux, C.LINUX, 'linux'), store };
        } catch (e) { damaged = true; }
      } }
    const save = () => writeJson(file, { version: 1, games: Object.values(games) });
    const wrap = (fn) => { try { return fn(); } catch (err) { if (err instanceof C.CompatError) throw httpError(400, err.message); throw err; } };
    const get = (appid) => { const id = C.parseAppId(appid); if (id === null) throw httpError(400, 'AppID must be a positive whole number.'); const g = games[id]; if (!g) throw httpError(404, 'This game is not on the list.'); return g; };
    const info = ['"Store lists Linux" is only what the public store page prints. It does not say how well the game runs. Your Deck and Linux entries are what you typed or imported, each with its source and date.', 'Nothing here is a guarantee. Entries older than ' + C.STALE_DAYS + ' days are marked as stale.', 'Not entered means not known.'];

    async function handle({ method, route, body }) {
        const input = isObj(body) ? body : {};
        if (route === 'state' && method === 'GET') return { networkGranted: Boolean(fetcher), pausedUntil: fetcher && fetcher.blockedUntil ? fetcher.blockedUntil() || null : null, damaged, deck: C.DECK, linux: C.LINUX, classes: C.CLASSES, limits: { games: C.MAX_GAMES }, games: Object.values(games).sort((a, b) => a.appid - b.appid).map((g) => C.view(g, now())), notes: info };
        if (method !== 'POST') throw httpError(405, 'Use POST.');
        if (route === 'add') return wrap(() => {
            const id = C.parseAppId(input.appid); if (id === null) throw httpError(400, 'AppID must be a positive whole number.');
            if (games[id]) throw httpError(409, 'This game is already on the list.'); if (Object.keys(games).length >= C.MAX_GAMES) throw httpError(400, 'At most ' + C.MAX_GAMES + ' games.');
            games[id] = { appid: id, name: plainText(cleanLabel(input.name || '', 120), 120), deck: null, linux: null, store: null }; save(); return { game: C.view(games[id], now()) };
        });
        if (route === 'remove') { const g = get(input.appid); delete games[g.appid]; save(); return { ok: true }; }
        if (route === 'entry') return wrap(() => {
            const g = get(input.appid); const next = { deck: g.deck, linux: g.linux };
            for (const [k, allowed] of [['deck', C.DECK], ['linux', C.LINUX]]) if (Object.prototype.hasOwnProperty.call(input, k)) next[k] = C.cleanEntry(input[k], allowed, k);
            g.deck = next.deck; g.linux = next.linux; save(); return { game: C.view(g, now()) };
        });
        if (route === 'refresh') {
            if (!fetcher) throw httpError(503, 'This module was not granted the network capability.');
            const g = get(input.appid);
            let out; try { out = await fetcher.get('store.details', { appids: g.appid, cc: 'us', l: 'english' }); } catch (err) { throw httpError(err && err.status >= 400 && err.status < 600 ? err.status : 502, String(err && err.message ? err.message : 'request failed').slice(0, 300)); }
            let p; try { p = C.parsePlatforms(out.body, g.appid); } catch (err) { throw httpError(502, err.message); }
            g.store = p ? { name: p.name, linux: p.linux, mac: p.mac, windows: p.windows, at: now() } : { name: null, linux: null, mac: null, windows: null, at: now() };
            save(); return { game: C.view(g, now()), found: Boolean(p) };
        }
        if (route === 'filter') {
            const f = isObj(input.filter) ? input.filter : {}; let list = Object.values(games).map((g) => C.view(g, now()));
            if (f.deck !== undefined) list = list.filter((g) => (f.deck === 'not-entered' ? !g.deck : g.deck && g.deck.status === f.deck));
            if (f.linux !== undefined) list = list.filter((g) => (f.linux === 'not-entered' ? !g.linux : g.linux && g.linux.status === f.linux));
            if (f.storeLinux !== undefined) list = list.filter((g) => (g.store ? g.store.linux === f.storeLinux : false));
            if (f.needsReview === true) list = list.filter((g) => g.review.length);
            return { total: list.length, games: list.sort((a, b) => a.appid - b.appid).slice(0, 400) };
        }
        if (route === 'export') {
            const rows = ['appid,name,deck,deck_source_class,deck_source,deck_date,linux,linux_source_class,linux_source,linux_date,store_lists_linux,store_checked'];
            for (const g of Object.values(games).sort((a, b) => a.appid - b.appid)) { const v = C.view(g, now()); rows.push([v.appid, v.name || '', v.deck ? v.deck.status : '', v.deck ? v.deck.sourceClass : '', v.deck ? v.deck.source : '', v.deck ? v.deck.date : '', v.linux ? v.linux.status : '', v.linux ? v.linux.sourceClass : '', v.linux ? v.linux.source : '', v.linux ? v.linux.date : '', v.store && v.store.linux !== null ? v.store.linux : '', v.store ? new Date(v.store.at).toISOString().slice(0, 10) : ''].map(csvCell).join(',')); }
            return { format: 'csv', text: rows.join('\n') + '\n' };
        }
        if (route === 'import') return wrap(() => {
            let rows; try { rows = parseCsv(input.text, { maxBytes: 400000, maxRows: C.MAX_GAMES + 1 }); } catch (e) { throw httpError(400, e.message); }
            if (rows.length < 2) throw httpError(400, 'A header row and at least one row are expected.');
            const head = rows[0].map((x) => x.trim().toLowerCase()); const need = ['appid']; for (const n of need) if (!head.includes(n)) throw httpError(400, 'The header needs an "' + n + '" column.');
            const col = (r, k) => { const i = head.indexOf(k); return i < 0 || r[i] === undefined ? '' : r[i].trim(); };
            const next = Object.assign(Object.create(null), games); const seen = new Set();
            rows.slice(1).forEach((r, i) => {
                const id = C.parseAppId(col(r, 'appid')); if (id === null) throw httpError(400, 'row ' + (i + 2) + ': "appid" is not valid.'); if (seen.has(id)) throw httpError(400, 'row ' + (i + 2) + ': this AppID appears twice.'); seen.add(id);
                const g = next[id] ? Object.assign({}, next[id]) : { appid: id, name: '', deck: null, linux: null, store: null };
                if (col(r, 'name')) g.name = plainText(cleanLabel(col(r, 'name'), 120), 120);
                for (const [k, allowed] of [['deck', C.DECK], ['linux', C.LINUX]]) if (col(r, k)) { try { g[k] = C.cleanEntry({ status: col(r, k), sourceClass: col(r, k + '_source_class'), source: col(r, k + '_source'), date: col(r, k + '_date') }, allowed, k); } catch (e) { throw httpError(400, 'row ' + (i + 2) + ': ' + e.message); } }
                next[id] = g;
            });
            if (Object.keys(next).length > C.MAX_GAMES) throw httpError(400, 'At most ' + C.MAX_GAMES + ' games.');
            games = next; save(); return { ok: true, games: seen.size };
        });
        throw httpError(404, 'Unknown route.');
    }
    function stop() { /* no timers */ }
    return { handle, stop };
}

module.exports = { create };
