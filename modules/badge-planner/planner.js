/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Badge Planner, pure functions (spec 21.3 and the register part of 22.4). Numbers and rules in, numbers out; no files, no clock of its own,
// no network. Nothing here buys, sells, trades or opens anything.
//
// Three rules hold everywhere:
//  - "unknown" is not zero. A card count that was never entered is null, and a set with an unknown count is never called complete or missing.
//  - A price carries its currency, its source and the time it was read. Different currencies are never added together.
//  - XP rules are ASSUMPTIONS the owner can edit (xpPerLevel, maxLevel). They are written into every plan; they are not read from Steam.

const { plainText, parseAppId } = require('../_shared/text');

// Names typed or imported are plain text: markup is dropped, control and direction characters become spaces.
const cleanLabel = (v, max) => plainText(v, max);

const MAX_SETS = 300;
const MAX_CARDS = 30;
const MAX_COUNT = 99999;
const MAX_PRICE = 1000000;
const MAX_BOOSTERS = 2000;
const MAX_HISTORY = 1500;
const MAX_WATCHES = 100;
const MAX_IMPORT_BYTES = 400000;
const MAX_IMPORT_ROWS = 6000;
const KINDS = Object.freeze(['regular', 'foil']);
const SOURCES = Object.freeze(['manual', 'csv', 'json']);
const DEFAULT_ASSUMPTIONS = Object.freeze({ xpPerLevel: 100, regularMaxLevel: 5, foilMaxLevel: 1 });
const DAY = 86400000;

class PlannerError extends Error {}
const fail = (m) => { throw new PlannerError(m); };
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const r2 = (x) => Math.round(x * 100) / 100;

function checkKeys(o, allowed, where) {
    for (const k of Object.keys(o)) if (!allowed.includes(k)) fail(where + ': unknown field "' + String(k).slice(0, 30) + '".');
}

const keyOf = (appid, kind) => appid + ':' + kind;

function cleanKind(v) { const k = v === undefined || v === null || v === '' ? 'regular' : String(v).toLowerCase(); if (!KINDS.includes(k)) fail('kind must be "regular" or "foil".'); return k; }
function cleanCount(v, where) {
    if (v === null || v === undefined || v === '') return null;
    const n = typeof v === 'number' ? v : (typeof v === 'string' && /^\d{1,6}$/.test(v.trim()) ? Number(v.trim()) : NaN);
    if (!Number.isInteger(n) || n < 0 || n > MAX_COUNT) fail(where + ': a whole number from 0 to ' + MAX_COUNT + ', or empty for "unknown".');
    return n;
}
function cleanCurrency(v) {
    const c = String(v === undefined || v === null ? '' : v).trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(c)) fail('currency must be a 3-letter code such as EUR or USD.');
    return c;
}
function cleanPrice(v) {
    if (typeof v === 'string' && /^\d{1,7}([.,]\d{1,4})?$/.test(v.trim())) v = Number(v.trim().replace(',', '.'));
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > MAX_PRICE) fail('price must be a number from 0 to ' + MAX_PRICE + '.');
    return Math.round(v * 10000) / 10000;
}
const cleanSource = (v) => { const s = v === undefined || v === null ? 'manual' : String(v); if (!SOURCES.includes(s)) fail('source must be one of ' + SOURCES.join(', ') + '.'); return s; };
const cleanNote = (v) => plainText(v === undefined || v === null ? '' : v, 120);

// ---- sets and cards ----------------------------------------------------------------------------------------------------------------

function blankCard(name) {
    return { name: name || '', owned: null, ownedAt: null, ownedSource: null, price: null, currency: null, priceSource: null, priceAt: null };
}

