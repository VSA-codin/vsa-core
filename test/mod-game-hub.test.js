/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { create } = require('../modules/game-hub/server');
const H = require('../modules/game-hub/hub');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-hub-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const T0 = Date.parse('2026-12-05T12:00:00Z');
const HOUR = 3600000;

const app = (appid, cc) => ({ appid, name: 'Game ' + appid, type: 'game', isFree: false, description: 'A game.', releaseDate: '1 Jan, 2020', comingSoon: false, genres: ['Action'], developers: ['Dev'], publishers: ['Pub'], price: { currency: cc === 'pl' ? 'PLN' : 'USD', final: cc === 'pl' ? 4999 : 1299, initial: 1299, discountPercent: 0, formatted: cc === 'pl' ? '49,99zł' : '$12.99' }, tradingCardsListed: true, storeUrl: 'https://store.steampowered.com/app/' + appid + '/' });
function harness({ clock = { t: T0 }, withNetwork = true, missing = [], fail = null } = {}) {
    const dir = fs.mkdtempSync(path.join(tmp, 'd-'));
    const calls = [];
    const storeProvider = { details: async (appid, o) => { calls.push(['store', appid, o.cc, o.lang]); if (fail) throw fail; return missing.includes(appid) ? null : app(appid, o.cc); } };
    const newsProvider = { fetch: async (appid) => { calls.push(['news', appid]); return { items: [{ gid: '1', title: 'Patch', at: T0 - HOUR, feed: 'Steam', link: 'https://store.steampowered.com/news/app/' + appid, external: false }], dropped: 0 }; } };
    const mod = create({ moduleData: dir, deps: Object.assign({ now: () => clock.t }, withNetwork ? { storeProvider, newsProvider } : {}) });
    return { mod, dir, clock, calls, post: (route, body) => mod.handle({ method: 'POST', route, body }), get: (route) => mod.handle({ method: 'GET', route }) };
}

test('a game is its AppID; nothing is fetched on add, and every unknown stays unknown (not "no", not zero)', async () => {
    const h = harness();
    const r = await h.post('add', { appid: 730 });
    assert.strictEqual(h.calls.length, 0, 'no automatic request');
    assert.strictEqual(r.game.store.found, null);
    assert.strictEqual(r.game.store.freshness, 'never');
    assert.deepStrictEqual(r.game.mine.ownership, { state: null, source: null, at: null });
    assert.strictEqual(r.game.mine.deck, null);
    assert.strictEqual(r.game.mine.achievements, null);
    assert.strictEqual(r.game.name, null);
    await assert.rejects(h.post('add', { appid: 730 }), (e) => e.status === 409);
    for (const bad of [0, -1, 'x', 1.5, 2147483648, null]) await assert.rejects(h.post('add', { appid: bad }), (e) => e.status === 400, String(bad));
    assert.strictEqual((await h.post('list', {})).games[0].ownership, null);
    assert.strictEqual((await h.post('list', { filter: { ownership: 'unknown' } })).total, 1);
    assert.strictEqual((await h.post('list', { filter: { ownership: 'not-owned' } })).total, 0, 'unknown is not "not owned"');
});

test('refresh fetches one thing for one game and keeps it per country and language; two regions never merge', async () => {
    const h = harness();
    await h.post('add', { appid: 440 });
    let g = (await h.post('refresh', { appid: 440, what: 'store' })).game;
    assert.deepStrictEqual(h.calls, [['store', 440, 'us', 'english']]);
    assert.strictEqual(g.name, 'Game 440');
    assert.strictEqual(g.nameSource, 'store');
    assert.strictEqual(g.store.freshness, 'fresh');
    assert.strictEqual(g.prices.length, 1);
    await h.post('settings', { cc: 'pl', lang: 'polish' });
    g = await h.post('game', { appid: 440 });
    assert.strictEqual(g.store.found, null, 'the Polish store entry was never fetched; the US one is not shown as if it were');
    assert.strictEqual(g.prices.length, 1, 'the US price is still listed, labelled with its country');
    g = (await h.post('refresh', { appid: 440, what: 'store' })).game;
    assert.deepStrictEqual(g.prices.map((p) => [p.cc, p.currency]), [['pl', 'PLN'], ['us', 'USD']]);
    assert.ok(g.notes.join(' ').includes('never added or compared'));
});

