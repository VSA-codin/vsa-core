/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// The "newsProvider" adapter: the only code that knows the answer of Steam's public news service. The module and the page see plain items.
//
//   GET https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=<id>&count=<n>&maxlength=<n>&format=json
//   documented parameters (Steamworks Web API reference): appid, maxlength, enddate, count, feeds
//   answer: { appnews: { appid, newsitems: [ { gid, title, url, is_external_url, author, contents, feedlabel, date, feedname, feed_type, appid } ], count } }
//
// UNVERIFIED AGAINST THE LIVE SERVICE: the parameters come from the public reference; the field names of the answer are the ones this
// service has long used, but the answer was not fetched while writing this. Every field is optional here, "newsitems" may be a list or an
// object holding a list, and an item without a usable id, title or date is dropped and counted. The "Check the source" button of the page
// shows what really came back.

const { plainText, cleanLabel, parseAppId } = require('../_shared/text');

// A post links out only to pages on Steam's own hosts; anything else is shown as text without a link.
const LINK_HOSTS = Object.freeze(['store.steampowered.com', 'steamcommunity.com', 'www.steamcommunity.com']);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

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

function createProvider({ fetcher }) {
    return { async fetch(appid, count = 15) { const out = await fetcher.get('news.app', { appid, count }); return parseNews(out.body, appid); } };
}

module.exports = { LINK_HOSTS, createProvider, parseNews, steamLink };