// -> a new set, or the existing one with a changed name/size (cards beyond the new size are dropped; new slots are empty = unknown).
function upsertSet(existing, input, now) {
    if (!isObj(input)) fail('set: an object is expected.');
    checkKeys(input, ['appid', 'kind', 'name', 'size', 'cardNames'], 'set');
    const appid = parseAppId(input.appid); if (appid === null) fail('set: "appid" must be a positive whole number.');
    const kind = cleanKind(input.kind);
    const name = cleanLabel(input.name, 80);
    let size = input.size === undefined ? (existing ? existing.cards.length : NaN) : Number(input.size);
    if (!Number.isInteger(size) || size < 1 || size > MAX_CARDS) fail('set: "size" (number of different cards) must be a whole number from 1 to ' + MAX_CARDS + '.');
    const names = input.cardNames === undefined ? null : input.cardNames;
    if (names !== null && (!Array.isArray(names) || names.length > MAX_CARDS)) fail('set: "cardNames" must be a list of at most ' + MAX_CARDS + ' names.');
    const cards = (existing ? existing.cards : []).slice(0, size).map((c) => Object.assign({}, c));
    while (cards.length < size) cards.push(blankCard(''));
    if (names) names.forEach((n, i) => { if (i < size) cards[i].name = cleanLabel(n, 60); });
    return { key: keyOf(appid, kind), appid, kind, name: name || (existing ? existing.name : ''), cards, badgeLevel: existing ? existing.badgeLevel : null, createdAt: existing ? existing.createdAt : now, updatedAt: now };
}

function applyCards(set, updates, now, defaultSource = 'manual') {
    if (!Array.isArray(updates) || !updates.length || updates.length > MAX_CARDS) fail('cards: a list of 1 to ' + MAX_CARDS + ' changes is expected.');
    const next = set.cards.map((c) => Object.assign({}, c));
    for (const u of updates) {
        if (!isObj(u)) fail('cards: each change is an object.');
        checkKeys(u, ['index', 'name', 'owned', 'price', 'currency', 'priceSource', 'priceAt', 'ownedSource'], 'cards');
        if (!Number.isInteger(u.index) || u.index < 0 || u.index >= next.length) fail('cards: "index" must be from 0 to ' + (next.length - 1) + '.');
        const c = next[u.index];
        if (own(u, 'name')) c.name = cleanLabel(u.name, 60);
        if (own(u, 'owned')) { c.owned = cleanCount(u.owned, 'owned'); c.ownedAt = c.owned === null ? null : now; c.ownedSource = c.owned === null ? null : cleanSource(u.ownedSource || defaultSource); }
        if (own(u, 'price')) {
            if (u.price === null || u.price === '') { c.price = null; c.currency = null; c.priceSource = null; c.priceAt = null; }
            else {
                if (!own(u, 'currency')) fail('cards: a price needs its currency.');
                c.price = cleanPrice(u.price); c.currency = cleanCurrency(u.currency);
                c.priceSource = cleanLabel(u.priceSource || 'manual', 40) || 'manual';
                const at = u.priceAt === undefined ? now : u.priceAt;
                if (!Number.isFinite(at) || at < 0 || at > now + DAY) fail('cards: "priceAt" is not a valid time.');
                c.priceAt = Math.round(at);
            }
        }
    }
    return Object.assign({}, set, { cards: next, updatedAt: now });
}

function cleanLevel(set, v, a) {
    if (v === null || v === '') return null;
    const max = set.kind === 'foil' ? a.foilMaxLevel : a.regularMaxLevel;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > max) fail('badge level must be a whole number from 0 to ' + max + ' (or empty for "unknown").');
    return n;
}

// ---- measurements --------------------------------------------------------------------------------------------------------------------

// What the counts say. complete / fullSets are null while any count is unknown: a missing entry is not "no card".
function status(set) {
    const owned = set.cards.map((c) => c.owned);
    const unknown = owned.filter((v) => v === null).length;
    const zero = owned.filter((v) => v === 0).length;
    const have = owned.filter((v) => v !== null && v > 0).length;
    const known = unknown === 0;
    return {
        size: set.cards.length, unknown, missingTypes: zero, haveTypes: have,
        fullSets: known ? Math.min(...owned) : null,
        complete: known ? zero === 0 : null,
        progressPct: known ? Math.round((have / set.cards.length) * 100) : null,
        progressAtLeastPct: Math.round((have / set.cards.length) * 100)
    };
}

