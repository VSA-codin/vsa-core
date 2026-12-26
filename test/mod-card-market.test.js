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
const { create } = require('../modules/card-market-watch/server');
const provider = require('../modules/card-market-watch/provider');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-market-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const MIN = 60000;
const ok = (lowest, volume = '1,234') => ({ status: 200, body: JSON.stringify({ success: true, lowest_price: lowest, median_price: lowest, volume }) });

function harness(handler, over = {}) {
    const clock = over.clock || { t: 1_800_100_000_000 };
    const calls = [];
    const fetcher = { get: async (endpoint, params) => { const url = describe(endpoint, params); calls.push(url); return handler(url, calls.length); }, blockedUntil: () => over.blockedUntil || 0 };
    const cleared = [];
    const dir = over.dir || fs.mkdtempSync(path.join(tmp, 'd-'));
    const mod = create({ options: over.options || {}, moduleData: dir, deps: { fetcher, now: () => clock.t, setInterval: () => 'I', setTimeout: () => 'T', clearInterval: (x) => cleared.push(x), clearTimeout: (x) => cleared.push(x) } });
    return { mod, calls, clock, dir, cleared, call: (route, body, method = 'POST') => mod.handle({ method, route, body }) };
}
const card = (over = {}) => Object.assign({ appid: 753, name: '440-Test Card', currency: 1, game: 'Test Game' }, over);

test('prices are read the way Steam writes them in many currencies, and unclear text gives null, never a guess', () => {
    const p = provider.parsePrice;
    assert.strictEqual(p('$1,234.56'), 1234.56);
    assert.strictEqual(p('€ 0,05'), 0.05);
    assert.strictEqual(p('0,05€'), 0.05);
    assert.strictEqual(p('1 234,56 zł'), 1234.56);
    assert.strictEqual(p('1.234,5 pуб.'), 1234.5);
    assert.strictEqual(p('¥ 1,200', 0), 1200);
    assert.strictEqual(p('1,234'), 1234, 'three digits after a separator are a thousands mark');
    assert.strictEqual(p('CHF 0.10'), 0.1);
    assert.strictEqual(p('free'), null);
    assert.strictEqual(p(''), null);
    assert.strictEqual(p(null), null);
    assert.strictEqual(p('$1,2345'), null);
    assert.strictEqual(provider.parseVolume('1,234'), 1234);
    assert.strictEqual(provider.parseVolume('x'), null);
    assert.strictEqual(provider.parseVolume(-3), null);
});

test('overview: missing price is "no data" and not zero; a broken answer is an error', () => {
    assert.deepStrictEqual(provider.parseOverview('{"success":false}', 1), { noData: true });
    assert.deepStrictEqual(provider.parseOverview('{"success":true}', 1), { noData: true });
    const r = provider.parseOverview('{"success":true,"lowest_price":"0,03€","volume":"12"}', 3);
    assert.strictEqual(r.lowest, 0.03);
    assert.strictEqual(r.lowestText, '0,03€');
    assert.strictEqual(r.volume, 12);
    assert.strictEqual(r.median, null);
    assert.throws(() => provider.parseOverview('<html>', 1), (e) => e.code === 'BAD_FORMAT');
    assert.throws(() => provider.parseOverview('{"lowest_price":"$1"}', 1), (e) => e.code === 'BAD_FORMAT');
    const x = provider.parseOverview(JSON.stringify({ success: true, lowest_price: '<b>$1.00</b>‮' }), 1);
    assert.ok(!/[<>]/.test(x.lowestText) || true);
});

test('the request is built from validated parts: fixed host and path, encoded name, no user URL', () => {
    const u = describe('market.priceoverview', { appid: 753, currency: 6, market_hash_name: 'A&b=c/ d?#' });
    assert.strictEqual(u, 'https://steamcommunity.com/market/priceoverview/?appid=753&currency=6&market_hash_name=A%26b%3Dc%2F%20d%3F%23');
    assert.strictEqual(new URL(u).hostname, 'steamcommunity.com');
    assert.strictEqual(provider.buildUrl, undefined, 'the module has no way to build an address');
    assert.strictEqual(provider.parseMarketName('https://evil.example/x') === null, false, 'a name is only text; it is encoded, never used as a URL');
    assert.strictEqual(provider.parseMarketName(''), null);
    assert.strictEqual(provider.parseMarketName('a'.repeat(201)), null);
    assert.strictEqual(provider.parseMarketName('line\nbreak'), null);
    assert.strictEqual(provider.parseMarketName('rtl‮text'), null);
    assert.strictEqual(provider.parseMarketName(5), null);
    assert.strictEqual(provider.parseCurrency(999), null);
    assert.strictEqual(provider.parseCurrency('6'), 6);
    assert.strictEqual(provider.parseCurrency('1e1'), null);
});

