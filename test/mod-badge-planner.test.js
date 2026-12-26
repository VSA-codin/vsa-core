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
const { create } = require('../modules/badge-planner/server');
const P = require('../modules/badge-planner/planner');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-badge-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const T0 = Date.parse('2026-12-05T12:00:00Z');
const DAY = 86400000;
function harness(clock = { t: T0 }) {
    const dir = fs.mkdtempSync(path.join(tmp, 'd-'));
    const mod = create({ moduleData: dir, deps: { now: () => clock.t } });
    return { mod, dir, clock, post: (route, body) => mod.handle({ method: 'POST', route, body }), get: (route) => mod.handle({ method: 'GET', route }) };
}
const cards = (list) => list.map((owned, index) => ({ index, owned }));
const priced = (list, currency = 'EUR') => list.map((price, index) => ({ index, price, currency }));

test('unknown is not zero: a new set is neither complete nor missing, and has no cost total', async () => {
    const h = harness();
    const r = await h.post('set', { appid: 730, name: 'Test', size: 5 });
    assert.strictEqual(r.set.status.complete, null);
    assert.strictEqual(r.set.status.fullSets, null);
    assert.strictEqual(r.set.status.progressPct, null);
    assert.strictEqual(r.set.cost.exact, false);
    assert.strictEqual(r.set.cost.total, null);
    assert.strictEqual(r.set.cost.unknownOwned.length, 5);
});

test('counts and prices give missing cards and an exact cost only when everything is known, in one currency', async () => {
    const h = harness();
    await h.post('set', { appid: 730, name: 'Test', size: 5 });
    await h.post('cards', { key: '730:regular', cards: cards([1, 0, 2, 0, 1]) });
    let st = (await h.get('state')).sets[0];
    assert.strictEqual(st.status.complete, false);
    assert.strictEqual(st.status.missingTypes, 2);
    assert.strictEqual(st.status.fullSets, 0);
    assert.strictEqual(st.cost.exact, false, 'no prices yet');
    assert.strictEqual(st.cost.total, null);
    await h.post('cards', { key: '730:regular', cards: priced([0.1, 0.25, 0.1, 0.5, 0.1]) });
    st = (await h.get('state')).sets[0];
    assert.strictEqual(st.cost.exact, true);
    assert.strictEqual(st.cost.total, 0.75);
    assert.strictEqual(st.cost.currency, 'EUR');
    assert.deepStrictEqual(st.cost.need.map((n) => n.index), [1, 3]);
    // a price in another currency for a needed card: no total, and the known part is not offered as a sum across currencies
    await h.post('cards', { key: '730:regular', cards: [{ index: 3, price: 0.5, currency: 'USD' }] });
    st = (await h.get('state')).sets[0];
    assert.strictEqual(st.cost.total, null);
    assert.deepStrictEqual(st.cost.mixedCurrencies.sort(), ['EUR', 'USD']);
    assert.strictEqual(st.cost.knownPart, null);
});

test('n more full sets: copies needed per card; fullSets counts what is held', async () => {
    const h = harness();
    await h.post('set', { appid: 1, size: 3 });
    await h.post('cards', { key: '1:regular', cards: cards([2, 1, 0]).concat(priced([1, 2, 4]).map((p) => p)) });
    const c = await h.post('cost', { key: '1:regular', n: 2 });
    assert.strictEqual(c.copiesNeeded, 0 + 1 + 2);
    assert.strictEqual(c.total, 2 * 1 + 4 * 2);
    assert.strictEqual((await h.get('state')).sets[0].status.fullSets, 0);
    await assert.rejects(h.post('cost', { key: '1:regular', n: 0 }), (e) => e.status === 400);
});

