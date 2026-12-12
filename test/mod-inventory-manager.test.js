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
const { create } = require('../modules/inventory-manager/server');
const I = require('../modules/inventory-manager/inventory');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-inv-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const T0 = Date.parse('2026-12-05T12:00:00Z');
const DAY = 86400000;
function harness(clock = { t: T0 }, dir = fs.mkdtempSync(path.join(tmp, 'd-'))) {
    const mod = create({ moduleData: dir, deps: { now: () => clock.t } });
    return { mod, dir, clock, post: (route, body) => mod.handle({ method: 'POST', route, body }), get: (route) => mod.handle({ method: 'GET', route }) };
}

test('every item has a source and a time; an empty quantity is not known, not zero', async () => {
    const h = harness();
    const a = await h.post('item', { appid: 730, type: 'card', name: 'Card A', qty: 2 });
    const b = await h.post('item', { appid: 730, type: 'card', name: 'Card B' });
    assert.strictEqual(a.item.qty, 2); assert.strictEqual(a.item.qtySource, 'manual'); assert.strictEqual(a.item.qtyAt, T0);
    assert.strictEqual(b.item.qty, null); assert.strictEqual(b.item.qtySource, null); assert.strictEqual(b.item.qtyAt, null);
    const zero = await h.post('item', { appid: 730, type: 'card', name: 'Card C', qty: 0 });
    assert.strictEqual(zero.item.qty, 0);
    await assert.rejects(h.post('item', { appid: 730, name: 'X', qty: -1 }), /qty must be/);
    await assert.rejects(h.post('item', { appid: 730, name: 'X', qty: 1.5 }), /qty must be/);
    await assert.rejects(h.post('item', { appid: 730, name: '' }), /name is needed/);
    await assert.rejects(h.post('item', { appid: 730, name: 'X', type: 'weapon' }), /type must be/);
});

test('grouping: by type and by game; unknown quantities are counted apart, never as zero', async () => {
    const h = harness();
    await h.post('item', { appid: 1, type: 'card', name: 'A', qty: 3 });
    await h.post('item', { appid: 1, type: 'card', name: 'B' });
    await h.post('item', { appid: 2, type: 'booster-pack', name: 'P', qty: 1 });
    const g = (await h.get('state')).groups;
    assert.deepStrictEqual(g.byType.find((x) => x.type === 'card'), { type: 'card', lines: 2, qty: 3, unknown: 1 });
    assert.deepStrictEqual(g.byApp.map((x) => [x.appid, x.qty, x.unknown]), [[1, 3, 1], [2, 1, 0]]);
});

test('duplicates are only items with a quantity of two or more; the same name in other games is listed to check', async () => {
    const h = harness();
    await h.post('item', { appid: 1, type: 'card', name: 'Hero', qty: 4 });
    await h.post('item', { appid: 1, type: 'card', name: 'Solo', qty: 1 });
    await h.post('item', { appid: 1, type: 'card', name: 'Unknown' });
    await h.post('item', { appid: 2, type: 'card', name: 'hero  ', qty: 1 });
    const st = await h.get('state');
    assert.deepStrictEqual(st.duplicates.map((d) => [d.name, d.extra]), [['Hero', 3]]);
    assert.deepStrictEqual(st.sameNameElsewhere.map((d) => d.appids), [[1, 2]]);
});