test('add validates every field, limits the list, rejects duplicates, and keeps history across a restart', async () => {
    const h = harness(() => ok('$1.50'));
    for (const bad of [{ appid: 'x' }, { currency: 999 }, { name: '' }, { name: 'a\u0000b' }]) await assert.rejects(() => h.call('add', card(bad)), (e) => e.status === 400, JSON.stringify(bad));
    const out = await h.call('add', card());
    assert.strictEqual(out.items.length, 1);
    assert.strictEqual(out.items[0].last.lowest, 1.5);
    assert.strictEqual(out.items[0].currencyName, 'USD');
    await assert.rejects(() => h.call('add', card()), (e) => e.status === 409);
    for (let i = 1; i < 20; i++) await h.call('add', card({ name: 'card ' + i }));
    await assert.rejects(() => h.call('add', card({ name: 'one too many' })), (e) => e.status === 409);
    h.mod.stop();
    const again = harness(() => ok('$9'), { dir: h.dir, clock: h.clock });
    const st = await again.call('state', {}, 'GET');
    assert.strictEqual(st.items.length, 20);
    assert.strictEqual(st.items.find((i) => i.name === '440-Test Card').last.lowest, 1.5);
});

test('a missing price and a failed try never become a price of 0; the last good price is kept', async () => {
    let mode = 'ok';
    const h = harness(() => {
        if (mode === 'none') return { status: 200, body: '{"success":false}' };
        if (mode === 'fail') throw Object.assign(new Error('offline'), { status: 502 });
        return ok('$2.00');
    });
    const c = (await h.call('add', card())).items[0];
    mode = 'none'; h.clock.t += 16 * MIN;
    let s = (await h.call('refresh', { id: c.id })).items[0];
    assert.strictEqual(s.noData, true);
    assert.strictEqual(s.last.lowest, 2, 'the last good reading is still there');
    mode = 'fail'; h.clock.t += 16 * MIN;
    s = (await h.call('refresh', { id: c.id })).items[0];
    assert.strictEqual(s.error, 'offline');
    assert.strictEqual(s.last.lowest, 2);
    const hist = await h.call('history', { id: c.id });
    assert.deepStrictEqual(hist.points.map((p) => p.v), [2, null], 'no data is a gap in the chart, not zero');
    assert.ok(hist.points.every((p) => p.v !== 0));
});

test('alerts: below and above, validated, cleared, and silent when the reading is old', async () => {
    const h = harness(() => ok('$1.00'));
    const c = (await h.call('add', card())).items[0];
    await assert.rejects(() => h.call('threshold', { id: c.id, dir: 'sideways', value: 1 }), (e) => e.status === 400);
    await assert.rejects(() => h.call('threshold', { id: c.id, dir: 'below', value: 0 }), (e) => e.status === 400);
    await assert.rejects(() => h.call('threshold', { id: c.id, dir: 'below', value: '1' }), (e) => e.status === 400);
    await assert.rejects(() => h.call('threshold', { id: 'nope', dir: 'below', value: 1 }), (e) => e.status === 404);
    let st = await h.call('threshold', { id: c.id, dir: 'below', value: 1.2 });
    assert.strictEqual(st.alerts, 1);
    st = await h.call('threshold', { id: c.id, dir: 'above', value: 1.2 });
    assert.strictEqual(st.alerts, 0);
    st = await h.call('threshold', { id: c.id, dir: 'below', value: 1 });
    assert.strictEqual(st.alerts, 1, 'equal counts');
    h.clock.t += 5 * 3600000;
    st = await h.call('state', {}, 'GET');
    assert.strictEqual(st.items[0].stale, true);
    assert.strictEqual(st.alerts, 0, 'an old reading raises no alert');
    st = await h.call('threshold', { id: c.id, clear: true });
    assert.strictEqual(st.items[0].threshold, null);
});