// The cost of `n` more full sets from what is held now. total is null unless every needed card has a count and a price in ONE currency:
// "knownPart" then holds what could be added up, and the lists say what is missing. A cost is never shown as complete when it is not.
function cost(set, n = 1, currency = null) {
    if (!Number.isInteger(n) || n < 1 || n > 99) fail('n must be a whole number from 1 to 99.');
    const need = []; const unknownOwned = []; const unpriced = []; const otherCurrency = [];
    let known = 0; let copies = 0; let oldest = null; let newest = null; const sources = new Set(); const used = new Set();
    set.cards.forEach((c, i) => {
        if (c.owned === null) { unknownOwned.push(i); return; }
        const copiesNeeded = Math.max(0, n - c.owned);
        if (copiesNeeded === 0) return;
        copies += copiesNeeded;
        need.push({ index: i, name: c.name, copies: copiesNeeded });
        if (c.price === null) { unpriced.push(i); return; }
        if (currency && c.currency !== currency) { otherCurrency.push(i); return; }
        used.add(c.currency); sources.add(c.priceSource);
        known += c.price * copiesNeeded;
        oldest = oldest === null ? c.priceAt : Math.min(oldest, c.priceAt); newest = newest === null ? c.priceAt : Math.max(newest, c.priceAt);
    });
    const currencies = [...used];
    const mixed = currencies.length > 1;
    const exact = !unknownOwned.length && !unpriced.length && !otherCurrency.length && !mixed;
    return {
        n, copiesNeeded: unknownOwned.length ? null : copies, need,
        total: exact ? r2(known) : null, knownPart: mixed ? null : r2(known), currency: currencies.length === 1 ? currencies[0] : (currency || null),
        exact, unknownOwned, unpriced, otherCurrency, mixedCurrencies: mixed ? currencies : [],
        priceFrom: oldest, priceTo: newest, priceSources: [...sources].sort()
    };
}

// ---- watch (a price alert is a local comparison; nothing is sent anywhere) ------------------------------------------------------------

function cleanWatch(input, now) {
    if (!isObj(input)) fail('watch: an object is expected.');
    checkKeys(input, ['key', 'target', 'currency', 'maxAgeDays', 'note'], 'watch');
    const [a, k] = String(input.key || '').split(':');
    if (parseAppId(a) === null || !KINDS.includes(k)) fail('watch: "key" must look like "730:regular".');
    const target = cleanPrice(input.target); const currency = cleanCurrency(input.currency);
    const days = input.maxAgeDays === undefined ? 7 : Number(input.maxAgeDays);
    if (!Number.isInteger(days) || days < 1 || days > 90) fail('watch: "maxAgeDays" must be a whole number from 1 to 90.');
    return { key: keyOf(Number(a), k), target, currency, maxAgeDays: days, note: cleanNote(input.note), since: now };
}

// -> { state, ... }: "reached" only with a complete, fresh, single-currency cost at or under the target. "stale" and "unknown" are not "not reached".
function watchState(set, watch, now) {
    const c = cost(set, 1, watch.currency);
    if (!c.exact) return { state: 'unknown', reason: c.unknownOwned.length ? 'some card counts are not entered' : (c.otherCurrency.length || c.mixedCurrencies.length ? 'some prices are in another currency' : 'some needed cards have no price'), cost: c };
    if (c.copiesNeeded === 0) return { state: 'complete', reason: 'a full set is already held', cost: c };
    if (now - c.priceFrom > watch.maxAgeDays * DAY) return { state: 'stale', reason: 'the oldest price is ' + Math.floor((now - c.priceFrom) / DAY) + ' day(s) old (limit ' + watch.maxAgeDays + ')', cost: c };
    return c.total <= watch.target ? { state: 'reached', reason: 'cost ' + c.total + ' ' + watch.currency + ' is at or under ' + watch.target, cost: c } : { state: 'above', reason: 'cost ' + c.total + ' ' + watch.currency + ' is above ' + watch.target, cost: c };
}

// ---- XP plan (explicit assumptions) -------------------------------------------------------------------------------------------------

