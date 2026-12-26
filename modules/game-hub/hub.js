/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Game Hub (spec 21.1), pure functions: cleaners, filters, freshness, export and import. No files, no network, no clock of its own.
//
// Rules that hold everywhere in this module:
//  - A game is its AppID. A name is a label with a source (store | manual) and a time.
//  - Nothing is "not owned" or "zero" because it is unknown: ownership, Deck/Linux status and achievements are empty (null) until YOU enter them.
//  - Store data is kept per country and language, so prices and currencies of two regions are never mixed.
//  - Every piece of information shows where it came from and how old it is.

const { plainText, parseAppId } = require('../_shared/text');

// Names and sources typed or imported are plain text: markup is dropped, control and direction characters become spaces.
const cleanLabel = (v, max) => plainText(v, max);

const MAX_GAMES = 2000;
const MAX_TAGS = 12;
const MAX_NOTE = 300;
const MAX_COLLECTIONS = 50;
const MAX_PER_COLLECTION = 2000;
const MAX_DLC = 100;
const MAX_IMPORT_BYTES = 600000;
const FRESH_MS = 24 * 3600000;
const NEWS_FRESH_MS = 6 * 3600000;
const TAG_RE = /^[\p{L}\p{N}][\p{L}\p{N} _.-]{0,23}$/u;
const OWNERSHIP = Object.freeze(['owned', 'not-owned']);
const STATUSES = Object.freeze(['to-play', 'to-finish', 'to-watch']);
const DECK = Object.freeze(['verified', 'playable', 'unsupported', 'unknown']);
const LINUX = Object.freeze(['native', 'proton', 'unsupported', 'unknown']);
const FORMAT = 'vsa-core-game-hub';

class HubError extends Error {}
const fail = (m) => { throw new HubError(m); };
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const reserved = (n) => n in Object.prototype;
const checkKeys = (o, allowed, where) => { for (const k of Object.keys(o)) if (!allowed.includes(k)) fail(where + ': unknown field "' + String(k).slice(0, 30) + '".'); };
const validDate = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d;

function cleanTag(v) { const t = String(v === undefined || v === null ? '' : v).trim(); if (!TAG_RE.test(t) || reserved(t)) fail('a tag is 1 to 24 letters, digits, spaces, "_", "." or "-".'); return t; }

function newGame(appid, name, now) {
    return { appid, name: name || '', nameSource: name ? 'manual' : null, nameAt: name ? now : null, favorite: false, status: null, tags: [], notes: '', ownership: null, deck: null, linux: null, achievements: null, dlc: [], addedAt: now, updatedAt: now };
}

function statusEntry(input, allowed, what, now) {
    if (input === null) return null;
    if (!isObj(input)) fail(what + ': an object or null is expected.');
    checkKeys(input, ['status', 'source', 'verifiedAt'], what);
    if (!allowed.includes(input.status)) fail(what + ': "status" must be one of ' + allowed.join(', ') + '.');
    const source = cleanLabel(input.source, 60);
    if (!source) fail(what + ': say where this came from ("source").');
    if (input.verifiedAt !== undefined && input.verifiedAt !== null && !validDate(input.verifiedAt)) fail(what + ': "verifiedAt" must be a real date like 2026-12-05.');
    return { status: input.status, source, verifiedAt: input.verifiedAt || null, enteredAt: now };
}

