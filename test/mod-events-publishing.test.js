/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Three bundled modules tell Core's event bus about public facts they saw (spec 24.1). The call is best effort: a missing grant or a refused event never breaks the module.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const news = require('../modules/steam-news-watch/server');
const market = require('../modules/card-market-watch/server');
const hub = require('../modules/game-hub/server');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-evpub-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const dir = () => fs.mkdtempSync(path.join(tmp, 'd-'));
const T = { t: 1_800_100_000_000 };
const timers = { setInterval: () => 'I', setTimeout: () => 'T', clearInterval: () => {}, clearTimeout: () => {} };
const recorder = (mode = 'ok') => { const seen = []; return { seen, publish: (type, data) => { seen.push([type, data]); if (mode === 'throw') throw new Error('refused'); if (mode === 'reject') return Promise.reject(new Error('denied')); return { eventId: 'x' }; } }; };
const post = (gid) => ({ gid, title: 'Post ' + gid, url: 'https://steamcommunity.com/games/440/announcements/detail/' + gid, is_external_url: false, author: 'dev', contents: 'Body', feedlabel: 'News', date: 1_800_000_000 + Number(gid), feedname: 'f' });

test('News Watch publishes steam.news.item.detected only when a refresh brought a NEW post, with the AppID only', async () => {
    const ev = recorder(); let items = [post('1')];
    const fetcher = { get: async () => ({ status: 200, body: JSON.stringify({ appnews: { appid: 440, newsitems: items, count: items.length } }) }), blockedUntil: () => 0 };
    const mod = news.create({ options: {}, moduleData: dir(), events: ev, deps: Object.assign({ fetcher, now: () => T.t }, timers) });
    await mod.handle({ method: 'POST', route: 'watch', body: { appid: '440', name: 'TF2' } });
    await mod.handle({ method: 'POST', route: 'refresh', body: {} });
    assert.deepStrictEqual(ev.seen, [['steam.news.item.detected', { appid: 440 }]]);
    T.t += 6 * 3600000; await mod.handle({ method: 'POST', route: 'refresh', body: {} }); assert.strictEqual(ev.seen.length, 1, 'nothing new, nothing published');
    items = [post('2'), post('1')]; T.t += 6 * 3600000; await mod.handle({ method: 'POST', route: 'refresh', body: {} }); assert.strictEqual(ev.seen.length, 2);
    mod.stop();
});

test('Card Market Watch publishes market.price.threshold.crossed once per crossing', async () => {
    const ev = recorder(); let price = '$2.00';
    const fetcher = { get: async () => ({ status: 200, body: JSON.stringify({ success: true, lowest_price: price, median_price: price, volume: '10' }) }), blockedUntil: () => 0 };
    const mod = market.create({ options: {}, moduleData: dir(), events: ev, deps: Object.assign({ fetcher, now: () => T.t }, timers) });
    const added = await mod.handle({ method: 'POST', route: 'add', body: { appid: 753, name: '440-Test Card', currency: 1, game: 'G' } });
    const id = (added.items || added.item ? (added.items || [added.item])[0] : null).id;
    await mod.handle({ method: 'POST', route: 'threshold', body: { id, dir: 'below', value: 1.5 } });
    await mod.handle({ method: 'POST', route: 'refresh', body: { id } }); assert.strictEqual(ev.seen.length, 0, 'price above the threshold');
    price = '$1.00'; T.t += 16 * 60000; await mod.handle({ method: 'POST', route: 'refresh', body: { id } });
    assert.deepStrictEqual(ev.seen, [['market.price.threshold.crossed', { appid: 753, direction: 'below' }]]);
    T.t += 16 * 60000; await mod.handle({ method: 'POST', route: 'refresh', body: { id } }); assert.strictEqual(ev.seen.length, 1, 'still below: no second event');
    mod.stop();
});

test('Game Hub publishes steam.game.metadata.updated after a successful store refresh, not after a failed one', async () => {
    const ev = recorder(); let fail = false;
    const storeProvider = { details: async (appid) => { if (fail) throw Object.assign(new Error('down'), { status: 502 }); return { appid, name: 'G', type: 'game', isFree: false, description: 'x', releaseDate: null, comingSoon: false, genres: [], developers: [], publishers: [], price: null, tradingCardsListed: null, storeUrl: 'https://store.steampowered.com/app/' + appid + '/' }; } };
    const mod = hub.create({ moduleData: dir(), events: ev, deps: { now: () => T.t, storeProvider, newsProvider: { fetch: async () => ({ items: [] }) } } });
    await mod.handle({ method: 'POST', route: 'add', body: { appid: 10 } });
    await mod.handle({ method: 'POST', route: 'refresh', body: { appid: 10 } }); assert.deepStrictEqual(ev.seen, [['steam.game.metadata.updated', { appid: 10 }]]);
    fail = true; await assert.rejects(mod.handle({ method: 'POST', route: 'refresh', body: { appid: 10 } })).catch(() => {}); assert.strictEqual(ev.seen.length, 1);
});

test('a bus that throws or a denied grant never breaks the module', async () => {
    for (const mode of ['throw', 'reject']) {
        const ev = recorder(mode);
        const storeProvider = { details: async (appid) => ({ appid, name: 'G', type: 'game', isFree: false, description: 'x', releaseDate: null, comingSoon: false, genres: [], developers: [], publishers: [], price: null, tradingCardsListed: null, storeUrl: 'https://store.steampowered.com/app/' + appid + '/' }) };
        const mod = hub.create({ moduleData: dir(), events: ev, deps: { now: () => T.t, storeProvider, newsProvider: { fetch: async () => ({ items: [] }) } } });
        await mod.handle({ method: 'POST', route: 'add', body: { appid: 10 } });
        const r = await mod.handle({ method: 'POST', route: 'refresh', body: { appid: 10 } }); assert.ok(r.game, mode); assert.strictEqual(ev.seen.length, 1);
    }
});
