/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createIntelligence } = require('../src/shared-intelligence');
const { createEventBus } = require('../src/event-bus');

const fake = (lib, extra = {}) => ({ library: () => lib, ...extra });

test('lookup by app id gives the name, a count of accounts (not which) and partial provenance', () => {
    const si = createIntelligence({ idlers: () => [fake([{ appid: 730, name: 'Counter-Strike 2' }]), fake([{ appid: 730, name: '' }, { appid: 440, name: 'Team Fortress 2' }])] });
    const g = si.games.getByAppId(730);
    assert.strictEqual(g.name, 'Counter-Strike 2'); assert.strictEqual(g.ownedByAccounts, 2); assert.strictEqual(g.provenance.status, 'partial');
    assert.deepStrictEqual(Object.keys(g).sort(), ['appid', 'name', 'ownedByAccounts', 'provenance']);
    assert.strictEqual(si.games.getByAppId(999), null);
    assert.throws(() => si.games.getByAppId('730'), /appId/); assert.throws(() => si.games.getByAppId(0), /appId/); assert.throws(() => si.games.getByAppId(2 ** 33), /appId/);
});

test('search: substring, exact id, limits, sorted, bad query refused', () => {
    const si = createIntelligence({ idlers: () => [fake([{ appid: 1, name: 'Portal' }, { appid: 2, name: 'Portal 2' }, { appid: 3, name: 'Half-Life' }, { appid: 4, name: '' }])] });
    assert.deepStrictEqual(si.games.search('portal').map((x) => x.appid), [1, 2]);
    assert.deepStrictEqual(si.games.search('PORTAL', { limit: 1 }).map((x) => x.appid), [1]);
    assert.deepStrictEqual(si.games.search('4').map((x) => x.appid), [4]);
    assert.strictEqual(si.games.search('4')[0].name, null);
    assert.throws(() => si.games.search(''), /query/); assert.throws(() => si.games.search('x'.repeat(65)), /query/); assert.throws(() => si.games.search(5), /query/);
    assert.strictEqual(si.games.search('o', { limit: 9999 }).length <= 50, true);
});

test('a quarantined account is invisible; a throwing library is skipped; names are cleaned', () => {
    const si = createIntelligence({ idlers: () => [fake([{ appid: 9, name: 'Hidden' }], { quarantined: true }), { library() { throw new Error('x'); } }, fake([{ appid: 5, name: 'A‮B\u0000C' }, { appid: -1, name: 'bad' }, null])] });
    assert.strictEqual(si.games.getByAppId(9), null);
    assert.strictEqual(si.games.getByAppId(5).name, 'ABC');
});

test('metadata status: unknown game is not-verified, no accounts is unavailable provenance, fresh snapshot is cached then refreshed', () => {
    let t = 0; let calls = 0; let lib = [];
    const si = createIntelligence({ idlers: () => [{ library: () => { calls++; return lib; } }], now: () => t });
    assert.deepStrictEqual(si.games.getMetadataStatus(7), { appid: 7, known: false, hasName: false, ownedByAccounts: 0, status: 'not-verified', ageSeconds: 0 });
    lib = [{ appid: 7, name: 'Seven' }];
    si.games.getByAppId(7); assert.strictEqual(calls, 1);
    t = 61000;
    assert.strictEqual(si.games.getMetadataStatus(7).status, 'partial'); assert.strictEqual(calls, 2);
});

test('cache: only registered sources, TTL, copies, size and entry limits, invalidate', () => {
    let t = 0;
    const si = createIntelligence({ now: () => t });
    assert.throws(() => si.cache.set('nope', 'k', 1), /unknown/);
    assert.strictEqual(si.cache.get('nope', 'k'), undefined);
    si.cache.registerSource('demo.source', { ttlMs: 1000 });
    assert.throws(() => si.cache.registerSource('Bad Id'), /bad source/);
    assert.throws(() => si.cache.registerSource('demo.two', { ttlMs: 0 }), /ttlMs/);
    const v = { a: [1] }; si.cache.set('demo.source', 'k', v);
    const got = si.cache.get('demo.source', 'k'); got.a.push(2);
    assert.deepStrictEqual(si.cache.get('demo.source', 'k'), { a: [1] });
    assert.throws(() => si.cache.set('demo.source', 'big', 'x'.repeat(17000)), /too large/);
    assert.throws(() => si.cache.set('demo.source', 'f', () => 1), /plain JSON/);
    t = 1000; assert.strictEqual(si.cache.get('demo.source', 'k'), undefined);
    t = 0; for (let i = 0; i < 300; i++) si.cache.set('demo.source', 'k' + i, i);
    assert.strictEqual(si.cache.get('demo.source', 'k0'), undefined); assert.strictEqual(si.cache.get('demo.source', 'k299'), 299);
    assert.strictEqual(si.cache.invalidate('demo.source', 'k299'), 1);
    assert.strictEqual(si.cache.invalidate('demo.source'), 255);
    assert.strictEqual(si.cache.invalidate('nope'), 0);
});