test('bad input is refused with 400 and nothing is stored', async () => {
    const h = harness();
    await h.post('set', { appid: 5, size: 3 });
    for (const bad of [[{ index: 3, owned: 1 }], [{ index: 0, owned: -1 }], [{ index: 0, owned: 1.5 }], [{ index: 0, owned: 'abc' }], [{ index: 0, price: 1 }], [{ index: 0, price: -1, currency: 'EUR' }], [{ index: 0, price: 1, currency: 'EURO' }], [{ index: 0, bogus: 1 }], [], [{ index: 0, price: 1, currency: 'EUR', priceAt: T0 + 5 * DAY }]]) {
        await assert.rejects(h.post('cards', { key: '5:regular', cards: bad }), (e) => e.status === 400, JSON.stringify(bad));
    }
    for (const bad of [{ appid: 0, size: 3 }, { appid: 'x', size: 3 }, { appid: 5, size: 0 }, { appid: 5, size: 31 }, { appid: 5, size: 3, kind: 'gold' }, { appid: 5, size: 3, extra: 1 }, { appid: 5, size: 3, cardNames: 'x' }]) {
        await assert.rejects(h.post('set', bad), (e) => e.status === 400, JSON.stringify(bad));
    }
    await assert.rejects(h.post('cards', { key: '9:regular', cards: cards([1]) }), (e) => e.status === 404);
    assert.deepStrictEqual((await h.get('state')).sets[0].cards.map((c) => c.owned), [null, null, null]);
});

test('prototype names as keys or ids are not special', async () => {
    const h = harness();
    for (const key of ['__proto__', 'constructor', 'toString', '__proto__:regular']) await assert.rejects(h.post('cards', { key, cards: cards([1]) }), (e) => e.status === 404);
    await assert.rejects(h.post('watch', { watch: { key: '__proto__:regular', target: 1, currency: 'EUR' } }), (e) => e.status === 400);
    await assert.rejects(h.post('boosters/delete', { id: '__proto__' }), (e) => e.status === 404);
    await h.post('set', { appid: 1, size: 2, name: '__proto__' });
    assert.strictEqual(({}).polluted, undefined);
});

test('names are plain text: markup and control characters do not survive', async () => {
    const h = harness();
    const r = await h.post('set', { appid: 7, size: 2, name: '<img src=x onerror=alert(1)>Set‮', cardNames: ['<b>a</b>', 'b\u0000c'] });
    assert.ok(!/[<>‮\u0000]/.test(JSON.stringify(r.set.name) + JSON.stringify(r.set.cards.map((c) => c.name))));
});

test('watch: reached only with an exact, fresh, single-currency cost; stale and unknown are not "not reached"', async () => {
    const h = harness();
    await h.post('set', { appid: 3, size: 2 });
    let w = await h.post('watch', { watch: { key: '3:regular', target: 1, currency: 'EUR' } });
    assert.strictEqual(w.result.state, 'unknown');
    await h.post('cards', { key: '3:regular', cards: [{ index: 0, owned: 0, price: 0.4, currency: 'EUR' }, { index: 1, owned: 1, price: 0.5, currency: 'EUR' }] });
    w = await h.post('watch', { watch: { key: '3:regular', target: 1, currency: 'EUR' } });
    assert.strictEqual(w.result.state, 'reached');
    w = await h.post('watch', { watch: { key: '3:regular', target: 0.2, currency: 'EUR' } });
    assert.strictEqual(w.result.state, 'above');
    h.clock.t = T0 + 8 * DAY;
    w = await h.post('watch', { watch: { key: '3:regular', target: 1, currency: 'EUR', maxAgeDays: 7 } });
    assert.strictEqual(w.result.state, 'stale');
    w = await h.post('watch', { watch: { key: '3:regular', target: 1, currency: 'USD' } });
    assert.strictEqual(w.result.state, 'unknown', 'the price is in EUR, the watch in USD');
    await h.post('cards', { key: '3:regular', cards: [{ index: 0, owned: 1 }] });
    assert.strictEqual((await h.post('watch', { watch: { key: '3:regular', target: 1, currency: 'EUR' } })).result.state, 'complete');
    await assert.rejects(h.post('watch', { watch: { key: '99:regular', target: 1, currency: 'EUR' } }), (e) => e.status === 404);
    await h.post('watch/delete', { key: '3:regular' });
    await assert.rejects(h.post('watch/delete', { key: '3:regular' }), (e) => e.status === 404);
});