// Fields the owner may change on a game card. Anything else is refused.
function applyUpdate(game, input, now) {
    if (!isObj(input)) fail('update: an object is expected.');
    checkKeys(input, ['appid', 'name', 'favorite', 'status', 'tags', 'notes', 'ownership', 'deck', 'linux', 'achievements', 'dlc'], 'update');
    const g = Object.assign({}, game, { tags: game.tags.slice(), dlc: game.dlc.map((d) => Object.assign({}, d)) });
    if (own(input, 'name')) { const n = cleanLabel(input.name, 120); g.name = n; g.nameSource = n ? 'manual' : null; g.nameAt = n ? now : null; }
    if (own(input, 'favorite')) { if (typeof input.favorite !== 'boolean') fail('favorite must be true or false.'); g.favorite = input.favorite; }
    if (own(input, 'status')) { if (input.status !== null && !STATUSES.includes(input.status)) fail('status must be ' + STATUSES.join(', ') + ' or null (none).'); g.status = input.status; }
    if (own(input, 'tags')) { if (!Array.isArray(input.tags) || input.tags.length > MAX_TAGS) fail('tags: a list of at most ' + MAX_TAGS + '.'); g.tags = [...new Set(input.tags.map(cleanTag))]; }
    if (own(input, 'notes')) { g.notes = plainText(input.notes === null ? '' : input.notes, MAX_NOTE); }
    if (own(input, 'ownership')) {
        if (input.ownership === null) g.ownership = null;
        else if (OWNERSHIP.includes(input.ownership)) g.ownership = { state: input.ownership, source: 'manual', at: now };
        else fail('ownership must be "owned", "not-owned" or null (unknown).');
    }
    if (own(input, 'deck')) g.deck = statusEntry(input.deck, DECK, 'deck', now);
    if (own(input, 'linux')) g.linux = statusEntry(input.linux, LINUX, 'linux', now);
    if (own(input, 'achievements')) {
        const a = input.achievements;
        if (a === null) g.achievements = null;
        else {
            if (!isObj(a)) fail('achievements: an object or null is expected.');
            checkKeys(a, ['unlocked', 'total', 'source'], 'achievements');
            if (!Number.isInteger(a.unlocked) || !Number.isInteger(a.total) || a.unlocked < 0 || a.total < 1 || a.total > 100000 || a.unlocked > a.total) fail('achievements: "unlocked" and "total" must be whole numbers, 0 <= unlocked <= total, total >= 1.');
            g.achievements = { unlocked: a.unlocked, total: a.total, source: cleanLabel(a.source, 60) || 'manual', at: now };
        }
    }
    if (own(input, 'dlc')) {
        if (!Array.isArray(input.dlc) || input.dlc.length > MAX_DLC) fail('dlc: a list of at most ' + MAX_DLC + '.');
        g.dlc = input.dlc.map((d) => {
            if (!isObj(d)) fail('dlc: each entry is an object.');
            checkKeys(d, ['appid', 'name', 'owned'], 'dlc');
            const id = parseAppId(d.appid); if (id === null) fail('dlc: "appid" must be a positive whole number.');
            if (d.owned !== null && d.owned !== undefined && typeof d.owned !== 'boolean') fail('dlc: "owned" must be true, false or null (unknown).');
            return { appid: id, name: cleanLabel(d.name, 80), owned: d.owned === undefined ? null : d.owned };
        });
    }
    g.updatedAt = now;
    return g;
}

// ---- store data: per country and language -------------------------------------------------------------------------------------------

function freshness(at, now, ttl = FRESH_MS) { if (!Number.isFinite(at)) return 'never'; return now - at < ttl ? 'fresh' : 'stale'; }