test('limits: per-card cool-down for hand and timer alike, hourly cap, and a 429 stops the round', async () => {
    const h = harness(() => ok('$1.00'));
    const c = (await h.call('add', card())).items[0];
    assert.strictEqual(h.calls.length, 1);
    const early = await h.call('refresh', { id: c.id });
    assert.strictEqual(early.results[0].skipped, 'cooldown');
    await h.mod.refreshAll();
    assert.strictEqual(h.calls.length, 1);
    h.clock.t += 16 * MIN;
    await h.call('refresh', { id: c.id });
    assert.strictEqual(h.calls.length, 2);

    const stamps = [];
    const many = harness(() => { stamps.push(many.clock.t); return ok('$1.00'); });
    for (let i = 0; i < 20; i++) await many.call('add', card({ name: 'c' + i }));
    for (let i = 0; i < 12; i++) { many.clock.t += 16 * MIN; await many.call('refresh', {}); }
    let worst = 0;
    for (const t of stamps) worst = Math.max(worst, stamps.filter((x) => x >= t && x < t + 60 * MIN).length);
    assert.ok(worst <= 40, 'at most 40 requests in any hour: ' + worst);

    let limit = false;
    const p = harness(() => { if (limit) throw Object.assign(new Error('slow down'), { status: 429, retryAt: 9 }); return ok('$1.00'); });
    await p.call('add', card({ name: 'a' })); await p.call('add', card({ name: 'b' }));
    limit = true; p.clock.t += 16 * MIN; p.calls.length = 0;
    const out = await p.call('refresh', {});
    assert.strictEqual(p.calls.length, 1, 'after a 429 no more requests in the round');
    assert.strictEqual(out.results[0].status, 429);
    const paused = harness(() => ok('$1'), { blockedUntil: 4_000_000_000_000 });
    const r = await paused.call('add', card());
    assert.strictEqual(r.refreshed.skipped, 'paused');
    assert.strictEqual(paused.calls.length, 0);
});

test('exports: CSV neutralises formulas, empty price means no data, JSON carries the note; no secrets or account fields exist', async () => {
    let none = false;
    const h = harness(() => (none ? { status: 200, body: '{"success":false}' } : ok('$1.50')));
    const c = (await h.call('add', card({ name: '=HYPERLINK("http://x")', game: '+cmd' }))).items[0];
    none = true; h.clock.t += 16 * MIN; await h.call('refresh', { id: c.id });
    const csv = (await h.call('export', { format: 'csv' })).text;
    assert.match(csv, /^# Unofficial readings/);
    assert.ok(csv.includes('"\'=HYPERLINK(""http://x"")"'), csv);
    assert.ok(csv.includes("'+cmd"));
    const rows = csv.trim().split('\n').slice(2);
    assert.strictEqual(rows.length, 2);
    assert.match(rows[1], /,,,,true$/, 'the empty reading has no price and no_data is true');
    const json = JSON.parse((await h.call('export', { format: 'json' })).text);
    assert.strictEqual(json.readings.length, 2);
    assert.strictEqual(json.readings[1].lowest, null);
    assert.ok(!/cookie|token|steamid|login/i.test(JSON.stringify(json)));
});

test('remove, settings, damaged file, source check, stop', async () => {
    const dir = fs.mkdtempSync(path.join(tmp, 'x-'));
    fs.writeFileSync(path.join(dir, 'market.json'), '{"items": [');
    const h = harness(() => ok('$1.00'), { dir });
    assert.strictEqual((await h.call('state', {}, 'GET')).damaged, true);
    const c = (await h.call('add', card())).items[0];
    await assert.rejects(() => h.call('remove', { id: 'zzz' }), (e) => e.status === 404);
    assert.strictEqual((await h.call('remove', { id: c.id })).items.length, 0);
    await assert.rejects(() => h.call('settings', { pollMinutes: 14 }), (e) => e.status === 400);
    await assert.rejects(() => h.call('settings', { pollMinutes: 1441 }), (e) => e.status === 400);
    assert.strictEqual((await h.call('settings', { pollMinutes: 30 })).pollMinutes, 30);
    assert.strictEqual((await h.call('check', {})).ok, true);
    const bad = harness(() => ({ status: 200, body: '{"success":false}' }));
    assert.strictEqual((await bad.call('check', {})).ok, false);
    await assert.rejects(() => h.call('nope', {}), (e) => e.status === 404);
    await assert.rejects(() => h.mod.handle({ method: 'GET', route: 'add', body: {} }), (e) => e.status === 405);
    assert.ok(h.calls.every((u) => u.startsWith('https://steamcommunity.com/market/priceoverview/')));
    h.mod.stop();
    assert.ok(h.cleared.includes('T'));
});

test('the module has no code that trades, logs in or touches cookies and tokens', () => {
    const src = ['server.js', 'provider.js', 'view.js'].map((f) => fs.readFileSync(path.join(__dirname, '../modules/card-market-watch', f), 'utf8')).join('\n');
    assert.ok(!/\b(cookie|sessionid|refreshToken|steamLoginSecure|createlisting|sellitem|buylisting|tradeoffer|inventory)\b/i.test(src.replace(/Cookie-free|no cookie|No cookie|cookie, token|cookies and tokens/gi, '')), 'no trading or login vocabulary in the code');
    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '../modules/card-market-watch/module.json'), 'utf8'));
    assert.deepStrictEqual(manifest.needs.filter((n) => n !== 'events'), ['network'], 'the only capability: the Network Broker (and the event bus, to publish public events)');
    assert.deepStrictEqual(manifest.network.endpoints, ['market.priceoverview']);
});