test('events.subscribe delivers only public events', () => {
    const bus = createEventBus(); const si = createIntelligence({ bus }); const seen = [];
    const off = si.events.subscribe(null, (e) => seen.push(e.type));
    bus.publish('steam.news.item.detected', { source: 'news', data: { appid: 1 } });
    bus.publish('backup.verification.completed', { source: 'backup', data: { ok: true } });
    bus.publish('account.status.changed', { source: 'idler', account: 'a', data: { from: 'x', to: 'y' } });
    assert.deepStrictEqual(seen, ['steam.news.item.detected']);
    off();
    assert.throws(() => createIntelligence({}).events.subscribe(null, () => {}), /no event bus/);
});

// ---- spec 21.9 additions ----
test('sources: parser version change drops stored values; per-source entry limit; bad options refused', () => {
    const si = createIntelligence();
    si.cache.registerSource('steam.store.public', { ttlMs: 60000, parserVersion: '1.0', maxEntries: 2, maxRequestsPerHour: 5 });
    si.cache.set('steam.store.public', 'a', { v: 1 }); si.cache.set('steam.store.public', 'b', { v: 2 }); si.cache.set('steam.store.public', 'c', { v: 3 });
    assert.strictEqual(si.cache.get('steam.store.public', 'a'), undefined, 'oldest entry made room');
    assert.deepStrictEqual(si.cache.get('steam.store.public', 'c'), { v: 3 });
    si.cache.registerSource('steam.store.public', { ttlMs: 60000, parserVersion: '1.0', maxEntries: 2 });
    assert.deepStrictEqual(si.cache.get('steam.store.public', 'c'), { v: 3 }, 'same parser version keeps the values');
    si.cache.registerSource('steam.store.public', { ttlMs: 60000, parserVersion: '1.1', maxEntries: 2 });
    assert.strictEqual(si.cache.get('steam.store.public', 'c'), undefined, 'a new parser version drops them');
    assert.strictEqual(si.status().sources[0].parserResets, 1);
    for (const bad of [{ parserVersion: 'x y' }, { maxEntries: 0 }, { maxEntries: 9999 }, { maxRequestsPerHour: 0 }, { kind: 'cloud' }, { ttlMs: 0 }]) assert.throws(() => si.cache.registerSource('other.source', bad));
});

test('acquire enforces the hourly request limit per source and frees it as time passes', () => {
    let t = 0;
    const si = createIntelligence({ now: () => t });
    si.cache.registerSource('steam.news.public', { maxRequestsPerHour: 2 });
    si.cache.registerSource('steam.store.public', { maxRequestsPerHour: 2 });
    assert.strictEqual(si.cache.acquire('steam.news.public').ok, true);
    assert.strictEqual(si.cache.acquire('steam.news.public').remaining, 0);
    const no = si.cache.acquire('steam.news.public');
    assert.strictEqual(no.ok, false); assert.strictEqual(no.retryAfterSeconds, 3600);
    assert.strictEqual(si.cache.acquire('steam.store.public').ok, true, 'the other source has its own budget');
    t = 3600001;
    assert.strictEqual(si.cache.acquire('steam.news.public').ok, true);
    assert.throws(() => si.cache.acquire('nope.source'), /unknown/);
});