// The card shown for one game: every block says where it came from and how old it is. A block without data says "none yet", not zero.
function card(game, { store, news, cc, lang, now }) {
    const entries = store ? Object.entries(store).filter(([k]) => k.endsWith('|' + game.appid)).map(([k, v]) => ({ key: k, cc: k.split('|')[0], lang: k.split('|')[1], at: v.at, value: v.value })) : [];
    const here = entries.find((e) => e.cc === cc && e.lang === lang) || null;
    const prices = entries.filter((e) => e.value && e.value.price).map((e) => ({ cc: e.cc, currency: e.value.price.currency, final: e.value.price.final, initial: e.value.price.initial, discountPercent: e.value.price.discountPercent, formatted: e.value.price.formatted, at: e.at, freshness: freshness(e.at, now), source: 'store.steampowered.com' })).sort((a, b) => (a.cc < b.cc ? -1 : 1));
    const n = news || null;
    return {
        appid: game.appid, name: game.name || (here && here.value ? here.value.name : '') || null,
        nameSource: game.name ? game.nameSource : (here && here.value ? 'store' : null),
        store: here ? { found: here.value !== null, at: here.at, freshness: freshness(here.at, now), cc: here.cc, lang: here.lang, source: 'store.steampowered.com', app: here.value } : { found: null, at: null, freshness: 'never', cc, lang, source: 'store.steampowered.com', app: null },
        prices,
        news: n ? { at: n.at, freshness: freshness(n.at, now, NEWS_FRESH_MS), source: 'api.steampowered.com', items: n.items } : { at: null, freshness: 'never', source: 'api.steampowered.com', items: [] },
        mine: { favorite: game.favorite, status: game.status || null, tags: game.tags, notes: game.notes, ownership: game.ownership ? game.ownership : { state: null, source: null, at: null }, deck: game.deck, linux: game.linux, achievements: game.achievements, dlc: game.dlc },
        notes: ['Empty means "not entered" or "not fetched", never "no" or zero.', 'Prices are shown per country; two countries are never added or compared as one number.']
    };
}

// ---- search / filter ------------------------------------------------------------------------------------------------------------------

function cleanFilter(q) {
    if (q === undefined || q === null) return {};
    if (!isObj(q)) fail('filter: an object is expected.');
    checkKeys(q, ['text', 'tag', 'collection', 'favorite', 'status', 'ownership', 'deck', 'sort', 'limit'], 'filter');
    const out = {};
    if (q.text !== undefined && q.text !== '') out.text = cleanLabel(q.text, 60).toLowerCase();
    if (q.tag !== undefined && q.tag !== '') out.tag = cleanTag(q.tag);
    if (q.collection !== undefined && q.collection !== '') { if (typeof q.collection !== 'string' || !/^c-[0-9a-f]{8}$/.test(q.collection)) fail('filter: "collection" is not a collection id.'); out.collection = q.collection; }
    if (q.favorite !== undefined) { if (typeof q.favorite !== 'boolean') fail('filter: favorite must be true or false.'); out.favorite = q.favorite; }
    if (q.status !== undefined && q.status !== '') { if (![...STATUSES, 'none'].includes(q.status)) fail('filter: status must be ' + STATUSES.join(', ') + ' or none.'); out.status = q.status; }
    if (q.ownership !== undefined) { if (![...OWNERSHIP, 'unknown'].includes(q.ownership)) fail('filter: ownership must be owned, not-owned or unknown.'); out.ownership = q.ownership; }
    if (q.deck !== undefined) { if (![...DECK, 'not-entered'].includes(q.deck)) fail('filter: deck must be ' + DECK.join(', ') + ' or not-entered.'); out.deck = q.deck; }
    out.sort = q.sort === undefined ? 'name' : q.sort; if (!['name', 'appid', 'updated'].includes(out.sort)) fail('filter: sort must be name, appid or updated.');
    out.limit = q.limit === undefined ? 200 : q.limit; if (!Number.isInteger(out.limit) || out.limit < 1 || out.limit > 500) fail('filter: limit must be 1 to 500.');
    return out;
}

function filterGames(games, collections, filter, nameOf) {
    const col = filter.collection ? collections.find((c) => c.id === filter.collection) : null;
    if (filter.collection && !col) fail('filter: no such collection.');
    const inCol = col ? new Set(col.appids) : null;
    let list = games.filter((g) => {
        const name = (nameOf(g) || '').toLowerCase();
        if (filter.text && !(name.includes(filter.text) || String(g.appid) === filter.text || g.notes.toLowerCase().includes(filter.text) || g.tags.some((t) => t.toLowerCase().includes(filter.text)))) return false;
        if (filter.tag && !g.tags.includes(filter.tag)) return false;
        if (inCol && !inCol.has(g.appid)) return false;
        if (filter.favorite !== undefined && g.favorite !== filter.favorite) return false;
        if (filter.status !== undefined && (filter.status === 'none' ? Boolean(g.status) : g.status !== filter.status)) return false;
        if (filter.ownership !== undefined && (g.ownership ? g.ownership.state : 'unknown') !== filter.ownership) return false;
        if (filter.deck !== undefined && (g.deck ? g.deck.status : 'not-entered') !== filter.deck) return false;
        return true;
    });
    const by = { name: (a, b) => (nameOf(a) || '￿').localeCompare(nameOf(b) || '￿') || a.appid - b.appid, appid: (a, b) => a.appid - b.appid, updated: (a, b) => b.updatedAt - a.updatedAt || a.appid - b.appid }[filter.sort];
    list = list.sort(by);
    return { total: list.length, games: list.slice(0, filter.limit) };
}