function cleanAssumptions(input, base = DEFAULT_ASSUMPTIONS) {
    const out = Object.assign({}, base);
    if (input === undefined || input === null) return out;
    if (!isObj(input)) fail('assumptions: an object is expected.');
    checkKeys(input, Object.keys(DEFAULT_ASSUMPTIONS), 'assumptions');
    const lim = { xpPerLevel: [1, 10000], regularMaxLevel: [1, 20], foilMaxLevel: [1, 20] };
    for (const k of Object.keys(input)) { const n = input[k]; if (!Number.isInteger(n) || n < lim[k][0] || n > lim[k][1]) fail(k + ' must be a whole number from ' + lim[k][0] + ' to ' + lim[k][1] + '.'); out[k] = n; }
    return out;
}

const ASSUMPTION_NOTE = 'These are assumptions, not data from Steam: each crafted badge level adds xpPerLevel XP, up to the maximum level for a regular or a foil badge. Change them if Steam changes its rules; nothing here checks them.';

// Which crafts, in which order, reach targetXp at the lowest price per XP, from the cards held now. Only sets with a known badge level, known counts
// and prices in `currency` take part; the others are listed with the reason. A craft that needs no purchase costs 0 and goes first.
function xpPlan(sets, { targetXp, currency, assumptions = DEFAULT_ASSUMPTIONS }) {
    if (!Number.isInteger(targetXp) || targetXp < 1 || targetXp > 1000000) fail('targetXp must be a whole number from 1 to 1000000.');
    const cur = cleanCurrency(currency);
    const cand = []; const excluded = [];
    for (const set of sets) {
        const max = set.kind === 'foil' ? assumptions.foilMaxLevel : assumptions.regularMaxLevel;
        if (set.badgeLevel === null) { excluded.push({ key: set.key, name: set.name, reason: 'badge level not entered' }); continue; }
        if (set.badgeLevel >= max) { excluded.push({ key: set.key, name: set.name, reason: 'already at the assumed maximum level (' + max + ')' }); continue; }
        if (set.cards.some((c) => c.owned === null)) { excluded.push({ key: set.key, name: set.name, reason: 'some card counts are not entered' }); continue; }
        let bad = null;
        for (let k = 1; k <= max - set.badgeLevel; k++) {
            const needs = set.cards.filter((c) => c.owned < k);
            if (needs.some((c) => c.price === null)) { bad = 'some needed cards have no price'; break; }
            if (needs.some((c) => c.currency !== cur)) { bad = 'some needed cards are priced in another currency'; break; }
            cand.push({ key: set.key, name: set.name, level: set.badgeLevel + k, step: k, cost: r2(needs.reduce((s, c) => s + c.price, 0)), copies: needs.length, oldest: needs.length ? Math.min(...needs.map((c) => c.priceAt)) : null });
        }
        if (bad && !cand.some((c) => c.key === set.key)) excluded.push({ key: set.key, name: set.name, reason: bad });
        else if (bad) excluded.push({ key: set.key, name: set.name, reason: 'later levels left out: ' + bad });
    }
    cand.sort((a, b) => a.cost - b.cost || a.step - b.step || (a.key < b.key ? -1 : 1));
    const steps = []; let xp = 0; let total = 0;
    const taken = new Map();
    for (const c of cand) {
        if (xp >= targetXp) break;
        if ((taken.get(c.key) || 0) + 1 !== c.step) continue;      // a level is crafted after the one before it
        taken.set(c.key, c.step); xp += assumptions.xpPerLevel; total += c.cost;
        steps.push({ key: c.key, name: c.name, toLevel: c.level, xp: assumptions.xpPerLevel, cost: c.cost, cardsToBuy: c.copies, oldestPrice: c.oldest });
    }
    return { targetXp, currency: cur, assumptions, assumptionNote: ASSUMPTION_NOTE, reached: xp >= targetXp, xp, totalCost: r2(total), steps, excluded, estimate: true, note: 'An estimate from prices you entered, in ' + cur + ' only. It does not buy anything and does not know the live Market.' };
}

// ---- booster register (22.4 MVP) --------------------------------------------------------------------------------------------------