test('XP plan: assumptions are in the answer; cheapest craft per XP first; unknown things are left out with the reason', async () => {
    const h = harness();
    await h.post('set', { appid: 10, name: 'Cheap', size: 2 });
    await h.post('set', { appid: 20, name: 'Dear', size: 2 });
    await h.post('set', { appid: 30, name: 'NoLevel', size: 2 });
    await h.post('set', { appid: 40, name: 'NoPrice', size: 2 });
    await h.post('cards', { key: '10:regular', cards: [{ index: 0, owned: 1, price: 0.1, currency: 'EUR' }, { index: 1, owned: 0, price: 0.2, currency: 'EUR' }] });
    await h.post('cards', { key: '20:regular', cards: [{ index: 0, owned: 0, price: 1, currency: 'EUR' }, { index: 1, owned: 0, price: 1, currency: 'EUR' }] });
    await h.post('cards', { key: '30:regular', cards: [{ index: 0, owned: 1, price: 1, currency: 'EUR' }, { index: 1, owned: 1, price: 1, currency: 'EUR' }] });
    await h.post('cards', { key: '40:regular', cards: [{ index: 0, owned: 0 }, { index: 1, owned: 0 }] });
    for (const k of ['10:regular', '20:regular', '40:regular']) await h.post('level', { key: k, level: 0 });
    const p = await h.post('plan', { targetXp: 200, currency: 'EUR' });
    assert.strictEqual(p.estimate, true);
    assert.ok(p.assumptionNote.includes('assumptions'));
    assert.deepStrictEqual(p.assumptions, { xpPerLevel: 100, regularMaxLevel: 5, foilMaxLevel: 1 });
    assert.strictEqual(p.reached, true);
    assert.strictEqual(p.xp, 200);
    assert.deepStrictEqual(p.steps.map((s) => [s.key, s.toLevel]), [['10:regular', 1], ['10:regular', 2]]);
    assert.strictEqual(p.steps[0].cost, 0.2, 'only the card that is not held');
    assert.strictEqual(p.steps[1].cost, 0.3, 'the second set needs both cards again');
    assert.strictEqual(p.totalCost, 0.5);
    const why = Object.fromEntries(p.excluded.map((e) => [e.key, e.reason]));
    assert.match(why['30:regular'], /level/);
    assert.match(why['40:regular'], /no price/);
    const usd = await h.post('plan', { targetXp: 100, currency: 'USD' });
    assert.strictEqual(usd.steps.length, 0);
    assert.strictEqual(usd.reached, false);
    await assert.rejects(h.post('plan', { targetXp: 0, currency: 'EUR' }), (e) => e.status === 400);
    await assert.rejects(h.post('plan', { targetXp: 100 }), (e) => e.status === 400);
});

test('assumptions can be changed, are validated, and change the plan; the note says they are not Steam data', async () => {
    const h = harness();
    await h.post('set', { appid: 10, size: 1 });
    await h.post('cards', { key: '10:regular', cards: [{ index: 0, owned: 5, price: 1, currency: 'EUR' }] });
    await h.post('level', { key: '10:regular', level: 4 });
    assert.strictEqual((await h.post('plan', { targetXp: 100, currency: 'EUR' })).steps.length, 1);
    await h.post('assumptions', { assumptions: { regularMaxLevel: 4 } });
    const p = await h.post('plan', { targetXp: 100, currency: 'EUR' });
    assert.strictEqual(p.steps.length, 0);
    assert.match(p.excluded[0].reason, /maximum/);
    await h.post('assumptions', { assumptions: { xpPerLevel: 50, regularMaxLevel: 5 } });
    assert.strictEqual((await h.post('plan', { targetXp: 50, currency: 'EUR' })).steps[0].xp, 50);
    for (const bad of [{ xpPerLevel: 0 }, { xpPerLevel: 1.5 }, { regularMaxLevel: 99 }, { other: 1 }]) await assert.rejects(h.post('assumptions', { assumptions: bad }), (e) => e.status === 400);
    await assert.rejects(h.post('level', { key: '10:regular', level: 9 }), (e) => e.status === 400);
});