test('freshness: fresh, then stale after a day; a failed refresh keeps the old data and reports the error', async () => {
    const h = harness();
    await h.post('add', { appid: 1 });
    await h.post('refresh', { appid: 1 });
    h.clock.t += 25 * HOUR;
    assert.strictEqual((await h.post('game', { appid: 1 })).store.freshness, 'stale');
    const bad = harness({ fail: Object.assign(new Error('Steam is busy'), { status: 429 }) });
    await bad.post('add', { appid: 1 });
    await assert.rejects(bad.post('refresh', { appid: 1 }), (e) => e.status === 429 && /busy/.test(e.message));
    assert.strictEqual((await bad.post('game', { appid: 1 })).store.freshness, 'never');
});

test('"not found" is remembered as not found, not as an empty game', async () => {
    const h = harness({ missing: [999] });
    await h.post('add', { appid: 999 });
    const g = (await h.post('refresh', { appid: 999 })).game;
    assert.strictEqual(g.store.found, false);
    assert.strictEqual(g.store.app, null);
});

test('news: kept small, with source and age; refresh needs the network capability', async () => {
    const h = harness();
    await h.post('add', { appid: 7 });
    const g = (await h.post('refresh', { appid: 7, what: 'news' })).game;
    assert.strictEqual(g.news.items.length, 1);
    assert.strictEqual(g.news.source, 'api.steampowered.com');
    assert.strictEqual(g.news.freshness, 'fresh');
    await assert.rejects(h.post('refresh', { appid: 7, what: 'other' }), (e) => e.status === 400);
    const none = harness({ withNetwork: false });
    await none.post('add', { appid: 7 });
    await assert.rejects(none.post('refresh', { appid: 7 }), (e) => e.status === 503);
    assert.strictEqual((await none.get('state')).networkGranted, false);
});

test('your entries are validated and keep their source; Deck status needs a source and a real date', async () => {
    const h = harness();
    await h.post('add', { appid: 10, name: '<b>Mine</b>' });
    let g = (await h.post('update', { appid: 10, fields: { favorite: true, tags: ['rpg', 'to finish'], notes: '<script>x</script>good', ownership: 'owned', deck: { status: 'verified', source: 'store page', verifiedAt: '2026-12-01' }, linux: { status: 'proton', source: 'my test' }, achievements: { unlocked: 3, total: 10, source: 'in-game' }, dlc: [{ appid: 11, name: 'Pack', owned: null }, { appid: 12, name: 'Skin', owned: true }] } })).game;
    assert.strictEqual(g.name, 'Mine');
    assert.strictEqual(g.mine.notes, 'good');
    assert.strictEqual(g.mine.ownership.state, 'owned');
    assert.strictEqual(g.mine.ownership.source, 'manual');
    assert.deepStrictEqual([g.mine.deck.status, g.mine.deck.source, g.mine.deck.verifiedAt], ['verified', 'store page', '2026-12-01']);
    assert.strictEqual(g.mine.dlc[0].owned, null, 'unknown DLC ownership stays unknown');
    for (const bad of [{ favorite: 'yes' }, { tags: ['__proto__'] }, { tags: ['x'.repeat(30)] }, { tags: Array(13).fill('a').map((a, i) => a + i) }, { ownership: 'maybe' }, { deck: { status: 'great', source: 's' } }, { deck: { status: 'verified' } }, { deck: { status: 'verified', source: 's', verifiedAt: '2026-02-30' } }, { achievements: { unlocked: 5, total: 3 } }, { achievements: { unlocked: 1, total: 0 } }, { dlc: [{ appid: 'x' }] }, { dlc: [{ appid: 1, owned: 'yes' }] }, { bogus: 1 }]) await assert.rejects(h.post('update', { appid: 10, fields: bad }), (e) => e.status === 400, JSON.stringify(bad));
    g = (await h.post('update', { appid: 10, fields: { ownership: null, deck: null } })).game;
    assert.deepStrictEqual(g.mine.ownership, { state: null, source: null, at: null });
    assert.strictEqual(g.mine.deck, null);
    await assert.rejects(h.post('update', { appid: 99, fields: {} }), (e) => e.status === 404);
});

