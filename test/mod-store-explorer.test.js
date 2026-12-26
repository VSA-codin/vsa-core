/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const { describe } = require('../src/network-broker');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { validate } = require('../src/config');
const { create } = require('../modules/steam-store-explorer/server');
const provider = require('../modules/steam-store-explorer/provider');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-store-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const fresh = () => fs.mkdtempSync(path.join(tmp, 'd-'));

const SEARCH = JSON.stringify({ total: 2, items: [
    { type: 'app', id: 400, name: 'Portal', price: { currency: 'USD', initial: 999, final: 999 }, tiny_image: 'https://evil.example/x.jpg' },
    { type: 'app', id: 620, name: 'Portal 2' }, { id: 'abc', name: 'broken' }, { id: 5 }] });
const DETAILS = (id) => JSON.stringify({ [id]: { success: true, data: { type: 'game', name: 'Portal', steam_appid: id, is_free: false, short_description: '<img src=x onerror=alert(1)>A <b>puzzle</b> game',
    genres: [{ id: '1', description: 'Action' }], developers: ['Valve'], publishers: ['Valve'], release_date: { coming_soon: false, date: '10 Oct, 2007' },
    price_overview: { currency: 'USD', initial: 999, final: 499, discount_percent: 50, final_formatted: '$4.99' }, categories: [{ id: 22, description: 'Steam Achievements' }, { id: 29, description: 'Steam Trading Cards' }] } } });

function harness(handler, dir = fresh(), clock = { t: 1700000000000 }) {
    const calls = [];
    const fetcher = { get: async (endpoint, params) => { const url = describe(endpoint, params); calls.push(url); return handler(url, calls.length); }, blockedUntil: () => 0 };
    const mod = create({ moduleData: dir, deps: { fetcher, now: () => clock.t } });
    return { mod, calls, clock, dir, call: (route, body, method = 'POST') => mod.handle({ method, route, body }) };
}

test('provider: search and details are read into plain, safe objects (markup removed, foreign image links ignored)', () => {
    const s = provider.parseSearch(SEARCH);
    assert.deepStrictEqual(s.results.map((r) => [r.appid, r.name]), [[400, 'Portal'], [620, 'Portal 2']]);
    assert.strictEqual(s.dropped, 2);
    assert.strictEqual(JSON.stringify(s).includes('evil.example'), false);
    const d = provider.parseDetails(DETAILS(400), 400);
    assert.strictEqual(d.description, 'A puzzle game');
    assert.strictEqual(d.price.final, 499);
    assert.strictEqual(d.tradingCardsListed, true);
    assert.strictEqual(d.storeUrl, 'https://store.steampowered.com/app/400/');
    assert.strictEqual(provider.parseDetails(JSON.stringify({ 400: { success: false } }), 400), null);
    assert.throws(() => provider.parseDetails('<html>', 400), (e) => e.code === 'BAD_FORMAT');
    assert.throws(() => provider.parseDetails(JSON.stringify({ 5: {} }), 400), (e) => e.code === 'BAD_FORMAT');
    assert.throws(() => provider.parseSearch('{"items": 4}'), (e) => e.code === 'BAD_FORMAT');
    const free = provider.parseDetails(JSON.stringify({ 10: { success: true, data: { name: 'Free', is_free: true } } }), 10);
    assert.strictEqual(free.price, null);
    assert.strictEqual(free.tradingCardsListed, null, 'unknown, not false');
});

test('provider: URLs are built from validated parts only', () => {
    assert.strictEqual(describe('store.search', { term: 'a b&c=d', cc: 'us', l: 'english' }), 'https://store.steampowered.com/api/storesearch/?term=a%20b%26c%3Dd&cc=us&l=english');
    assert.strictEqual(describe('store.details', { appids: 730, cc: 'pl', l: 'polish' }), 'https://store.steampowered.com/api/appdetails?appids=730&cc=pl&l=polish');
    assert.strictEqual(provider.buildSearchUrl, undefined);
});

test('search by name and by AppID; input is validated; no URL input exists', async () => {
    const h = harness((url) => ({ status: 200, body: url.includes('storesearch') ? SEARCH : DETAILS(400) }));
    const by = await h.call('search', { term: 'portal' });
    assert.strictEqual(by.mode, 'name');
    assert.strictEqual(by.results.length, 2);
    const id = await h.call('search', { term: '400' });
    assert.strictEqual(id.mode, 'appid');
    assert.strictEqual(id.app.name, 'Portal');
    for (const bad of ['', 'a', 'x'.repeat(61)]) await assert.rejects(() => h.call('search', { term: bad }), (e) => e.status === 400);
    await assert.rejects(() => h.call('details', { appid: 'https://evil.example' }), (e) => e.status === 400);
    await assert.rejects(() => h.call('details', { appid: -1 }), (e) => e.status === 400);
    assert.ok(h.calls.every((u) => u.startsWith('https://store.steampowered.com/')));
    assert.strictEqual(h.call('state', {}, 'GET') instanceof Promise, true);
});