test('an estimate needs a known quantity and a price with currency, source and date; currencies are never added', async () => {
    const clock = { t: T0 }; const h = harness(clock);
    await h.post('item', { appid: 1, type: 'card', name: 'A', qty: 2, price: '0,10', currency: 'eur', priceSource: 'my notes', priceDate: '2026-12-01' });
    await h.post('item', { appid: 1, type: 'card', name: 'B', qty: 1, price: 1, currency: 'USD', priceSource: 'my notes', priceDate: '2026-12-02' });
    await h.post('item', { appid: 1, type: 'card', name: 'C', qty: 5 });
    await h.post('item', { appid: 1, type: 'card', name: 'D', price: 3, currency: 'EUR', priceSource: 's' });
    const e = (await h.get('state')).estimate;
    assert.deepStrictEqual(e.totals.map((t) => [t.currency, t.total]).sort(), [['EUR', 0.2], ['USD', 1]]);
    assert.deepStrictEqual(e.leftOut.map((l) => [l.name, l.reason]).sort(), [['C', 'no price'], ['D', 'quantity not known']]);
    assert.strictEqual(e.complete, false);
    clock.t += 60 * DAY;
    assert.strictEqual((await h.get('state')).estimate.totals.find((t) => t.currency === 'EUR').stale, 1);
    await assert.rejects(h.post('item', { appid: 1, type: 'card', name: 'E', qty: 1, price: 1, currency: 'EUR' }), /source/);
    await assert.rejects(h.post('item', { appid: 1, type: 'card', name: 'E', qty: 1, price: 1, currency: 'EURO', priceSource: 's' }), /currency/);
    await assert.rejects(h.post('item', { appid: 1, type: 'card', name: 'E', qty: 1, price: 'abc', currency: 'EUR', priceSource: 's' }), /price must be/);
    await assert.rejects(h.post('item', { appid: 1, type: 'card', name: 'E', qty: 1, price: 1, currency: 'EUR', priceSource: 's', priceDate: '5 Dec' }), /date must look/);
});

test('private identifiers are removed on the way in and on the way out', async () => {
    const h = harness();
    const r = await h.post('item', { appid: 1, type: 'other', name: 'Gift from 76561198000000000', note: 'see https://steamcommunity.com/id/someone/inventory and assetid: 123456789' });
    assert.ok(!/7656119\d{10}/.test(r.item.name) && !/steamcommunity/.test(r.item.note) && !/123456789/.test(r.item.note));
    assert.ok(r.item.name.includes('[id removed]'));
    assert.strictEqual(I.redact('a 76561198123456789 b'), 'a [id removed] b');
    const csv = (await h.post('export', { format: 'csv' })).text; const json = (await h.post('export', { format: 'json' })).text;
    for (const t of [csv, json]) assert.ok(!/7656119\d{10}|steamcommunity|assetid/.test(t));
});

test('import: CSV and JSON, a source on every quantity, nothing outside the file touched, and the history logs changes only', async () => {
    const clock = { t: T0 }; const h = harness(clock);
    await h.post('item', { appid: 9, type: 'card', name: 'Keep', qty: 7 });
    const csv = 'appid,type,name,qty,price,currency,price_source,price_date,watched\n1,card,A,2,0.5,EUR,my sheet,2026-12-01,yes\n1,card,B,,,,,,\n';
    const r = await h.post('import', { format: 'csv', text: csv });
    assert.strictEqual(r.added, 2);
    let st = await h.get('state');
    assert.strictEqual(st.items.length, 3);
    assert.strictEqual(st.items.find((i) => i.name === 'Keep').qty, 7);
    assert.strictEqual(st.items.find((i) => i.name === 'A').qtySource, 'csv');
    assert.strictEqual(st.items.find((i) => i.name === 'B').qty, null);
    assert.deepStrictEqual(st.watched.map((w) => w.name), ['A']);
    clock.t += 1000;
    const again = await h.post('import', { format: 'csv', text: csv });
    assert.strictEqual(again.updated, 2);
    const hist = await h.post('history', {});
    assert.strictEqual(hist.entries.filter((e) => e.key === '1:card:a').length, 1, 'the same quantity is not logged twice');
    const json = (await h.post('export', { format: 'json' })).text;
    const h2 = harness(); await h2.post('import', { format: 'json', text: json });
    assert.deepStrictEqual((await h2.get('state')).items.map((i) => [i.key, i.qty, i.price && i.price.amount]), st.items.map((i) => [i.key, i.qty, i.price && i.price.amount]));
});

