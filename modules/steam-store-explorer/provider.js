/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// The one place that knows what the public Steam Store answers look like (the "storeProvider" adapter). The rest of the module only sees
// the plain objects returned here, so the source can be replaced without touching the page.
//
// UNVERIFIED AGAINST THE LIVE SERVICE: written from public descriptions of these two unofficial endpoints, not fetched while writing.
//   search:  GET https://store.steampowered.com/api/storesearch/?term=<text>&cc=<country>&l=<language>
//            { total, items: [ { type, id, name, price?: { currency, initial, final }, ... } ] }
//   details: GET https://store.steampowered.com/api/appdetails?appids=<id>&cc=<country>&l=<language>
//            { "<id>": { success, data: { type, name, steam_appid, is_free, short_description, developers[], publishers[],
//                         genres: [ { description } ], release_date: { coming_soon, date }, price_overview: { currency, initial, final,
//                         discount_percent, final_formatted }, categories: [ { description } ] } } }
// Both are undocumented and may change or answer differently; every field is optional here and a missing one becomes null, never a guess.
// The panel's "Check the source" button reports what was actually received.

const { plainText, cleanLabel, parseAppId } = require('../_shared/text');

const COUNTRIES = Object.freeze(['us', 'gb', 'de', 'fr', 'es', 'it', 'pl', 'nl', 'se', 'no', 'dk', 'fi', 'cz', 'br', 'ca', 'au', 'jp', 'kr', 'tr', 'ua']);
const LANGUAGES = Object.freeze(['english', 'polish', 'german', 'french', 'spanish', 'russian']);
const TYPES = Object.freeze(['game', 'dlc', 'demo', 'music', 'tool', 'application', 'video', 'advertising', 'mod', 'series', 'hardware']);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, max) => (typeof v === 'string' ? plainText(v, max) : null);
const list = (v, max, each) => (Array.isArray(v) ? v.slice(0, max).map(each).filter((x) => typeof x === 'string' && x) : []);

function price(p) {
    if (!isObject(p)) return null;
    const final = Number.isFinite(p.final) && p.final >= 0 ? Math.round(p.final) : null;
    const initial = Number.isFinite(p.initial) && p.initial >= 0 ? Math.round(p.initial) : null;
    const currency = typeof p.currency === 'string' && /^[A-Z]{3}$/.test(p.currency) ? p.currency : null;
    if (final === null || !currency) return null;
    const formatted = typeof p.final_formatted === 'string' && p.final_formatted.length <= 30 ? plainText(p.final_formatted, 30) : null;
    return { currency, final, initial, discountPercent: Number.isInteger(p.discount_percent) && p.discount_percent >= 0 && p.discount_percent <= 100 ? p.discount_percent : 0, formatted };
}

function storeUrl(appid) { return 'https://store.steampowered.com/app/' + appid + '/'; }

// -> { results: [{ appid, name, type, price }], dropped }
function parseSearch(body) {
    let data;
    try { data = JSON.parse(body); } catch (err) { throw Object.assign(new Error('The store answered something that is not JSON.'), { status: 502, code: 'BAD_FORMAT' }); }
    if (!isObject(data) || !Array.isArray(data.items)) throw Object.assign(new Error('The store answer has no list of results (the format may have changed).'), { status: 502, code: 'BAD_FORMAT' });
    const results = [];
    let dropped = 0;
    for (const item of data.items.slice(0, 50)) {
        const appid = isObject(item) ? parseAppId(item.id) : null;
        const name = isObject(item) ? str(item.name, 120) : null;
        if (appid === null || !name) { dropped++; continue; }
        results.push({ appid, name, type: isObject(item) && TYPES.includes(item.type) ? item.type : (item && item.type === 'app' ? 'game' : null), price: price(item.price) });
    }
    return { results, dropped };
}

// -> details object, or null when Steam says there is no such app (success: false). Throws on a shape that cannot be read.
function parseDetails(body, appid) {
    let data;
    try { data = JSON.parse(body); } catch (err) { throw Object.assign(new Error('The store answered something that is not JSON.'), { status: 502, code: 'BAD_FORMAT' }); }
    if (!isObject(data)) throw Object.assign(new Error('The store answer has an unexpected format.'), { status: 502, code: 'BAD_FORMAT' });
    const entry = data[String(appid)];
    if (!isObject(entry)) throw Object.assign(new Error('The store answer does not mention this AppID (the format may have changed).'), { status: 502, code: 'BAD_FORMAT' });
    if (entry.success !== true || !isObject(entry.data)) return null;
    const d = entry.data;
    const name = str(d.name, 120);
    if (!name) throw Object.assign(new Error('The store answer has no name for this app.'), { status: 502, code: 'BAD_FORMAT' });
    const categories = list(d.categories, 60, (c) => (isObject(c) ? str(c.description, 60) : null));
    const rel = isObject(d.release_date) ? d.release_date : {};
    return {
        appid,
        name,
        type: TYPES.includes(d.type) ? d.type : null,
        isFree: typeof d.is_free === 'boolean' ? d.is_free : null,
        description: str(d.short_description, 400),
        releaseDate: str(rel.date, 40) || null,
        comingSoon: typeof rel.coming_soon === 'boolean' ? rel.coming_soon : null,
        genres: list(d.genres, 12, (g) => (isObject(g) ? str(g.description, 40) : null)),
        developers: list(d.developers, 6, (x) => str(x, 80)),
        publishers: list(d.publishers, 6, (x) => str(x, 80)),
        price: price(d.price_overview),
        // A category printed on the store page, NOT a statement about drops left on any account.
        tradingCardsListed: categories.length ? categories.some((c) => /trading cards/i.test(c)) : null,
        storeUrl: storeUrl(appid)
    };
}

function createProvider({ fetcher }) {
    return {
        async search(term, { cc, lang }) {
            const out = await fetcher.get('store.search', { term, cc, l: lang });
            return parseSearch(out.body);
        },
        async details(appid, { cc, lang }) {
            const out = await fetcher.get('store.details', { appids: appid, cc, l: lang });
            return parseDetails(out.body, appid);
        }
    };
}

module.exports = { COUNTRIES, LANGUAGES, createProvider, parseSearch, parseDetails, storeUrl };
