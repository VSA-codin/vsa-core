/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Inventory Manager (spec 22.1): a read-only list of items you provide (typed or imported): name, type, game/AppID, quantity, source and date;
// grouping, duplicates inside the provided set, watched items, a history of local readings, export, and an estimated value only for items that
// carry a price with a currency, a source and a date. Pure functions, no I/O, no network. Nothing is read from Steam: a private inventory is
// simply not here until you import it. Quantity null means not known, never zero. Private identifiers are removed on the way in and on the way out.

const { plainText, cleanLabel, parseAppId } = require('../_shared/text');
const { parseCsv, csvCell } = require('../_shared/csv');

const MAX_ITEMS = 5000;
const MAX_IMPORT_BYTES = 400000;
const MAX_IMPORT_ROWS = 6000;
const MAX_QTY = 1000000;
const TYPES = Object.freeze(['card', 'foil-card', 'booster-pack', 'emoticon', 'background', 'gems', 'other']);
const SOURCES = Object.freeze(['manual', 'csv', 'json']);
const FORMAT = 'vsa-core-inventory';
const DAY = 86400000;

class InventoryError extends Error {}
const fail = (m) => { throw new InventoryError(m); };

// SteamID64 numbers and profile links identify a person: they are replaced, never stored or exported.
function redact(text) {
    return String(text === null || text === undefined ? '' : text)
        .replace(/\b7656119\d{10}\b/g, '[id removed]')
        .replace(/https?:\/\/(?:www\.)?steamcommunity\.com\/(?:id|profiles)\/[^\s"'<>]*/gi, '[profile link removed]')
        .replace(/\b(?:assetid|contextid|classid|instanceid)\s*[:=]\s*\d+/gi, '[id removed]');
}
const cleanText = (v, max) => plainText(redact(cleanLabel(v, max * 2)), max);

const normName = (s) => String(s).toLowerCase().replace(/\s+/g, ' ').trim();
const keyOf = (appid, type, name) => appid + ':' + type + ':' + normName(name);

function cleanQty(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = typeof v === 'number' ? v : (/^\d{1,9}$/.test(String(v).trim()) ? Number(String(v).trim()) : NaN);
    if (!Number.isInteger(n) || n < 0 || n > MAX_QTY) fail('qty must be a whole number from 0 to ' + MAX_QTY + ', or empty (not known).');
    return n;
}
function cleanCurrency(v) { const s = String(v === undefined || v === null ? '' : v).trim().toUpperCase(); if (!/^[A-Z]{3}$/.test(s)) fail('currency must be a 3-letter code such as EUR.'); return s; }
function cleanPrice(v) { const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.').trim()); if (!Number.isFinite(n) || n < 0 || n > 1e7) fail('price must be a number from 0 to 10 000 000.'); return Math.round(n * 1e4) / 1e4; }
function cleanDate(v, now) { if (v === undefined || v === null || v === '') return now; const t = Date.parse(String(v).trim() + 'T12:00:00Z'); if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v).trim()) || !Number.isFinite(t)) fail('date must look like 2026-12-05.'); return t; }

// input: { appid, type, name, qty, price, currency, priceSource, priceDate, note, watched }
function upsert(existing, input, now, source = 'manual') {
    const appid = parseAppId(input.appid);
    if (appid === null) fail('appid must be a positive whole number.');
    const type = String(input.type === undefined || input.type === null || input.type === '' ? (existing ? existing.type : 'other') : input.type).toLowerCase();
    if (!TYPES.includes(type)) fail('type must be one of: ' + TYPES.join(', ') + '.');
    const name = cleanText(input.name === undefined ? (existing ? existing.name : '') : input.name, 120);
    if (!name) fail('A name is needed.');
    const qty = input.qty === undefined ? (existing ? existing.qty : null) : cleanQty(input.qty);
    const qtyChanged = !existing || existing.qty !== qty;
    let price = existing ? existing.price : null;
    if (input.price !== undefined) {
        if (input.price === null || input.price === '') price = null;
        else {
            const priceSource = cleanText(input.priceSource, 60);
            if (!priceSource) fail('A price needs its source (where the number came from).');
            price = { amount: cleanPrice(input.price), currency: cleanCurrency(input.currency), source: priceSource, at: cleanDate(input.priceDate, now) };
        }
    }
    return {
        key: keyOf(appid, type, name), appid, type, name, qty,
        qtySource: qty === null ? null : (qtyChanged ? source : existing.qtySource),
        qtyAt: qty === null ? null : (qtyChanged ? now : existing.qtyAt),
        price, note: input.note === undefined ? (existing ? existing.note : '') : cleanText(input.note, 300),
        watched: input.watched === undefined ? (existing ? existing.watched : false) : input.watched === true || input.watched === 'yes' || input.watched === '1' || input.watched === 'true',
        createdAt: existing ? existing.createdAt : now, updatedAt: now
    };
}