// ---- collections ----------------------------------------------------------------------------------------------------------------------

function cleanCollection(input, id) {
    if (!isObj(input)) fail('collection: an object is expected.');
    checkKeys(input, ['name', 'appids'], 'collection');
    const name = cleanLabel(input.name, 40); if (!name || reserved(name)) fail('collection: a name of 1 to 40 characters is needed.');
    if (!Array.isArray(input.appids) || input.appids.length > MAX_PER_COLLECTION) fail('collection: "appids" is a list of at most ' + MAX_PER_COLLECTION + '.');
    const appids = input.appids.map((a) => { const id2 = parseAppId(a); if (id2 === null) fail('collection: every AppID must be a positive whole number.'); return id2; });
    return { id, name, appids: [...new Set(appids)] };
}

// ---- export / import ---------------------------------------------------------------------------------------------------------------------

const csvCell = (v) => { let s = v === null || v === undefined ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };

function exportDoc(games, collections, meta) {
    return JSON.stringify(Object.assign({ format: FORMAT, version: 1, note: 'AppIDs, your own tags, notes and entries only. No account, login, token or Steam data. null means not entered.' }, meta, {
        games: games.map((g) => ({ appid: g.appid, name: g.name, favorite: g.favorite, status: g.status || null, tags: g.tags, notes: g.notes, ownership: g.ownership ? g.ownership.state : null, deck: g.deck, linux: g.linux, achievements: g.achievements, dlc: g.dlc })),
        collections: collections.map((c) => ({ name: c.name, appids: c.appids }))
    }), null, 2) + '\n';
}
function exportCsv(games, collections) {
    const lines = ['appid,name,favorite,status,tags,collections,ownership,deck,deck_source,deck_verified,linux,achievements_unlocked,achievements_total,notes'];
    for (const g of games) lines.push([g.appid, g.name, g.favorite, g.status || '', g.tags.join(';'), collections.filter((c) => c.appids.includes(g.appid)).map((c) => c.name).join(';'), g.ownership ? g.ownership.state : '', g.deck ? g.deck.status : '', g.deck ? g.deck.source : '', g.deck ? g.deck.verifiedAt : '', g.linux ? g.linux.status : '', g.achievements ? g.achievements.unlocked : '', g.achievements ? g.achievements.total : '', g.notes].map(csvCell).join(','));
    return lines.join('\n') + '\n';
}

