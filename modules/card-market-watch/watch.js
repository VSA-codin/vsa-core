/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Spec 23.8, monitoring only: collections of watched cards, alerts that fire once per crossing, a daily summary that outlives the
// raw history, and a staleness rule. Pure functions; nothing here talks to Steam and nothing buys, sells or lists.

const MAX_COLLECTIONS = 10;
const MAX_DAYS = 365;
const MAX_ALERT_LOG = 50;
const dayOf = (t) => new Date(t).toISOString().slice(0, 10);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// ---- daily summary: [{ d, min, max, last, n }] oldest first, a reading without a price (no data) is not counted ----
function rollup(daily, t, lowest) {
    if (num(lowest) === null) return daily;
    const d = dayOf(t);
    const at = daily.findIndex((x) => x.d === d);
    if (at === -1) daily.push({ d, min: lowest, max: lowest, last: lowest, n: 1 });
    else { const x = daily[at]; x.min = Math.min(x.min, lowest); x.max = Math.max(x.max, lowest); x.last = lowest; x.n++; }
    daily.sort((a, b) => (a.d < b.d ? -1 : 1));
    return daily.length > MAX_DAYS ? daily.slice(-MAX_DAYS) : daily;
}
function cleanDaily(list) {
    const out = [];
    for (const x of Array.isArray(list) ? list.slice(-MAX_DAYS) : []) {
        if (x && typeof x.d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x.d) && [x.min, x.max, x.last].every((v) => num(v) !== null) && Number.isInteger(x.n) && x.n > 0 && x.min <= x.max) out.push({ d: x.d, min: x.min, max: x.max, last: x.last, n: x.n });
    }
    return out;
}

// ---- alerts: one alert when the price crosses the threshold, none while it stays across, re-armed when it leaves the threshold (and
// only on a fresh reading: a stale or failed one neither fires nor re-arms) ----
// state: { active: bool } (kept on the item). Returns { fire: bool, state }.
function alertStep(state, { hit, stale }) {
    const active = Boolean(state && state.active);
    if (stale) return { fire: false, state: { active } };
    if (hit && !active) return { fire: true, state: { active: true } };
    if (!hit && active) return { fire: false, state: { active: false } };
    return { fire: false, state: { active } };
}
function pushAlert(log, entry) { const next = log.concat([entry]); return next.length > MAX_ALERT_LOG ? next.slice(-MAX_ALERT_LOG) : next; }

// ---- collections: a named set of cards (by item id). Unknown ids are refused; a collection of cards of one game is a "set". ----
function cleanCollection(input, knownIds) {
    const bad = (m) => { throw Object.assign(new Error(m), { status: 400 }); };
    if (!input || typeof input !== 'object' || Array.isArray(input)) bad('a collection must be an object.');
    const extra = Object.keys(input).filter((k) => !['name', 'cardIds'].includes(k));
    if (extra.length) bad('unknown field "' + extra[0].slice(0, 20) + '".');
    if (typeof input.name !== 'string') bad('name must be text.');
    const name = input.name.replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!name || name.length > 40) bad('name must be 1 to 40 characters.');
    if (!Array.isArray(input.cardIds) || input.cardIds.length < 1 || input.cardIds.length > 20) bad('give 1 to 20 cards.');
    const ids = [...new Set(input.cardIds)];
    if (ids.some((id) => typeof id !== 'string' || !knownIds.has(id))) bad('a card in the collection is not on your list.');
    return { name, cardIds: ids };
}

// One collection as the page shows it. presented: the `present()` objects. Prices are added only when every card has the same currency.
function summarise(collection, presented) {
    const cards = collection.cardIds.map((id) => presented.find((p) => p.id === id)).filter(Boolean);
    const currencies = [...new Set(cards.map((c) => c.currency))];
    const priced = cards.filter((c) => c.last);
    const sameCurrency = currencies.length === 1;
    return {
        id: collection.id, name: collection.name, cards: cards.length, missing: collection.cardIds.length - cards.length,
        games: [...new Set(cards.map((c) => c.appid))].length, isSet: [...new Set(cards.map((c) => c.appid))].length === 1,
        stale: cards.filter((c) => c.stale).length, alerts: cards.filter((c) => c.alert).length, withoutPrice: cards.length - priced.length,
        total: sameCurrency && priced.length ? Math.round(priced.reduce((s, c) => s + c.last.lowest, 0) * 100) / 100 : null,
        totalNote: !sameCurrency ? 'cards in different currencies are not added up' : (priced.length < cards.length ? 'only ' + priced.length + ' of ' + cards.length + ' cards have a price' : null),
        currency: sameCurrency ? cards[0].currency : null
    };
}

// cards grouped by game (set grouping) without needing a saved collection
function groupByGame(presented) {
    const by = new Map();
    for (const p of presented) { if (!by.has(p.appid)) by.set(p.appid, { appid: p.appid, game: p.game, cardIds: [] }); by.get(p.appid).cardIds.push(p.id); }
    return [...by.values()];
}

module.exports = { MAX_COLLECTIONS, MAX_DAYS, MAX_ALERT_LOG, rollup, cleanDaily, alertStep, pushAlert, cleanCollection, summarise, groupByGame, dayOf };
