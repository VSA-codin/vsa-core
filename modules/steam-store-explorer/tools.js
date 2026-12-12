/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Spec 23.6: collections, Deal Watch, an imported wishlist, filters, comparison and the history of observations. Pure functions.
// Every observation keeps its source, region (country code), currency and the time it was read. Prices are in the minor unit of the
// currency (cents) exactly as the store gives them; a missing price is null, never 0. Nothing here logs in or reads a Steam account:
// the wishlist is a list of AppIDs YOU paste (one per line, or a JSON list of numbers).

const MAX_COLLECTIONS = 10;
const MAX_PER_COLLECTION = 100;
const MAX_WATCH = 50;
const MAX_WISHLIST = 500;
const MAX_OBS = 100;
const SOURCE = 'store.steampowered.com (public appdetails, unofficial)';

const fail = (m) => { throw Object.assign(new Error(m), { status: 400 }); };
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const appidOk = (v) => Number.isInteger(v) && v > 0 && v <= 2147483647;
const cleanText = (v, max, where) => {
    if (typeof v !== 'string') fail(where + ' must be text.');
    const s = v.replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!s || s.length > max) fail(where + ' must be 1 to ' + max + ' characters.');
    return s;
};

function cleanCollection(input) {
    if (!isObj(input)) fail('a collection must be an object.');
    const extra = Object.keys(input).filter((k) => !['name', 'appids'].includes(k));
    if (extra.length) fail('unknown field "' + extra[0].slice(0, 20) + '".');
    const name = cleanText(input.name, 40, 'name');
    if (!Array.isArray(input.appids) || input.appids.length < 1 || input.appids.length > MAX_PER_COLLECTION || !input.appids.every(appidOk)) fail('give 1 to ' + MAX_PER_COLLECTION + ' AppIDs (whole numbers).');
    return { name, appids: [...new Set(input.appids)] };
}

// Deal rule: notify-in-panel when the price is at or below a target and/or the discount is at least a minimum. At least one must be set.
function cleanDealRule(input, { cc }) {
    if (!isObj(input)) fail('a rule must be an object.');
    const extra = Object.keys(input).filter((k) => !['appid', 'targetFinal', 'minDiscount'].includes(k));
    if (extra.length) fail('unknown field "' + extra[0].slice(0, 20) + '".');
    if (!appidOk(input.appid)) fail('appid must be a positive whole number.');
    const out = { appid: input.appid, cc, targetFinal: null, minDiscount: null };
    if (input.targetFinal !== undefined && input.targetFinal !== null) {
        if (!Number.isInteger(input.targetFinal) || input.targetFinal < 0 || input.targetFinal > 1e9) fail('targetFinal is a price in the smallest unit of the currency (for 9.99 write 999).');
        out.targetFinal = input.targetFinal;
    }
    if (input.minDiscount !== undefined && input.minDiscount !== null) {
        if (!Number.isInteger(input.minDiscount) || input.minDiscount < 1 || input.minDiscount > 100) fail('minDiscount must be a whole number from 1 to 100.');
        out.minDiscount = input.minDiscount;
    }
    if (out.targetFinal === null && out.minDiscount === null) fail('set a target price, a minimum discount, or both.');
    return out;
}

// text -> unique AppIDs. Accepts lines/commas/spaces of numbers or a JSON list of numbers; anything else is reported, never guessed.
function parseWishlist(text) {
    if (typeof text !== 'string') fail('nothing to import.');
    if (text.length > 64 * 1024) fail('the text is longer than 64 KB.');
    let parts;
    const t = text.trim();
    if (t.startsWith('[')) { try { parts = JSON.parse(t); } catch (e) { fail('this is not a valid JSON list.'); } if (!Array.isArray(parts)) fail('this is not a list.'); }
    else parts = t.split(/[\s,;]+/).filter(Boolean);
    const ids = []; const rejected = [];
    for (const p of parts.slice(0, 5000)) {
        const n = typeof p === 'number' ? p : (typeof p === 'string' && /^\d{1,10}$/.test(p) ? Number(p) : NaN);
        if (appidOk(n)) { if (!ids.includes(n)) ids.push(n); } else rejected.push(String(p).slice(0, 20));
    }
    return { ids, rejected: rejected.slice(0, 20), rejectedCount: rejected.length };
}