test('CSV import: a good file sets counts and prices with their source; one bad row refuses the whole file', async () => {
    const h = harness();
    const csv = 'appid,kind,set,size,card,owned,price,currency,date\n730,regular,Counter,5,Card A,2,0.10,EUR,2026-12-01\n730,regular,,,"Card, B",0,0.20,EUR,2026-12-01\n730,regular,,,Card C,,,,\n';
    const r = await h.post('import', { format: 'csv', text: csv });
    assert.strictEqual(r.sets, 1);
    const s = (await h.get('state')).sets[0];
    assert.strictEqual(s.name, 'Counter');
    assert.strictEqual(s.cards.length, 3);
    assert.deepStrictEqual(s.cards.map((c) => c.owned), [2, 0, null]);
    assert.strictEqual(s.cards[1].name, 'Card, B');
    assert.strictEqual(s.cards[0].ownedSource, 'csv');
    assert.strictEqual(s.cards[0].priceSource, 'csv');
    assert.strictEqual(s.cards[0].priceAt, Date.parse('2026-12-01T12:00:00Z'));
    const bad = 'appid,card,owned,price,currency\n730,A,1,0.1,EUR\n731,B,x,,\n732,C,1,0.1,\n';
    await assert.rejects(h.post('import', { format: 'csv', text: bad }), (e) => e.status === 400 && /line 3/.test(e.message) && /line 4/.test(e.message));
    assert.strictEqual((await h.get('state')).sets.length, 1, 'nothing from the bad file was added');
    await assert.rejects(h.post('import', { format: 'csv', text: 'appid,card\n"open,1' }), (e) => e.status === 400);
    await assert.rejects(h.post('import', { format: 'csv', text: 'card,owned\nA,1' }), (e) => e.status === 400);
    await assert.rejects(h.post('import', { format: 'xml', text: '' }), (e) => e.status === 400);
    await assert.rejects(h.post('import', { format: 'csv', text: 'a'.repeat(P.MAX_IMPORT_BYTES + 1) }), (e) => e.status === 400 || e.status === 413);
});

test('JSON import and export round-trip; CSV export defuses formulas', async () => {
    const h = harness();
    const doc = { sets: [{ appid: 440, kind: 'foil', name: '=HYPERLINK("x")', cards: [{ name: '+cmd', owned: 1, price: 2, currency: 'USD' }, { name: 'b', owned: null }] }] };
    await h.post('import', { format: 'json', text: JSON.stringify(doc) });
    const csv = (await h.post('export', { format: 'csv' })).text;
    assert.ok(csv.includes("'=HYPERLINK") && csv.includes("'+cmd"));
    const json = JSON.parse((await h.post('export', { format: 'json' })).text);
    assert.strictEqual(json.sets[0].kind, 'foil');
    assert.strictEqual(json.sets[0].cards[1].owned, null, 'unknown stays null in the export, not 0');
    const h2 = harness();
    await h2.post('import', { format: 'json', text: JSON.stringify(json) });
    assert.deepStrictEqual((await h2.get('state')).sets[0].cards.map((c) => c.owned), [1, null]);
    await assert.rejects(h.post('import', { format: 'json', text: '{"sets":[{"appid":1,"cards":[]}]}' }), (e) => e.status === 400);
    await assert.rejects(h.post('import', { format: 'json', text: 'nope' }), (e) => e.status === 400);
});

test('booster register: manual entries with optional cost; summary by game; bad dates and setKey refused; no automatic entries', async () => {
    const h = harness();
    await h.post('boosters/add', { booster: { appid: 730, date: '2026-12-01', qty: 3, costAmount: 0.3, costCurrency: 'EUR', setKey: '730:regular' } });
    await h.post('boosters/add', { booster: { appid: 730, qty: 2 } });
    const r = await h.post('boosters/add', { booster: { appid: 440, date: '2026-12-02', qty: 1, costAmount: 1, costCurrency: 'USD' } });
    const s = r.summary.find((x) => x.appid === 730);
    assert.strictEqual(s.qty, 5);
    assert.deepStrictEqual(s.costs, { EUR: 0.3 });
    assert.strictEqual(s.uncostedQty, 2);
    assert.strictEqual(s.last, '2026-12-05', 'the date defaults to today');
    for (const bad of [{ appid: 1, date: '2026-02-30' }, { appid: 1, date: 'x' }, { appid: 1, qty: 0 }, { appid: 1, setKey: '2:regular' }, { appid: 1, costAmount: 1 }, { appid: 1, extra: 1 }, { qty: 1 }]) await assert.rejects(h.post('boosters/add', { booster: bad }), (e) => e.status === 400, JSON.stringify(bad));
    const id = (await h.get('state')).boosters[0].id;
    await h.post('boosters/delete', { id });
    assert.strictEqual((await h.get('state')).boosters.length, 2);
});

test('history: one entry per change of counts, and completion is visible; unknown stays unknown', async () => {
    const h = harness();
    await h.post('set', { appid: 8, size: 2 });
    await h.post('cards', { key: '8:regular', cards: cards([1, 0]) });
    h.clock.t += DAY;
    await h.post('cards', { key: '8:regular', cards: cards([1, 0]) });      // same counts: no new entry
    h.clock.t += DAY;
    await h.post('cards', { key: '8:regular', cards: cards([1, 1]) });
    const hist = await h.post('history', { key: '8:regular' });
    assert.deepStrictEqual(hist.entries.map((e) => e.complete), [null, false, true]);
    assert.ok(hist.note.includes('not that nothing happened'));
});