function cleanBooster(input, id, now) {
    if (!isObj(input)) fail('booster: an object is expected.');
    checkKeys(input, ['appid', 'setKey', 'date', 'qty', 'costAmount', 'costCurrency', 'source', 'note'], 'booster');
    const appid = parseAppId(input.appid); if (appid === null) fail('booster: "appid" must be a positive whole number.');
    const qty = Number(input.qty === undefined ? 1 : input.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > 9999) fail('booster: "qty" must be a whole number from 1 to 9999.');
    const date = input.date === undefined ? new Date(now).toISOString().slice(0, 10) : String(input.date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date + 'T00:00:00Z')) || new Date(date + 'T00:00:00Z').toISOString().slice(0, 10) !== date) fail('booster: "date" must be a real date like 2026-12-05.');
    let setKey = null;
    if (input.setKey !== undefined && input.setKey !== null && input.setKey !== '') { const [a, k] = String(input.setKey).split(':'); if (parseAppId(a) !== Number(a) || Number(a) !== appid || !KINDS.includes(k)) fail('booster: "setKey" must match the AppID, like "' + appid + ':regular".'); setKey = keyOf(appid, k); }
    let costAmount = null; let costCurrency = null;
    if (input.costAmount !== undefined && input.costAmount !== null && input.costAmount !== '') { costAmount = cleanPrice(input.costAmount); costCurrency = cleanCurrency(input.costCurrency); }
    return { id, appid, setKey, date, qty, costAmount, costCurrency, source: cleanSource(input.source), note: cleanNote(input.note), addedAt: now };
}

function boosterSummary(list) {
    const by = new Map();
    for (const b of list) {
        const r = by.get(b.appid) || { appid: b.appid, qty: 0, costs: {}, costedQty: 0, uncostedQty: 0, first: b.date, last: b.date };
        r.qty += b.qty;
        if (b.costAmount !== null) { r.costs[b.costCurrency] = r2((r.costs[b.costCurrency] || 0) + b.costAmount); r.costedQty += b.qty; } else r.uncostedQty += b.qty;
        if (b.date < r.first) r.first = b.date; if (b.date > r.last) r.last = b.date;
        by.set(b.appid, r);
    }
    return [...by.values()].sort((a, b) => a.appid - b.appid);
}

// ---- history ---------------------------------------------------------------------------------------------------------------------------

function historyEntry(set, now) {
    const s = status(set);
    return { t: now, key: set.key, haveTypes: s.haveTypes, missingTypes: s.missingTypes, unknown: s.unknown, complete: s.complete, fullSets: s.fullSets };
}
const sameHistory = (a, b) => a && b && ['key', 'haveTypes', 'missingTypes', 'unknown', 'complete', 'fullSets'].every((k) => a[k] === b[k]);

// ---- import / export -----------------------------------------------------------------------------------------------------------------

