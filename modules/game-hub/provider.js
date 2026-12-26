/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// The parsers of the public store and news answers, copied from Store Explorer and News Watch on purpose: a module must not read another
// module's code, so that switching one of them off or changing it cannot break the Game Hub (spec 21.1). Covered by this module's own tests.
// Only two catalog endpoints are used: store.details and news.app. The module gives no address, no header, no port.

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

// A post links out only to pages on Steam's own hosts; anything else is shown as text without a link.
const LINK_HOSTS = Object.freeze(['store.steampowered.com', 'steamcommunity.com', 'www.steamcommunity.com']);


function steamLink(raw, appid) {
    try {
        const u = new URL(String(raw));
        if (u.protocol === 'https:' && !u.username && !u.password && !u.port && LINK_HOSTS.includes(u.hostname) && u.href.length <= 500) return u.href;
    } catch (err) { /* not a link */ }
    return null;
}

// -> { items, dropped }
function parseNews(body, appid) {
    let data;
    try { data = JSON.parse(body); } catch (err) { throw Object.assign(new Error('Steam answered something that is not JSON.'), { status: 502, code: 'BAD_FORMAT' }); }
    const news = isObject(data) ? data.appnews : null;
    if (!isObject(news)) throw Object.assign(new Error('The news answer has no "appnews" part (the format may have changed).'), { status: 502, code: 'BAD_FORMAT' });
    let list = news.newsitems;
    if (isObject(list) && Array.isArray(list.newsitem)) list = list.newsitem;
    if (!Array.isArray(list)) throw Object.assign(new Error('The news answer has no list of posts (the format may have changed).'), { status: 502, code: 'BAD_FORMAT' });
    const items = []; let dropped = 0;
    for (const raw of list.slice(0, 50)) {
        const gid = isObject(raw) && (typeof raw.gid === 'string' || Number.isFinite(raw.gid)) ? String(raw.gid) : null;
        const title = isObject(raw) ? plainText(raw.title, 200) : '';
        const seconds = isObject(raw) ? Number(raw.date) : NaN;
        if (!gid || !/^[A-Za-z0-9_-]{1,40}$/.test(gid) || !title || !Number.isFinite(seconds) || seconds <= 0) { dropped++; continue; }
        const external = raw.is_external_url === true;
        const link = external ? null : steamLink(raw.url, appid);
        let host = null;
        if (external) { try { host = new URL(String(raw.url)).hostname.slice(0, 80); } catch (err) { host = null; } }
        items.push({
            gid, appid, title,
            at: Math.round(seconds * 1000),
            feed: cleanLabel(raw.feedlabel, 40) || cleanLabel(raw.feedname, 40) || null,
            author: cleanLabel(raw.author, 60) || null,
            text: plainText(raw.contents, 500),
            // our own link is built for the store's news page when the post gives none we can trust
            link: link || ('https://store.steampowered.com/news/app/' + appid),
            external, externalHost: host
        });
    }
    return { items, dropped };
}

function createStoreProvider({ fetcher }) {
    return { async details(appid, { cc, lang }) { const out = await fetcher.get('store.details', { appids: appid, cc, l: lang }); return parseDetails(out.body, appid); } };
}
function createNewsProvider({ fetcher }) {
    return { async fetch(appid, count = 15) { const out = await fetcher.get('news.app', { appid, count }); return parseNews(out.body, appid); } };
}

module.exports = { COUNTRIES, LANGUAGES, TYPES, parseDetails, parseNews, createStoreProvider, createNewsProvider };