test('search and filters: text (name, AppID, notes, tag), tag, collection, favorite, ownership, Deck', async () => {
    const h = harness();
    for (const [id, name] of [[1, 'Alpha'], [2, 'Beta'], [3, 'Gamma']]) await h.post('add', { appid: id, name });
    await h.post('update', { appid: 1, fields: { tags: ['rpg'], favorite: true, ownership: 'owned', deck: { status: 'verified', source: 's' } } });
    await h.post('update', { appid: 2, fields: { notes: 'play with Anna', ownership: 'not-owned' } });
    const names = async (filter) => (await h.post('list', { filter })).games.map((g) => g.name);
    assert.deepStrictEqual(await names({}), ['Alpha', 'Beta', 'Gamma']);
    assert.deepStrictEqual(await names({ text: 'ann' }), ['Beta']);
    assert.deepStrictEqual(await names({ text: '3' }), ['Gamma']);
    assert.deepStrictEqual(await names({ tag: 'rpg' }), ['Alpha']);
    assert.deepStrictEqual(await names({ favorite: true }), ['Alpha']);
    assert.deepStrictEqual(await names({ ownership: 'unknown' }), ['Gamma']);
    assert.deepStrictEqual(await names({ deck: 'verified' }), ['Alpha']);
    assert.deepStrictEqual(await names({ deck: 'not-entered' }), ['Beta', 'Gamma']);
    assert.deepStrictEqual(await names({ sort: 'appid', limit: 2 }), ['Alpha', 'Beta']);
    await h.post('collection', { collection: { name: 'Co-op', appids: [2, 3] } });
    const colId = (await h.get('state')).collections[0].id;
    assert.deepStrictEqual(await names({ collection: colId }), ['Beta', 'Gamma']);
    for (const bad of [{ sort: 'x' }, { limit: 0 }, { limit: 501 }, { ownership: 'x' }, { deck: 'x' }, { collection: 'nope' }, { tag: '__proto__' }, { extra: 1 }]) await assert.rejects(h.post('list', { filter: bad }), (e) => e.status === 400, JSON.stringify(bad));
    await assert.rejects(h.post('list', { filter: { collection: 'c-00000000' } }), (e) => e.status === 400);
});

test('collections only hold games that are in the catalog; deleting a game removes it from collections; deleting one collection leaves the games', async () => {
    const h = harness();
    await h.post('add', { appid: 1, name: 'A' }); await h.post('add', { appid: 2, name: 'B' });
    await assert.rejects(h.post('collection', { collection: { name: 'X', appids: [1, 5] } }), (e) => e.status === 400 && /5/.test(e.message));
    await assert.rejects(h.post('collection', { collection: { name: '__proto__', appids: [1] } }), (e) => e.status === 400);
    await assert.rejects(h.post('collection', { collection: { name: 'X', appids: ['a'] } }), (e) => e.status === 400);
    const c = await h.post('collection', { collection: { name: 'Mine', appids: [1, 2, 2] } });
    assert.deepStrictEqual(c.collection.appids, [1, 2]);
    await h.post('delete', { appid: 2 });
    assert.deepStrictEqual((await h.get('state')).collections[0].count, 1);
    await h.post('collection/delete', { id: c.collection.id });
    assert.strictEqual((await h.post('list', {})).total, 1, 'the game stays');
    await assert.rejects(h.post('collection/delete', { id: c.collection.id }), (e) => e.status === 404);
    await assert.rejects(h.post('collection', { id: 'c-ffffffff', collection: { name: 'N', appids: [] } }), (e) => e.status === 404);
});