test('private data is refused by the shared cache (Steam ID, token-like text, secrets)', () => {
    const si = createIntelligence();
    si.cache.registerSource('steam.store.public');
    assert.throws(() => si.cache.set('steam.store.public', 'k', { owner: '76561190000000001' }), /private data/);
    assert.throws(() => si.cache.set('steam.store.public', 'k76561190000000001', { a: 1 }), /private data/);
    assert.throws(() => si.cache.set('steam.store.public', 'k', { t: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.abcdefghijklmnop' }), /private data/);
    si.cache.set('steam.store.public', 'app/730', { name: 'Counter-Strike 2' });
});

test('an app key publishes steam.game.metadata.updated only when the value changed; listeners get a public event', () => {
    let t = 0; const bus = createEventBus(); const seen = [];
    const si = createIntelligence({ bus, now: () => t });
    si.events.subscribe(['steam.game.metadata.updated'], (e) => seen.push(e.data.appid));
    si.cache.registerSource('steam.store.public', { ttlMs: 1000 });
    si.cache.set('steam.store.public', 'app/730', { a: 1 });
    si.cache.set('steam.store.public', 'app/730', { a: 1 });
    si.cache.set('steam.store.public', 'app/730', { a: 2 });
    si.cache.set('steam.store.public', 'other-key', { a: 2 });
    assert.deepStrictEqual(seen, [730, 730]);
    t = 5000; si.cache.set('steam.store.public', 'app/730', { a: 2 });
    assert.deepStrictEqual(seen, [730, 730, 730], 'a refreshed expired entry counts as an update');
});

test('status shows freshness, limits, what is not centralized; clear empties one source or all', () => {
    let t = 0;
    const si = createIntelligence({ idlers: () => [fake([{ appid: 1, name: 'Portal' }])], now: () => t });
    si.cache.registerSource('steam.store.public', { ttlMs: 10000, parserVersion: '2.0' });
    si.cache.registerSource('steam.news.public', { ttlMs: 10000 });
    si.cache.set('steam.store.public', 'app/1', { x: 1 }); si.cache.set('steam.news.public', 'app/1', { y: 1 });
    t = 4000; si.cache.set('steam.store.public', 'app/2', { x: 2 });
    t = 12000;
    const st = si.status();
    const store = st.sources.find((x) => x.id === 'steam.store.public');
    assert.strictEqual(store.entries, 2); assert.strictEqual(store.fresh, 1); assert.strictEqual(store.stale, 1); assert.strictEqual(store.parserVersion, '2.0');
    assert.strictEqual(st.catalog.games, 1);
    assert.ok(st.notCentralized.some((x) => /tokens/.test(x)) && st.notCentralized.some((x) => /wishlists/.test(x)));
    assert.match(st.storage, /memory only/);
    assert.match(st.notYetConnected, /No module/);
    assert.strictEqual(si.clear('steam.news.public'), 1);
    assert.strictEqual(si.clear(), 2);
    assert.strictEqual(si.status().sources.every((x) => x.entries === 0), true);
});

test('web: /api/shared-intelligence shows the status and POST empties the cache; bad source names are refused', async () => {
    const http = require('node:http');
    const { createWebServer } = require('../src/web/server');
    const TOKEN = 'e'.repeat(64);
    const si = createIntelligence();
    si.cache.registerSource('steam.store.public'); si.cache.set('steam.store.public', 'app/1', { a: 1 });
    const controller = { snapshot: () => ({ accounts: [] }), logs: () => [], sharedIntelligence: () => si.status(), sharedIntelligenceClear: (s) => ({ removed: si.clear(s) }) };
    const p = createWebServer({ controller, token: TOKEN, modules: [], port: 0, log: { warn() {} } });
    const addr = await p.listen();
    const call = (method, body, auth = true) => new Promise((resolve, reject) => {
        const headers = { Host: '127.0.0.1:' + addr.port, 'Content-Type': 'application/json' };
        if (auth) headers.Authorization = 'Bearer ' + TOKEN;
        const req = http.request({ host: '127.0.0.1', port: addr.port, method, path: '/api/shared-intelligence', headers }, (res) => { let t = ''; res.on('data', (d) => { t += d; }); res.on('end', () => resolve({ status: res.statusCode, json: () => JSON.parse(t) })); });
        req.on('error', reject); req.end(body === undefined ? undefined : JSON.stringify(body));
    });
    try {
        assert.strictEqual((await call('GET', undefined, false)).status, 401);
        assert.strictEqual((await call('GET')).json().sources[0].entries, 1);
        assert.strictEqual((await call('POST', { source: '../x' })).status, 400);
        const r = await call('POST', {});
        assert.strictEqual(r.status, 200); assert.strictEqual(r.json().removed, 1);
        assert.strictEqual((await call('GET')).json().sources[0].entries, 0);
    } finally { await p.close(); }
});