test('a bad file changes nothing, and the same item twice in one file refuses the whole file', async () => {
    const h = harness();
    await h.post('item', { appid: 1, type: 'card', name: 'A', qty: 1 });
    const before = JSON.stringify((await h.get('state')).items);
    await assert.rejects(h.post('import', { format: 'csv', text: 'appid,name,qty\n2,X,1\n3,Y,-5\n' }), /row 3.*nothing was changed/);
    await assert.rejects(h.post('import', { format: 'csv', text: 'appid,name,qty\n2,X,1\n2,x,2\n' }), /appears twice/);
    await assert.rejects(h.post('import', { format: 'csv', text: 'appid,name,assetid\n2,X,1\n' }), /unknown column "assetid"/);
    await assert.rejects(h.post('import', { format: 'csv', text: 'name\nX\n' }), /"appid" column/);
    await assert.rejects(h.post('import', { format: 'json', text: '{"format":"vsa-core-inventory","items":[{"appid":1,"name":"ok","qty":1},{"appid":"x","name":"bad"}]}' }), /nothing was changed/);
    await assert.rejects(h.post('import', { format: 'json', text: '[]' }), /not a "vsa-core-inventory" file/);
    assert.strictEqual(JSON.stringify((await h.get('state')).items), before);
});

test('CSV export defuses formulas and quotes cells', async () => {
    const h = harness();
    await h.post('item', { appid: 1, type: 'other', name: '=SUM(A1)', qty: 1, note: 'a,"b"' });
    const csv = (await h.post('export', { format: 'csv' })).text;
    assert.ok(csv.includes("'=SUM(A1)"));
    assert.ok(csv.includes('"a,""b"""'));
});

test('watch, delete and history per item; a restart keeps the data and when it was read', async () => {
    const clock = { t: T0 }; const dir = fs.mkdtempSync(path.join(tmp, 'r-'));
    const a = harness(clock, dir);
    const { item } = await a.post('item', { appid: 1, type: 'card', name: 'A', qty: 1 });
    clock.t += 1000; await a.post('item', { appid: 1, type: 'card', name: 'A', qty: 3 });
    await a.post('watch', { key: item.key, watched: true });
    const b = harness(clock, dir);
    const st = await b.get('state');
    assert.strictEqual(st.items[0].qty, 3); assert.strictEqual(st.items[0].qtyAt, T0 + 1000); assert.strictEqual(st.items[0].watched, true);
    const hist = await b.post('history', { key: item.key });
    assert.deepStrictEqual(hist.entries.map((e) => [e.from, e.to]), [[undefined, 1], [1, 3]]);
    await b.post('item/delete', { key: item.key });
    assert.strictEqual((await b.get('state')).items.length, 0);
    await assert.rejects(b.post('item/delete', { key: item.key }), /No such item/);
    await assert.rejects(b.post('watch', { key: 'nope' }), /No such item/);
});

test('a damaged data file is moved aside and the module starts empty', async () => {
    const dir = fs.mkdtempSync(path.join(tmp, 'bad-'));
    fs.writeFileSync(path.join(dir, 'inventory.json'), '{broken');
    const st = await harness({ t: T0 }, dir).get('state');
    assert.strictEqual(st.damaged, true); assert.strictEqual(st.items.length, 0);
    assert.ok(fs.existsSync(path.join(dir, 'inventory.json.damaged')));
});

test('markup in names is removed; methods and sizes are checked', async () => {
    const h = harness();
    const r = await h.post('item', { appid: 1, name: '<i>Name</i><script>x()</script>', qty: 1 });
    assert.strictEqual(r.item.name, 'Name');
    await assert.rejects(h.mod.handle({ method: 'GET', route: 'item' }), /Use POST/);
    await assert.rejects(h.post('nope', {}), /Unknown route/);
    await assert.rejects(h.post('item', { appid: 1, name: 'a', note: 'x'.repeat(700000) }), /Too much data/);
});

test('no capability, no network code, no trading words in the code', () => {
    const dir = path.join(__dirname, '..', 'modules', 'inventory-manager');
    const m = JSON.parse(fs.readFileSync(path.join(dir, 'module.json'), 'utf8'));
    assert.deepStrictEqual(m.needs, []);
    assert.strictEqual(m.network, undefined);
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
        const src = fs.readFileSync(path.join(dir, f), 'utf8').replace(/\/\/.*$/gm, '');
        assert.ok(!/\b(fetch|https?\.request|net\.connect|child_process|XMLHttpRequest|WebSocket)\b/.test(src), f);
        assert.ok(!/tradeoffer|sellitem|createlisting|steamLogin|accessToken/i.test(src), f);
    }
});