test('report: totals only from sets with a fully known cost; held XP uses the assumptions; JSON format', async () => {
    const h = harness();
    await h.post('set', { appid: 1, size: 1 }); await h.post('set', { appid: 2, size: 1 }); await h.post('set', { appid: 3, size: 1 });
    await h.post('cards', { key: '1:regular', cards: [{ index: 0, owned: 0, price: 2, currency: 'EUR' }] });
    await h.post('cards', { key: '2:regular', cards: [{ index: 0, owned: 0 }] });
    await h.post('cards', { key: '3:regular', cards: [{ index: 0, owned: 3 }] });
    await h.post('level', { key: '3:regular', level: 3 });
    const r = await h.post('report', {});
    assert.deepStrictEqual(r.summary.costToCompleteByCurrency, { EUR: 2 });
    assert.strictEqual(r.summary.sets, 3);
    assert.strictEqual(r.summary.complete, 1);
    assert.strictEqual(r.summary.incomplete, 2);
    assert.strictEqual(r.summary.xpFromHeldSets, 200, '3 full sets but only 2 levels left under the assumed maximum of 5');
    assert.ok(r.summary.costNote.includes('fully known'));
    const j = await h.post('report', { format: 'json' });
    assert.ok(JSON.parse(j.text).assumptionNote);
});

test('state survives a restart; a damaged file is set aside and reported, not crashed on', async () => {
    const h = harness();
    await h.post('set', { appid: 11, size: 2, name: 'Keep' });
    await h.post('cards', { key: '11:regular', cards: [{ index: 0, owned: 4, price: 1, currency: 'EUR', priceSource: 'shop page' }] });
    await h.post('level', { key: '11:regular', level: 2 });
    h.mod.stop();
    const again = create({ moduleData: h.dir, deps: { now: () => T0 } });
    const st = await again.handle({ method: 'GET', route: 'state' });
    assert.strictEqual(st.sets[0].name, 'Keep');
    assert.strictEqual(st.sets[0].cards[0].owned, 4);
    assert.strictEqual(st.sets[0].cards[0].priceSource, 'shop page');
    assert.strictEqual(st.sets[0].badgeLevel, 2);
    assert.strictEqual(st.sets[0].cards[1].owned, null);
    fs.writeFileSync(path.join(h.dir, 'badge-planner.json'), '{not json');
    const broken = create({ moduleData: h.dir, deps: { now: () => T0 } });
    const b = await broken.handle({ method: 'GET', route: 'state' });
    assert.strictEqual(b.damaged, true);
    assert.deepStrictEqual(b.sets, []);
    assert.ok(fs.existsSync(path.join(h.dir, 'badge-planner.json.damaged')));
});

test('limits: sets, cards per set, oversized bodies and unknown routes', async () => {
    const h = harness();
    await assert.rejects(h.post('set', { appid: 1, size: P.MAX_CARDS + 1 }), (e) => e.status === 400);
    await assert.rejects(h.post('import', { format: 'json', text: 'x'.repeat(700000) }), (e) => e.status === 413);
    await assert.rejects(h.post('nope', {}), (e) => e.status === 404);
    await assert.rejects(h.mod.handle({ method: 'DELETE', route: 'set' }), (e) => e.status === 405);
    assert.throws(() => create({}), /data folder/);
});

test('the module asks for no capability and has no network or process code', () => {
    const dir = path.join(__dirname, '..', 'modules', 'badge-planner');
    const m = JSON.parse(fs.readFileSync(path.join(dir, 'module.json'), 'utf8'));
    assert.deepStrictEqual(m.needs, []);
    assert.strictEqual(m.network, undefined);
    for (const f of ['server.js', 'planner.js']) {
        const src = fs.readFileSync(path.join(dir, f), 'utf8');
        assert.ok(!/require\(['"](https?|net|child_process|dgram|tls|worker_threads)['"]\)/.test(src), f);
        assert.ok(!/\bfetch\(|XMLHttpRequest|eval\(|new Function/.test(src), f);
    }
});