test('cache: a second search inside the time limit sends nothing; after it the store is asked again', async () => {
    const h = harness((url) => ({ status: 200, body: SEARCH }));
    await h.call('search', { term: 'Portal' });
    await h.call('search', { term: 'portal' });
    assert.strictEqual(h.calls.length, 1);
    h.clock.t += 5 * 3600000;
    await h.call('search', { term: 'portal' });
    assert.strictEqual(h.calls.length, 1, 'still fresh after 5 hours');
    h.clock.t += 2 * 3600000;
    await h.call('search', { term: 'portal' });
    assert.strictEqual(h.calls.length, 2);
    // the cache survives a restart
    const again = harness(() => { throw new Error('should not be called'); }, h.dir, h.clock);
    h.clock.t += 1000;
    const out = await again.call('search', { term: 'portal' });
    assert.strictEqual(again.calls.length, 0);
    assert.strictEqual(out.cached, true);
});

test('when the store fails, saved data is shown with its date; without saved data the error is reported; the panel is not blocked', async () => {
    let fail = false;
    const h = harness(() => { if (fail) throw Object.assign(new Error('Steam asked to slow down'), { status: 429, code: 'RATE_LIMITED', retryAt: 99 }); return { status: 200, body: SEARCH }; });
    await h.call('search', { term: 'portal' });
    fail = true;
    h.clock.t += 8 * 3600000;
    const stale = await h.call('search', { term: 'portal' });
    assert.strictEqual(stale.stale, true);
    assert.strictEqual(stale.results.length, 2);
    assert.match(stale.error, /slow down/);
    await assert.rejects(() => h.call('search', { term: 'something else' }), (e) => e.status === 429);
    const broken = harness(() => ({ status: 200, body: 'not json' }));
    await assert.rejects(() => broken.call('search', { term: 'portal' }), (e) => e.status === 502);
    assert.ok((await broken.call('state', {}, 'GET')).favorites.length === 0);
});

test('my AppIDs: add, tag, remove, limits, restart, and the export contains only AppIDs and passes config validation', async () => {
    const h = harness(() => ({ status: 200, body: SEARCH }));
    await h.call('favorite', { appid: 400, name: 'Portal', tags: ['rotation'] });
    await h.call('favorite', { appid: '620', name: 'Portal 2', tags: ['rotation', 'cards'] });
    await h.call('favorite', { appid: 730, name: '=HYPERLINK("x")', tags: ['do-not-run'] });
    await assert.rejects(() => h.call('favorite', { appid: 5, tags: ['bogus'] }), (e) => e.status === 400);
    await assert.rejects(() => h.call('favorite', { appid: 0 }), (e) => e.status === 400);
    const out = await h.call('export', { format: 'json' });
    const cfg = JSON.parse(out.text);
    assert.deepStrictEqual(cfg, { idle: { mode: 'selected', selectedApps: [400, 620], excludeApps: [730] } });
    assert.doesNotThrow(() => validate(cfg));
    const csv = (await h.call('export', { format: 'csv' })).text;
    assert.match(csv, /^appid,name,tags\n/);
    assert.ok(csv.includes('"\'=HYPERLINK(""x"")"'), 'a spreadsheet formula is neutralised');
    const again = harness(() => ({ status: 200, body: SEARCH }), h.dir, h.clock);
    assert.strictEqual((await again.call('state', {}, 'GET')).favorites.length, 3);
    await h.call('favorite/delete', { appid: 730 });
    await assert.rejects(() => h.call('favorite/delete', { appid: 730 }), (e) => e.status === 404);
    for (let i = 1000; i < 1000 + 500; i++) { try { await h.call('favorite', { appid: i }); } catch (e) { assert.strictEqual(e.status, 409); break; } }
    assert.strictEqual((await h.call('state', {}, 'GET')).favorites.length, 500);
});

test('damaged files are set aside; settings are checked', async () => {
    const dir = fresh();
    fs.writeFileSync(path.join(dir, 'my-appids.json'), '{"favorites": [');
    fs.writeFileSync(path.join(dir, 'cache.json'), 'garbage');
    const h = harness(() => ({ status: 200, body: SEARCH }), dir);
    const state = await h.call('state', {}, 'GET');
    assert.strictEqual(state.damaged, true);
    assert.deepStrictEqual(state.favorites, []);
    assert.strictEqual((await h.call('search', { term: 'portal' })).results.length, 2);
    await h.call('settings', { cc: 'pl', lang: 'polish' });
    assert.ok(h.calls.length === 1);
    await assert.rejects(() => h.call('settings', { cc: 'xx', lang: 'polish' }), (e) => e.status === 400);
    assert.ok((await h.call('search', { term: 'portal' })).fetchedAt, 'a different country is a different cache entry');
    assert.strictEqual(h.calls.length, 2);
    assert.match(h.calls[1], /cc=pl&l=polish/);
});