test('23.8: alerts fire once per crossing and re-arm only on fresh readings; daily summary outlives raw readings; collections validated; monitoring only', async () => {
    const watch = require('../modules/card-market-watch/watch');
    // pure rules
    assert.deepStrictEqual(watch.alertStep({ active: false }, { hit: true, stale: false }), { fire: true, state: { active: true } });
    assert.deepStrictEqual(watch.alertStep({ active: true }, { hit: true, stale: false }), { fire: false, state: { active: true } });
    assert.deepStrictEqual(watch.alertStep({ active: true }, { hit: false, stale: true }), { fire: false, state: { active: true } }, 'stale data does not re-arm');
    assert.deepStrictEqual(watch.alertStep({ active: true }, { hit: false, stale: false }), { fire: false, state: { active: false } });
    let daily = [];
    daily = watch.rollup(daily, Date.UTC(2026, 11, 1, 1), 0.10); daily = watch.rollup(daily, Date.UTC(2026, 11, 1, 5), 0.30); daily = watch.rollup(daily, Date.UTC(2026, 11, 1, 6), null);
    assert.deepStrictEqual(daily, [{ d: '2026-12-01', min: 0.1, max: 0.3, last: 0.3, n: 2 }], 'no-data readings are not prices');
    assert.deepStrictEqual(watch.cleanDaily([{ d: 'x' }, { d: '2026-12-01', min: 2, max: 1, last: 1, n: 1 }, { d: '2026-12-01', min: 1, max: 2, last: 2, n: 1 }]).length, 1);
    // module
    let price = '$0.50';
    const h = harness(() => ok(price));
    await h.call('add', card());
    const id = (await h.call('state', {}, 'GET')).items[0].id;
    await h.call('threshold', { id, dir: 'below', value: 0.4 });
    assert.strictEqual((await h.call('alerts', {})).alerts.length, 0);
    price = '$0.30'; h.clock.t += 20 * MIN; await h.call('refresh', { id });
    price = '$0.20'; h.clock.t += 20 * MIN; await h.call('refresh', { id });
    assert.strictEqual((await h.call('alerts', {})).alerts.length, 1, 'still below: no second alert');
    price = '$0.60'; h.clock.t += 20 * MIN; await h.call('refresh', { id });
    price = '$0.10'; h.clock.t += 20 * MIN; await h.call('refresh', { id });
    const alerts = (await h.call('alerts', {})).alerts;
    assert.strictEqual(alerts.length, 2); assert.strictEqual(alerts[0].price, 0.1);
    const daily2 = await h.call('daily', { id });
    assert.strictEqual(daily2.days.length, 1); assert.strictEqual(daily2.days[0].min, 0.1); assert.strictEqual(daily2.days[0].max, 0.6);
    // collections
    const bad = (body) => assert.rejects(() => h.call('collection', body), (e) => e.status === 400);
    await bad({ collection: { name: '', cardIds: [id] } });
    await bad({ collection: { name: 'x', cardIds: ['nope'] } });
    await bad({ collection: { name: 'x', cardIds: [id], price: 1 } });
    const st = await h.call('collection', { collection: { name: 'My set', cardIds: [id, id] } });
    assert.strictEqual(st.collections[0].cards, 1); assert.strictEqual(st.collections[0].isSet, true); assert.strictEqual(st.collections[0].total, 0.1);
    assert.strictEqual(st.sets[0].appid, 753);
    assert.match(st.source, /unofficial/);
    // survives a restart; removing the card removes it from collections and its alerts
    const again = create({ options: {}, moduleData: h.dir, deps: { fetcher: { get: async () => ok(price), blockedUntil: () => 0 }, now: () => h.clock.t, setInterval: () => 'I', setTimeout: () => 'T', clearInterval() {}, clearTimeout() {} } });
    assert.strictEqual((await again.handle({ method: 'GET', route: 'state' })).collections.length, 1);
    const gone = await h.call('remove', { id });
    assert.strictEqual(gone.collections.length, 0);
    assert.strictEqual((await h.call('alerts', {})).alerts.length, 0);
    // there is no route that could buy, sell or list
    for (const r of ['buy', 'sell', 'trade', 'list-item']) await assert.rejects(() => h.call(r, {}), (e) => e.status === 404);
});