test('export: JSON has no account data and keeps null as null; CSV defuses formulas; one collection can be exported; import round-trips', async () => {
    const h = harness();
    await h.post('add', { appid: 1, name: '=cmd()' }); await h.post('add', { appid: 2, name: 'Plain' });
    await h.post('update', { appid: 2, fields: { ownership: 'owned', tags: ['a'], notes: 'n' } });
    await h.post('collection', { collection: { name: 'C', appids: [2] } });
    const json = JSON.parse((await h.post('export', { format: 'json' })).text);
    assert.strictEqual(json.format, 'vsa-core-game-hub');
    assert.strictEqual(json.games[0].ownership, null);
    assert.strictEqual(json.games[1].ownership, 'owned');
    assert.ok(!/token|login|cookie|password|steamid/i.test(JSON.stringify([json.games, json.collections])));
    const csv = (await h.post('export', { format: 'csv' })).text;
    assert.ok(csv.includes("'=cmd()"));
    const colId = (await h.get('state')).collections[0].id;
    assert.strictEqual((await h.post('export', { format: 'json', collection: colId })).count, 1);
    await assert.rejects(h.post('export', { format: 'json', collection: 'c-00000000' }), (e) => e.status === 404);
    const h2 = harness();
    const r = await h2.post('import', { text: JSON.stringify(json) });
    assert.strictEqual(r.games, 2);
    assert.strictEqual((await h2.post('game', { appid: 2 })).mine.ownership.state, 'owned');
    assert.strictEqual((await h2.post('game', { appid: 1 })).mine.ownership.state, null);
    assert.strictEqual((await h2.get('state')).collections[0].name, 'C');
});

test('a bad import changes nothing', async () => {
    const h = harness();
    await h.post('add', { appid: 1, name: 'Keep' });
    const good = { format: 'vsa-core-game-hub', games: [{ appid: 2, name: 'New' }, { appid: 3, tags: ['__proto__'] }] };
    for (const text of ['nope', '{}', JSON.stringify({ format: 'other', games: [] }), JSON.stringify(good), JSON.stringify({ format: 'vsa-core-game-hub', games: [{ appid: 'x' }] }), JSON.stringify({ format: 'vsa-core-game-hub', games: 'x' }), 'a'.repeat(H.MAX_GAMES * 400)]) {
        await assert.rejects(h.post('import', { text }), (e) => e.status === 400 || e.status === 413, text.slice(0, 30));
    }
    assert.strictEqual((await h.post('list', {})).total, 1);
});

test('state survives a restart; a damaged file is set aside and reported; settings are validated', async () => {
    const h = harness();
    await h.post('add', { appid: 5, name: 'Keep' });
    await h.post('update', { appid: 5, fields: { ownership: 'owned', deck: { status: 'playable', source: 'me', verifiedAt: '2026-11-30' }, achievements: { unlocked: 1, total: 2 }, tags: ['x'], notes: 'n' } });
    await h.post('refresh', { appid: 5 });
    h.mod.stop();
    const again = create({ moduleData: h.dir, deps: { now: () => T0 } });
    const g = await again.handle({ method: 'POST', route: 'game', body: { appid: 5 } });
    assert.strictEqual(g.mine.ownership.state, 'owned');
    assert.strictEqual(g.mine.deck.verifiedAt, '2026-11-30');
    assert.strictEqual(g.mine.achievements.unlocked, 1);
    assert.strictEqual(g.store.found, true, 'the cached store entry is still there');
    fs.writeFileSync(path.join(h.dir, 'game-hub.json'), '{broken');
    const broken = create({ moduleData: h.dir, deps: { now: () => T0 } });
    const st = await broken.handle({ method: 'GET', route: 'state' });
    assert.strictEqual(st.damaged, true);
    assert.strictEqual(st.games, 0);
    await assert.rejects(h.post('settings', { cc: 'xx', lang: 'polish' }), (e) => e.status === 400);
    await assert.rejects(h.post('settings', { cc: 'pl', lang: 'klingon' }), (e) => e.status === 400);
});