// RFC 4180 style: quotes, doubled quotes, CRLF or LF. Returns rows of strings.
function parseCsv(text) {
    if (typeof text !== 'string') fail('import: text is expected.');
    if (Buffer.byteLength(text, 'utf8') > MAX_IMPORT_BYTES) fail('import: at most ' + MAX_IMPORT_BYTES + ' bytes.');
    const rows = []; let row = []; let cell = ''; let q = false;
    const src = text.replace(/^﻿/, '');
    for (let i = 0; i < src.length; i++) {
        const ch = src[i];
        if (q) { if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
        if (ch === '"' && cell === '') q = true;
        else if (ch === ',') { row.push(cell); cell = ''; }
        else if (ch === '\n' || ch === '\r') { if (ch === '\r' && src[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some((c) => c !== '')) rows.push(row); row = []; if (rows.length > MAX_IMPORT_ROWS) fail('import: at most ' + MAX_IMPORT_ROWS + ' rows.'); }
        else cell += ch;
    }
    if (q) fail('import: a quote was never closed.');
    row.push(cell); if (row.some((c) => c !== '')) rows.push(row);
    return rows;
}

// CSV columns (header names, any order): appid, kind, set, size, card, owned, price, currency, source, date.  One row per card.
function csvToSets(text, now) {
    const rows = parseCsv(text);
    if (rows.length < 2) fail('import: a header row and at least one card row are expected.');
    const head = rows[0].map((h) => h.trim().toLowerCase());
    const col = (n) => head.indexOf(n);
    if (col('appid') < 0 || col('card') < 0) fail('import: the header needs at least "appid" and "card" (and usually "owned").');
    const bySet = new Map();
    const problems = [];
    rows.slice(1).forEach((r, n) => {
        const line = n + 2;
        const get = (name) => (col(name) >= 0 && r[col(name)] !== undefined ? r[col(name)].trim() : '');
        try {
            const appid = parseAppId(get('appid')); if (appid === null) fail('"appid" is not valid');
            const kind = cleanKind(get('kind'));
            const key = keyOf(appid, kind);
            const s = bySet.get(key) || { appid, kind, name: '', size: 0, cards: [] };
            if (get('set')) s.name = cleanLabel(get('set'), 80);
            const price = get('price');
            const card = { name: cleanLabel(get('card'), 60), owned: get('owned') === '' ? null : cleanCount(get('owned'), 'owned') };
            if (price !== '') { card.price = cleanPrice(price); card.currency = cleanCurrency(get('currency')); const d = get('date'); card.priceAt = d ? Date.parse(d + 'T12:00:00Z') : now; if (!Number.isFinite(card.priceAt)) fail('"date" must look like 2026-12-05'); card.priceSource = 'csv'; }
            s.cards.push(card); s.size = s.cards.length;
            if (get('size')) { const z = Number(get('size')); if (!Number.isInteger(z) || z < s.cards.length) fail('"size" is smaller than the cards listed'); s.size = z; }
            bySet.set(key, s);
        } catch (e) { if (!(e instanceof PlannerError)) throw e; problems.push('line ' + line + ': ' + e.message); }
    });
    if (problems.length) fail('import refused, nothing was changed: ' + problems.slice(0, 5).join('; ') + (problems.length > 5 ? ' (+' + (problems.length - 5) + ' more)' : ''));
    return [...bySet.values()];
}

function jsonToSets(text, now) {
    if (typeof text !== 'string') fail('import: text is expected.');
    if (Buffer.byteLength(text, 'utf8') > MAX_IMPORT_BYTES) fail('import: at most ' + MAX_IMPORT_BYTES + ' bytes.');
    let v; try { v = JSON.parse(text); } catch (e) { fail('import: the text is not valid JSON.'); }
    const list = isObj(v) && Array.isArray(v.sets) ? v.sets : (Array.isArray(v) ? v : null);
    if (!list) fail('import: expected {"sets": [...]}.');
    if (list.length > MAX_SETS) fail('import: at most ' + MAX_SETS + ' sets.');
    return list.map((s, i) => {
        if (!isObj(s) || !Array.isArray(s.cards) || !s.cards.length || s.cards.length > MAX_CARDS) fail('import: set ' + (i + 1) + ' needs a "cards" list of 1 to ' + MAX_CARDS + '.');
        const appid = parseAppId(s.appid); if (appid === null) fail('import: set ' + (i + 1) + ': "appid" is not valid.');
        return { appid, kind: cleanKind(s.kind), name: cleanLabel(s.name, 80), size: Number.isInteger(s.size) ? s.size : s.cards.length, cards: s.cards.map((c) => {
            if (!isObj(c)) fail('import: set ' + (i + 1) + ': a card must be an object.');
            const out = { name: cleanLabel(c.name, 60), owned: cleanCount(c.owned, 'owned') };
            if (c.price !== undefined && c.price !== null) { out.price = cleanPrice(c.price); out.currency = cleanCurrency(c.currency); out.priceAt = Number.isFinite(c.priceAt) ? c.priceAt : now; out.priceSource = cleanLabel(c.priceSource || 'json', 40) || 'json'; }
            return out;
        }) };
    });
}

// Applies parsed sets onto a copy of `sets` (an object key -> set). Nothing is changed unless the whole import is valid.
function mergeImport(sets, parsed, now, source) {
    const out = Object.assign(Object.create(null), sets);
    for (const p of parsed) {
        const key = keyOf(p.appid, p.kind);
        if (!out[key] && Object.keys(out).length >= MAX_SETS) fail('import: at most ' + MAX_SETS + ' sets.');
        let set = upsertSet(out[key] || null, { appid: p.appid, kind: p.kind, name: p.name || undefined, size: p.size }, now);
        if (!set.name) set = Object.assign(set, { name: p.name || '' });
        const ups = p.cards.map((c, i) => { const u = { index: i, name: c.name, owned: c.owned, ownedSource: source }; if (c.price !== undefined) Object.assign(u, { price: c.price, currency: c.currency, priceAt: c.priceAt, priceSource: c.priceSource }); return u; });
        set = applyCards(set, ups, now, source);
        out[key] = set;
    }
    return out;
}

const csvCell = (v) => { let s = v === null || v === undefined ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };

function exportCsv(sets) {
    const lines = ['appid,kind,set,size,card,owned,price,currency,source,date'];
    for (const s of sets) s.cards.forEach((c) => lines.push([s.appid, s.kind, s.name, s.cards.length, c.name, c.owned, c.price, c.currency, c.priceSource, c.priceAt === null ? '' : new Date(c.priceAt).toISOString().slice(0, 10)].map(csvCell).join(',')));
    return lines.join('\n') + '\n';
}

function exportJson(sets, meta) {
    return JSON.stringify(Object.assign({ app: 'VSA Core Badge Planner', unit: 'counts and prices as typed or imported by the owner; null means unknown, not zero' }, meta, {
        sets: sets.map((s) => ({ appid: s.appid, kind: s.kind, name: s.name, size: s.cards.length, badgeLevel: s.badgeLevel, cards: s.cards.map((c) => ({ name: c.name, owned: c.owned, ownedSource: c.ownedSource, price: c.price, currency: c.currency, priceSource: c.priceSource, priceAt: c.priceAt })) }))
    }), null, 2) + '\n';
}

// ---- report ----------------------------------------------------------------------------------------------------------------------------

function report(sets, { now, currency = null, assumptions = DEFAULT_ASSUMPTIONS }) {
    const rows = sets.map((s) => {
        const st = status(s); const c = cost(s, 1, currency);
        return { key: s.key, appid: s.appid, kind: s.kind, name: s.name, badgeLevel: s.badgeLevel, status: st, cost: { total: c.total, knownPart: c.knownPart, exact: c.exact, currency: c.currency, priceFrom: c.priceFrom, unpriced: c.unpriced.length, unknownOwned: c.unknownOwned.length } };
    });
    const complete = rows.filter((r) => r.status.complete === true).length;
    const unknown = rows.filter((r) => r.status.complete === null).length;
    const totals = {};
    for (const r of rows) if (r.cost.exact && r.cost.total > 0 && r.cost.currency) totals[r.cost.currency] = r2((totals[r.cost.currency] || 0) + r.cost.total);
    const heldXp = sets.reduce((n, s) => { const st = status(s); if (st.fullSets === null || s.badgeLevel === null) return n; const max = s.kind === 'foil' ? assumptions.foilMaxLevel : assumptions.regularMaxLevel; return n + Math.min(st.fullSets, max - s.badgeLevel) * assumptions.xpPerLevel; }, 0);
    return { generatedAt: now, sets: rows, summary: { sets: rows.length, complete, incomplete: rows.length - complete - unknown, unknown, costToCompleteByCurrency: totals, costNote: 'Sums only sets whose cost is fully known (all counts and prices entered, one currency); the other sets are not in these totals.', xpFromHeldSets: heldXp, xpNote: 'Assumed rules (see assumptions), full sets already held, badge levels as entered.' }, assumptions, assumptionNote: ASSUMPTION_NOTE };
}

module.exports = {
    PlannerError, MAX_SETS, MAX_CARDS, MAX_BOOSTERS, MAX_HISTORY, MAX_WATCHES, MAX_IMPORT_BYTES, KINDS, DEFAULT_ASSUMPTIONS, ASSUMPTION_NOTE, DAY,
    keyOf, upsertSet, applyCards, cleanLevel, status, cost, cleanWatch, watchState, cleanAssumptions, xpPlan, cleanBooster, boosterSummary,
    historyEntry, sameHistory, parseCsv, csvToSets, jsonToSets, mergeImport, exportCsv, exportJson, report
};