// ---- observations: appears in history only when something changed, newest last ----
function observe(history, { t, cc, app, fetchedAt }) {
    const p = app && app.price ? app.price : null;
    const rec = { t: fetchedAt || t, cc, source: SOURCE, currency: p ? p.currency : null, final: p ? p.final : null, initial: p ? p.initial : null, discount: p ? p.discountPercent : null, isFree: app ? app.isFree : null };
    const last = history.length ? history[history.length - 1] : null;
    if (last && last.cc === rec.cc && last.currency === rec.currency && last.final === rec.final && last.discount === rec.discount && last.isFree === rec.isFree) return { history, changed: false };
    const next = history.concat([rec]);
    return { history: next.length > MAX_OBS ? next.slice(-MAX_OBS) : next, changed: true };
}

// Deal state from the LAST observation of the same region. "stale" when the observation is older than `maxAgeMs`: a stale price never
// reports a deal. Returns { hit, reason, stale }.
function dealState(rule, obs, { now, maxAgeMs }) {
    if (!obs || obs.cc !== rule.cc || obs.final === null) return { hit: false, reason: 'no price in this region', stale: !obs };
    const stale = now - obs.t > maxAgeMs;
    if (stale) return { hit: false, reason: 'the last reading is old', stale: true };
    const price = rule.targetFinal !== null && obs.final <= rule.targetFinal;
    const disc = rule.minDiscount !== null && obs.discount !== null && obs.discount >= rule.minDiscount;
    return { hit: price || disc, reason: price && disc ? 'price and discount' : (price ? 'price at or below target' : (disc ? 'discount reached' : 'not yet')), stale: false };
}

// ---- comparison: rows of the same fields for 2 to 5 games, each with where the value came from ----
function compare(entries) {
    if (!Array.isArray(entries) || entries.length < 2 || entries.length > 5) fail('compare 2 to 5 games.');
    const money = (p) => (p ? (p.formatted || (p.final / 100).toFixed(2) + ' ' + p.currency) : null);
    return {
        columns: entries.map((e) => ({ appid: e.appid, name: e.app ? e.app.name : null, found: Boolean(e.app), fetchedAt: e.fetchedAt, stale: Boolean(e.stale) })),
        rows: [
            ['Price', (a) => money(a.price)], ['Discount (%)', (a) => (a.price ? a.price.discountPercent : null)], ['Free to play', (a) => a.isFree],
            ['Release date', (a) => a.releaseDate], ['Coming soon', (a) => a.comingSoon], ['Genres', (a) => (a.genres.length ? a.genres.join(', ') : null)],
            ['Developers', (a) => (a.developers.length ? a.developers.join(', ') : null)], ['Trading cards listed on the store page', (a) => a.tradingCardsListed]
        ].map(([label, get]) => ({ label, values: entries.map((e) => (e.app ? get(e.app) : null)) })),
        note: 'Source: ' + SOURCE + '. A value of null means the store did not give it, not that it is zero or false. Prices depend on the region and currency of the reading; compare only readings from the same region.'
    };
}

// Filters over the saved lists. item: { appid, name, tags, inWishlist, collections:[ids], last: observation|null }
function cleanListFilter(input) {
    if (input === undefined || input === null) return {};
    if (!isObj(input)) fail('a filter must be an object.');
    const allowed = ['tag', 'collectionId', 'onSale', 'free', 'inWishlist', 'text'];
    const extra = Object.keys(input).filter((k) => !allowed.includes(k));
    if (extra.length) fail('unknown field "' + extra[0].slice(0, 20) + '".');
    const out = {};
    for (const k of ['onSale', 'free', 'inWishlist']) if (input[k] !== undefined) { if (typeof input[k] !== 'boolean') fail(k + ' must be true or false.'); out[k] = input[k]; }
    for (const k of ['tag', 'collectionId']) if (input[k] !== undefined) { if (typeof input[k] !== 'string' || input[k].length > 40) fail(k + ' must be short text.'); out[k] = input[k]; }
    if (input.text !== undefined) out.text = cleanText(input.text, 60, 'text').toLowerCase();
    return out;
}
function applyListFilter(items, f) {
    return items.filter((i) => {
        if (f.tag !== undefined && !i.tags.includes(f.tag)) return false;
        if (f.collectionId !== undefined && !i.collections.includes(f.collectionId)) return false;
        if (f.inWishlist !== undefined && i.inWishlist !== f.inWishlist) return false;
        if (f.onSale !== undefined && Boolean(i.last && i.last.discount > 0) !== f.onSale) return false;
        if (f.free !== undefined && (i.last ? i.last.isFree === true : false) !== f.free) return false;
        if (f.text !== undefined && !String(i.name || '').toLowerCase().includes(f.text)) return false;
        return true;
    });
}

module.exports = { MAX_COLLECTIONS, MAX_PER_COLLECTION, MAX_WATCH, MAX_WISHLIST, MAX_OBS, SOURCE, cleanCollection, cleanDealRule, parseWishlist, observe, dealState, compare, cleanListFilter, applyListFilter };