// ---- views -----------------------------------------------------------------------------------------------------------------------------

// Extra copies inside the provided set: quantity above one. An item with an unknown quantity is not a duplicate and not a "single".
function duplicates(items) {
    return items.filter((i) => i.qty !== null && i.qty >= 2).map((i) => ({ key: i.key, appid: i.appid, type: i.type, name: i.name, qty: i.qty, extra: i.qty - 1 })).sort((a, b) => b.extra - a.extra || (a.key < b.key ? -1 : 1));
}

// The same name and type under different AppIDs: listed to check, not merged and not called an error.
function sameNameElsewhere(items) {
    const map = new Map();
    for (const i of items) { const k = i.type + ':' + normName(i.name); if (!map.has(k)) map.set(k, []); map.get(k).push(i); }
    return [...map.values()].filter((l) => new Set(l.map((i) => i.appid)).size > 1).map((l) => ({ type: l[0].type, name: l[0].name, appids: [...new Set(l.map((i) => i.appid))].sort((a, b) => a - b) }));
}

function groups(items) {
    const byType = {}; const byApp = {};
    for (const i of items) {
        const t = byType[i.type] || (byType[i.type] = { type: i.type, lines: 0, qty: 0, unknown: 0 });
        t.lines++; if (i.qty === null) t.unknown++; else t.qty += i.qty;
        const a = byApp[i.appid] || (byApp[i.appid] = { appid: i.appid, lines: 0, qty: 0, unknown: 0 });
        a.lines++; if (i.qty === null) a.unknown++; else a.qty += i.qty;
    }
    return { byType: Object.values(byType).sort((a, b) => (a.type < b.type ? -1 : 1)), byApp: Object.values(byApp).sort((a, b) => a.appid - b.appid) };
}

// An estimate, per currency, never across currencies. Only items with a known quantity AND a price count; the others are listed as left out.
function estimate(items, now, staleDays = 30) {
    const totals = {}; const left = [];
    for (const i of items) {
        if (i.qty === null) { left.push({ key: i.key, name: i.name, reason: 'quantity not known' }); continue; }
        if (!i.price) { left.push({ key: i.key, name: i.name, reason: 'no price' }); continue; }
        const c = i.price.currency;
        const t = totals[c] || (totals[c] = { currency: c, total: 0, items: 0, oldest: i.price.at, newest: i.price.at, stale: 0, sources: [] });
        t.total = Math.round((t.total + i.qty * i.price.amount) * 1e4) / 1e4; t.items++;
        t.oldest = Math.min(t.oldest, i.price.at); t.newest = Math.max(t.newest, i.price.at);
        if (now - i.price.at > staleDays * DAY) t.stale++;
        if (!t.sources.includes(i.price.source)) t.sources.push(i.price.source);
    }
    return { totals: Object.values(totals), leftOut: left, complete: left.length === 0 && items.length > 0, note: 'An estimate from the prices you entered, each with its own source and date. Currencies are never added together. It is not what the items would sell for.' };
}

function historyEntry(before, after, now, source) { return { t: now, key: after.key, from: before ? before.qty : undefined, to: after.qty, source }; }

// ---- import / export -------------------------------------------------------------------------------------------------------------------
// CSV columns (any order): appid, type, name, qty, price, currency, price_source, price_date, note, watched.  JSON: { format, items: [...] }.
const COLUMNS = ['appid', 'type', 'name', 'qty', 'price', 'currency', 'price_source', 'price_date', 'note', 'watched'];

function csvToInputs(text) {
    let rows;
    try { rows = parseCsv(text, { maxBytes: MAX_IMPORT_BYTES, maxRows: MAX_IMPORT_ROWS }); } catch (e) { fail(e.message); }
    if (rows.length < 2) fail('import: a header row and at least one row are expected.');
    const head = rows[0].map((h) => h.trim().toLowerCase());
    for (const need of ['appid', 'name']) if (!head.includes(need)) fail('import: the header needs a "' + need + '" column.');
    for (const h of head) if (h && !COLUMNS.includes(h)) fail('import: unknown column "' + plainText(h, 30) + '".');
    return rows.slice(1).map((r) => {
        const get = (k) => { const x = head.indexOf(k); return x < 0 || r[x] === undefined ? '' : r[x].trim(); };
        const o = { appid: get('appid'), name: get('name') };
        if (get('type') !== '') o.type = get('type');
        o.qty = get('qty');
        if (get('price') !== '') { o.price = get('price'); o.currency = get('currency'); o.priceSource = get('price_source'); if (get('price_date') !== '') o.priceDate = get('price_date'); }
        if (get('note') !== '') o.note = get('note');
        if (get('watched') !== '') o.watched = get('watched');
        return o;
    });
}