// -> { games: [{ appid, update }], collections: [{ name, appids }] }; throws before anything is changed.
function parseImport(text, now) {
    if (typeof text !== 'string') fail('import: text is expected.');
    if (Buffer.byteLength(text, 'utf8') > MAX_IMPORT_BYTES) fail('import: at most ' + MAX_IMPORT_BYTES + ' bytes.');
    let v; try { v = JSON.parse(text); } catch (e) { fail('import: the text is not valid JSON.'); }
    if (!isObj(v) || v.format !== FORMAT) fail('import: this is not a "' + FORMAT + '" document.');
    if (!Array.isArray(v.games) || v.games.length > MAX_GAMES) fail('import: "games" must be a list of at most ' + MAX_GAMES + '.');
    const games = v.games.map((g, i) => {
        if (!isObj(g)) fail('import: game ' + (i + 1) + ' is not an object.');
        const appid = parseAppId(g.appid); if (appid === null) fail('import: game ' + (i + 1) + ': "appid" is not valid.');
        const upd = {};
        for (const k of ['name', 'favorite', 'status', 'tags', 'notes', 'deck', 'linux', 'achievements', 'dlc']) if (own(g, k)) upd[k] = g[k];
        if (own(g, 'ownership')) upd.ownership = g.ownership;
        for (const k of ['deck', 'linux']) if (upd[k]) upd[k] = { status: upd[k].status, source: upd[k].source, verifiedAt: upd[k].verifiedAt };
        if (upd.achievements) upd.achievements = { unlocked: upd.achievements.unlocked, total: upd.achievements.total, source: upd.achievements.source };
        applyUpdate(newGame(appid, '', now), upd, now);          // validates
        return { appid, update: upd };
    });
    const collections = (Array.isArray(v.collections) ? v.collections : []).slice(0, MAX_COLLECTIONS).map((c) => cleanCollection({ name: c && c.name, appids: c && c.appids }, 'c-00000000'));
    return { games, collections };
}

// CSV of your own list: columns (any order) appid, name, favorite, status, tags, notes, collections. Same result as parseImport; a bad row refuses the file.
function parseImportCsv(text, now) {
    const { parseCsv } = require('../_shared/csv');
    let rows; try { rows = parseCsv(text, { maxBytes: MAX_IMPORT_BYTES, maxRows: MAX_GAMES + 1 }); } catch (e) { fail(e.message); }
    if (rows.length < 2) fail('import: a header row and at least one row are expected.');
    const head = rows[0].map((x) => x.trim().toLowerCase());
    const known = ['appid', 'name', 'favorite', 'status', 'tags', 'notes', 'collections'];
    if (!head.includes('appid')) fail('import: the header needs an "appid" column.');
    for (const x of head) if (x && !known.includes(x)) fail('import: unknown column "' + plainText(x, 30) + '".');
    const byCol = new Map(); const seen = new Set();
    const games = rows.slice(1).map((r, i) => {
        const get = (k) => { const x = head.indexOf(k); return x < 0 || r[x] === undefined ? '' : r[x].trim(); };
        const appid = parseAppId(get('appid')); if (appid === null) fail('import: row ' + (i + 2) + ': "appid" is not valid.');
        if (seen.has(appid)) fail('import: row ' + (i + 2) + ': this AppID appears twice.'); seen.add(appid);
        const upd = {};
        if (get('name') !== '') upd.name = get('name');
        if (get('favorite') !== '') { const f = get('favorite').toLowerCase(); if (!['true', 'false', 'yes', 'no', '1', '0'].includes(f)) fail('import: row ' + (i + 2) + ': favorite must be yes or no.'); upd.favorite = ['true', 'yes', '1'].includes(f); }
        if (head.includes('status')) upd.status = get('status') === '' ? null : get('status');
        if (get('tags') !== '') upd.tags = get('tags').split(';').map((t) => t.trim()).filter(Boolean);
        if (get('notes') !== '') upd.notes = get('notes');
        try { applyUpdate(newGame(appid, '', now), upd, now); } catch (e) { fail('import: row ' + (i + 2) + ': ' + e.message); }
        for (const c of get('collections').split(';').map((x) => x.trim()).filter(Boolean)) { if (!byCol.has(c)) byCol.set(c, []); byCol.get(c).push(appid); }
        return { appid, update: upd };
    });
    const collections = [...byCol.entries()].slice(0, MAX_COLLECTIONS).map(([name, appids]) => cleanCollection({ name, appids }, 'c-00000000'));
    return { games, collections };
}

module.exports = { STATUSES, parseImportCsv, HubError, MAX_GAMES, MAX_COLLECTIONS, MAX_PER_COLLECTION, FRESH_MS, NEWS_FRESH_MS, OWNERSHIP, DECK, LINUX, FORMAT, newGame, applyUpdate, card, freshness, cleanFilter, filterGames, cleanCollection, exportDoc, exportCsv, parseImport, cleanTag };
