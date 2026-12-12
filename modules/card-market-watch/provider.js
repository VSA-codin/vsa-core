/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// The "marketProvider" adapter: the only code that knows the answer of the public Steam Community Market price overview.
//
//   GET https://steamcommunity.com/market/priceoverview/?appid=<id>&currency=<code>&market_hash_name=<name>
//   answer (as described by community documentation): { success: true, lowest_price: "$1.23", median_price: "$1.20", volume: "1,234" }
//
// EXPERIMENTAL AND UNVERIFIED: this is an unofficial endpoint. Steam publishes no documentation, limits or terms for it, and the answer
// was not fetched while writing this. It may change, refuse or limit requests at any time. Nothing here uses a cookie, token or account;
// the module only reads, never buys, sells or trades. The "Check the source" button shows what really comes back.
//
// Currency codes are Steam's numeric codes. The list is small on purpose: a code that is not here is not offered.

const { cleanLabel } = require('../_shared/text');

// code -> [ISO name, number of decimals]
const CURRENCIES = Object.freeze({ 1: ['USD', 2], 2: ['GBP', 2], 3: ['EUR', 2], 4: ['CHF', 2], 5: ['RUB', 2], 6: ['PLN', 2], 7: ['BRL', 2], 8: ['JPY', 0], 9: ['NOK', 2], 17: ['TRY', 2], 18: ['UAH', 0], 20: ['CAD', 2], 21: ['AUD', 2], 23: ['CNY', 2] });

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function parseCurrency(value) {
    const n = typeof value === 'number' ? value : (typeof value === 'string' && /^\d{1,3}$/.test(value.trim()) ? Number(value.trim()) : NaN);
    return Number.isInteger(n) && Object.prototype.hasOwnProperty.call(CURRENCIES, n) ? n : null;
}

// The exact market name: what Steam shows, e.g. "440-Some Card" or "Some Card (Foil)". No control characters, no line breaks.
function parseMarketName(value) {
    if (typeof value !== 'string') return null;
    const s = value.trim();
    if (s.length < 1 || s.length > 200 || /[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/.test(s)) return null;
    return s;
}

// "$1,234.56", "12,34€", "1 234,56 zł", "¥ 1,200", "1.234,5 pуб." -> number or null. The last separator is the decimal one when it is
// followed by 1-2 digits (or 3 digits for a currency without decimals it is a thousands mark); anything unclear gives null, never a guess.
function parsePrice(text, decimals = 2) {
    if (typeof text !== 'string') return null;
    const m = text.replace(/[\s  ]/g, '').match(/\d[\d.,']*/);
    if (!m) return null;
    const raw = m[0].replace(/'/g, '');
    const lastSep = Math.max(raw.lastIndexOf('.'), raw.lastIndexOf(','));
    let intPart = raw; let frac = '';
    if (lastSep >= 0) {
        const tail = raw.slice(lastSep + 1);
        const others = raw.slice(0, lastSep).replace(/[.,]/g, '');
        if (tail.length === 3 || decimals === 0) { intPart = raw.replace(/[.,]/g, ''); frac = ''; }
        else if (tail.length >= 1 && tail.length <= 2) { intPart = others; frac = tail; }
        else return null;
    }
    if (!/^\d{1,9}$/.test(intPart) || !/^\d{0,2}$/.test(frac)) return null;
    const n = Number(intPart + (frac ? '.' + frac : ''));
    return Number.isFinite(n) ? n : null;
}

function parseVolume(text) {
    if (typeof text === 'number') return Number.isSafeInteger(text) && text >= 0 ? text : null;
    if (typeof text !== 'string') return null;
    const s = text.replace(/[,.\s  ]/g, '');
    return /^\d{1,9}$/.test(s) ? Number(s) : null;
}

// -> { noData: true } when Steam says there is no price, else { lowestText, lowest, medianText, median, volume }
// "no data" is a result of its own: it is never turned into a price of 0.
function parseOverview(body, currency) {
    let data;
    try { data = JSON.parse(body); } catch (err) { throw Object.assign(new Error('Steam answered something that is not JSON.'), { status: 502, code: 'BAD_FORMAT' }); }
    if (!isObject(data) || typeof data.success !== 'boolean') throw Object.assign(new Error('The price answer has no "success" field (the format may have changed).'), { status: 502, code: 'BAD_FORMAT' });
    const decimals = CURRENCIES[currency] ? CURRENCIES[currency][1] : 2;
    const text = (v) => (typeof v === 'string' ? cleanLabel(v, 40) : '');
    const lowestText = text(data.lowest_price);
    if (!data.success || !lowestText) return { noData: true };
    const medianText = text(data.median_price);
    return { noData: false, lowestText, lowest: parsePrice(lowestText, decimals), medianText: medianText || null, median: medianText ? parsePrice(medianText, decimals) : null, volume: parseVolume(data.volume) };
}

function createProvider({ fetcher }) {
    return { async fetch(appid, currency, name) { const out = await fetcher.get('market.priceoverview', { appid, currency, market_hash_name: name }); return parseOverview(out.body, currency); } };
}

module.exports = { CURRENCIES, parseCurrency, parseMarketName, parsePrice, parseVolume, parseOverview, createProvider };