function jsonToInputs(text) {
    if (typeof text !== 'string') fail('import: text is expected.');
    if (Buffer.byteLength(text, 'utf8') > MAX_IMPORT_BYTES) fail('import: at most ' + MAX_IMPORT_BYTES + ' bytes.');
    let v; try { v = JSON.parse(text); } catch (e) { fail('import: this is not valid JSON.'); }
    if (!v || typeof v !== 'object' || v.format !== FORMAT || !Array.isArray(v.items)) fail('import: not a "' + FORMAT + '" file.');
    if (v.items.length > MAX_IMPORT_ROWS) fail('import: at most ' + MAX_IMPORT_ROWS + ' items.');
    return v.items.map((e, i) => {
        if (!e || typeof e !== 'object' || Array.isArray(e)) fail('import: item ' + (i + 1) + ' is not an object.');
        const o = { appid: e.appid, type: e.type, name: e.name, qty: e.qty, note: e.note, watched: e.watched };
        if (e.price && typeof e.price === 'object') { o.price = e.price.amount; o.currency = e.price.currency; o.priceSource = e.price.source; if (Number.isFinite(e.price.at)) o.priceDate = new Date(e.price.at).toISOString().slice(0, 10); }
        return o;
    });
}

// Applies parsed inputs to a copy. A bad row, or the same item twice in one file, refuses the whole file: the collection stays as it was.
function applyImport(items, inputs, now, source) {
    const next = Object.assign(Object.create(null), items);
    const seen = new Map(); const changes = [];
    let added = 0; let updated = 0;
    inputs.forEach((input, idx) => {
        try {
            const probe = upsert(null, { appid: input.appid, type: input.type, name: input.name }, now, source);
            if (seen.has(probe.key)) fail('this item appears twice (rows ' + seen.get(probe.key) + ' and ' + (idx + 2) + '): ' + probe.name);
            seen.set(probe.key, idx + 2);
            const before = next[probe.key] || null;
            const item = upsert(before, input, now, source);
            if (!before && Object.keys(next).length >= MAX_ITEMS) fail('At most ' + MAX_ITEMS + ' items.');
            if (before) updated++; else added++;
            if (!before || before.qty !== item.qty) changes.push(historyEntry(before, item, now, source));
            next[item.key] = item;
        } catch (e) { if (e instanceof InventoryError) fail('import: row ' + (idx + 2) + ': ' + e.message + ' (nothing was changed)'); throw e; }
    });
    return { items: next, changes, added, updated };
}

function exportCsv(items) {
    const lines = [COLUMNS.join(',')];
    for (const i of sorted(items)) lines.push([i.appid, i.type, redact(i.name), i.qty, i.price ? i.price.amount : '', i.price ? i.price.currency : '', i.price ? redact(i.price.source) : '', i.price ? new Date(i.price.at).toISOString().slice(0, 10) : '', redact(i.note), i.watched ? 'yes' : ''].map(csvCell).join(','));
    return lines.join('\n') + '\n';
}

function exportJson(items, meta) {
    return JSON.stringify(Object.assign({ format: FORMAT, unit: 'qty null means not known, not zero. Prices are the owner\'s own entries with a source and a date. Private identifiers are removed.' }, meta, {
        items: sorted(items).map((i) => ({ appid: i.appid, type: i.type, name: redact(i.name), qty: i.qty, qtySource: i.qtySource, qtyAt: i.qtyAt, price: i.price ? Object.assign({}, i.price, { source: redact(i.price.source) }) : null, note: redact(i.note), watched: i.watched }))
    }), null, 2) + '\n';
}
const sorted = (items) => Object.values(items).sort((a, b) => a.appid - b.appid || (a.key < b.key ? -1 : 1));

module.exports = { InventoryError, MAX_ITEMS, TYPES, FORMAT, redact, keyOf, upsert, duplicates, sameNameElsewhere, groups, estimate, historyEntry, csvToInputs, jsonToInputs, applyImport, exportCsv, exportJson, sorted };