test('prototype names do not matter; unknown routes and methods are refused; the manifest declares exactly two endpoints', async () => {
    const h = harness();
    for (const appid of ['__proto__', 'constructor', 'toString']) await assert.rejects(h.post('game', { appid }), (e) => e.status === 400);
    await assert.rejects(h.post('nope', {}), (e) => e.status === 404);
    await assert.rejects(h.mod.handle({ method: 'DELETE', route: 'game' }), (e) => e.status === 405);
    assert.throws(() => create({}), /data folder/);
    const m = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'modules', 'game-hub', 'module.json'), 'utf8'));
    assert.deepStrictEqual(m.needs.filter((n) => n !== 'events'), ['network']);
    assert.deepStrictEqual(m.network.endpoints, ['store.details', 'news.app']);
    const src = fs.readFileSync(path.join(__dirname, '..', 'modules', 'game-hub', 'server.js'), 'utf8') + fs.readFileSync(path.join(__dirname, '..', 'modules', 'game-hub', 'hub.js'), 'utf8');
    assert.ok(!/require\(['"](https?|net|child_process|dgram|tls)['"]\)/.test(src));
    assert.ok(!/(^|[^.\w])fetch\(|XMLHttpRequest|eval\(|new Function/.test(src));
});

test('the copied store and news parsers: plain text only, links only to Steam hosts, wrong shapes are refused (fixtures are invented, not recorded answers)', () => {
    const prov = require('../modules/game-hub/provider');
    const body = JSON.stringify({ 10: { success: true, data: { name: '<b>Hi</b>', type: 'game', is_free: false, short_description: 'A &amp; B <script>x</script>', release_date: { date: '1 Jan, 2020', coming_soon: false }, genres: [{ description: 'Action' }], developers: ['D'], publishers: ['P'], categories: [{ description: 'Steam Trading Cards' }], price_overview: { currency: 'EUR', final: 999, initial: 1999, discount_percent: 50, final_formatted: '9,99€' } } } });
    const d = prov.parseDetails(body, 10);
    assert.strictEqual(d.name, 'Hi');
    assert.strictEqual(d.description, 'A & B');
    assert.deepStrictEqual([d.price.currency, d.price.final, d.price.discountPercent], ['EUR', 999, 50]);
    assert.strictEqual(d.tradingCardsListed, true);
    assert.strictEqual(prov.parseDetails(JSON.stringify({ 10: { success: false } }), 10), null);
    assert.throws(() => prov.parseDetails('nope', 10), /not JSON/);
    assert.throws(() => prov.parseDetails(JSON.stringify({ 11: {} }), 10), /does not mention/);
    const news = prov.parseNews(JSON.stringify({ appnews: { newsitems: [{ gid: '1', title: 'T <i>x</i>', date: 1700000000, url: 'https://store.steampowered.com/news/app/10/view/1', contents: 'c', feedlabel: 'F' }, { gid: '2', title: 'Ext', date: 1700000001, url: 'http://evil.example/x', is_external_url: true, contents: '' }, { gid: '../3', title: 'bad', date: 1 }] } }), 10);
    assert.strictEqual(news.items.length, 2);
    assert.strictEqual(news.dropped, 1);
    assert.strictEqual(news.items[0].title, 'T x');
    assert.strictEqual(news.items[1].link, 'https://store.steampowered.com/news/app/10', 'a link we cannot trust is replaced by the store news page');
    assert.throws(() => prov.parseNews('{}', 10), /appnews/);
});

test('modules read nothing of each other: the manifests of the three new modules allow only the shared helpers', () => {
    for (const name of ['game-hub', 'farm-intelligence', 'badge-planner', 'dlc-tracker', 'inventory-manager', 'achievement-tracker', 'hosting-advisor', 'workflow-studio', 'game-save-manager', 'game-storage-manager', 'knowledge-base', 'community-game-db', 'reports-studio', 'review-pulse', 'deck-linux-explorer', 'workshop-watch', 'integration-bridge', 'fleet-manager']) {
        const m = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'modules', name, 'module.json'), 'utf8'));
        assert.deepStrictEqual(m.sandbox.read, ['../_shared'], name);
        assert.deepStrictEqual(m.sandbox.write, [], name);
        for (const f of fs.readdirSync(path.join(__dirname, '..', 'modules', name)).filter((x) => x.endsWith('.js'))) {
            const src = fs.readFileSync(path.join(__dirname, '..', 'modules', name, f), 'utf8');
            const bad = (src.match(/require\('\.\.\/[^']+'\)/g) || []).filter((r) => !r.includes('../_shared/'));
            assert.deepStrictEqual(bad, [], name + '/' + f);
        }
    }
});

test('22.17: a play status (to-play, to-finish, to-watch) is yours, can be filtered, survives a restart and round-trips through JSON and CSV', async () => {
    const h = harness();
    await h.post('add', { appid: 1, name: 'One' }); await h.post('add', { appid: 2, name: 'Two' }); await h.post('add', { appid: 3, name: 'Three' });
    await h.post('update', { appid: 1, fields: { status: 'to-play' } }); await h.post('update', { appid: 2, fields: { status: 'to-finish', favorite: true } });
    await assert.rejects(h.post('update', { appid: 3, fields: { status: 'playing-now' } }), /status must be/);
    assert.deepStrictEqual((await h.post('list', { filter: { status: 'to-play' } })).games.map((g) => g.appid), [1]);
    assert.deepStrictEqual((await h.post('list', { filter: { status: 'none' } })).games.map((g) => g.appid), [3]);
    await assert.rejects(h.post('list', { filter: { status: 'later' } }), /status must be/);
    const again = create({ moduleData: h.dir, deps: { now: () => h.clock.t } });
    assert.strictEqual((await again.handle({ method: 'POST', route: 'game', body: { appid: 2 } })).mine.status, 'to-finish');
    const json = (await h.post('export', { format: 'json' })).text; const csv = (await h.post('export', { format: 'csv' })).text;
    assert.ok(csv.split('\n')[0].startsWith('appid,name,favorite,status,tags'));
    const h2 = harness(); await h2.post('import', { text: json });
    assert.deepStrictEqual((await h2.post('list', {})).games.map((g) => [g.appid, g.status]).sort(), [[1, 'to-play'], [2, 'to-finish'], [3, null]]);
});

test('22.17: CSV import of your own list: collections come from a column, a bad row or a repeated AppID refuses the whole file', async () => {
    const h = harness();
    const csv = 'appid,name,favorite,status,tags,notes,collections\n10,Ten,yes,to-watch,rpg;coop,note one,Weekend;Backlog\n11,Eleven,,,,,Backlog\n';
    const r = await h.post('import', { format: 'csv', text: csv }); assert.strictEqual(r.games, 2);
    const st = await h.get('state'); assert.deepStrictEqual(st.collections.map((c) => [c.name, c.count]).sort(), [['Backlog', 2], ['Weekend', 1]]);
    const c10 = (await h.post('game', { appid: 10 })).mine; assert.deepStrictEqual([c10.favorite, c10.status, c10.tags], [true, 'to-watch', ['rpg', 'coop']]);
    const before = JSON.stringify(await h.post('list', {}));
    for (const [text, re] of [['appid,status\n20,sometime\n', /status must be/], ['appid\n20\n20\n', /appears twice/], ['name\nx\n', /"appid" column/], ['appid,secret\n1,2\n', /unknown column/], ['appid,favorite\n5,maybe\n', /favorite must be/], ['appid\nabc\n', /not valid/]]) await assert.rejects(h.post('import', { format: 'csv', text }), re, text);
    assert.strictEqual(JSON.stringify(await h.post('list', {})), before);
});