test('the source check reports what was received (one request)', async () => {
    const h = harness(() => ({ status: 200, body: SEARCH }));
    const ok = await h.call('check', {});
    assert.strictEqual(ok.ok, true);
    assert.strictEqual(ok.items, 2);
    const bad = harness(() => ({ status: 200, body: '{"items": []}' }));
    assert.strictEqual((await bad.call('check', {})).ok, false);
    const down = harness(() => { throw new Error('offline'); });
    assert.strictEqual((await down.call('check', {})).ok, false);
});

test('23.6: collections, imported wishlist, deal rules judged from fresh readings only, history keeps region and currency, comparison, filters', async () => {
    const tools = require('../modules/steam-store-explorer/tools');
    let final = 499; let discount = 50;
    const h = harness((url) => ({ status: 200, body: DETAILS(Number(/appids=(\d+)/.exec(url)[1])).replace('"final":499', '"final":' + final).replace('"discount_percent":50', '"discount_percent":' + discount) }));
    // untrusted input
    const bad = (route, body) => assert.rejects(() => h.call(route, body), (e) => e.status === 400);
    await bad('collection', { collection: { name: '', appids: [1] } });
    await bad('collection', { collection: { name: 'x', appids: ['1'] } });
    await bad('collection', { collection: { name: 'x', appids: [1], url: 'http://x' } });
    await bad('deal', { rule: { appid: 400 } });
    await bad('deal', { rule: { appid: 400, targetFinal: 9.99 } });
    await bad('deal', { rule: { appid: 400, minDiscount: 0 } });
    await bad('wishlist/import', { text: 'x'.repeat(70000) });
    // wishlist: only numbers are taken, the rest is reported
    const imp = await h.call('wishlist/import', { text: '400\n620, abc 400 -5 99999999999' });
    assert.deepStrictEqual([imp.count, imp.imported, imp.rejectedCount], [2, 2, 3]);
    assert.deepStrictEqual(tools.parseWishlist('[1, 2, "3", {"a":1}]').ids, [1, 2, 3]);
    assert.strictEqual((await h.call('wishlist/import', { text: '[1]', replace: true })).count, 1);
    await h.call('wishlist/import', { text: '400 620' });
    // collections
    const c = await h.call('collection', { collection: { name: 'Puzzle', appids: [400, 620, 400] } });
    assert.deepStrictEqual(c.collections[0].appids, [400, 620]);
    // deal watch
    await h.call('deal', { rule: { appid: 400, targetFinal: 500 } });
    assert.strictEqual((await h.call('deals', {})).rules[0].state.hit, false, 'nothing read yet: no deal');
    const checked = await h.call('deals/check', {});
    assert.strictEqual(checked.rules[0].state.hit, true); assert.match(checked.rules[0].state.reason, /price/);
    assert.strictEqual(checked.rules[0].last.cc, 'us'); assert.strictEqual(checked.rules[0].last.currency, 'USD');
    assert.match((await h.call('deals', {})).source, /unofficial/);
    h.clock.t += 3 * 24 * 3600000;                                        // an old reading never reports a deal
    assert.strictEqual((await h.call('deals', {})).rules[0].state.hit, false);
    assert.strictEqual((await h.call('deals', {})).rules[0].state.stale, true);
    // history is change-only
    h.clock.t += 1000; await h.call('deals/check', {});                   // same price: no new line
    assert.strictEqual((await h.call('history', { appid: 400 })).observations.length, 1);
    final = 299; h.clock.t += 7 * 3600000; await h.call('deals/check', {});
    const hist = (await h.call('history', { appid: 400 })).observations;
    assert.deepStrictEqual(hist.map((o) => o.final), [499, 299]);
    // region change: the rule stays in its region and is skipped, not judged against another region's price
    await h.call('settings', { cc: 'pl', lang: 'english' });
    const other = await h.call('deals/check', {});
    assert.match(other.results[0].skipped, /region differs/);
    assert.strictEqual(other.rules[0].regionMatches, false);
    assert.strictEqual(other.rules[0].state.hit, true, 'judged from the US reading the rule was made for, never from a PL price');
    await h.call('settings', { cc: 'us', lang: 'english' });
    // comparison and filters
    const cmp = await h.call('compare', { appids: [400, 620] });
    assert.strictEqual(cmp.columns.length, 2); assert.match(cmp.note, /same region/);
    await bad('compare', { appids: [400] });
    assert.strictEqual((await h.call('list', { filter: { inWishlist: true } })).items.length, 3, 'the replaced list [1] plus 400 and 620');
    assert.strictEqual((await h.call('list', { filter: { collectionId: c.collections[0].id, onSale: true } })).items.map((i) => i.appid).join(), '400');
    await bad('list', { filter: { onSale: 'yes' } });
    await bad('list', { filter: { sql: 1 } });
    // survives a restart; deleting works
    const again = harness(() => ({ status: 200, body: DETAILS(400) }), h.dir, h.clock);
    assert.strictEqual((await again.call('deals', {})).rules.length, 1);
    await again.call('deal/delete', { appid: 400 });
    await assert.rejects(() => again.call('deal/delete', { appid: 400 }), (e) => e.status === 404);
});
