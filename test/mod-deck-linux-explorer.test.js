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
const { create } = require('../modules/deck-linux-explorer/server');
const C = require('../modules/deck-linux-explorer/compat');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-deck-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const T0 = Date.parse('2026-12-05T12:00:00Z'); const DAY = 86400000;
// INVENTED fixture in the documented shape (not a recorded Steam answer).
const store = (appid, platforms) => JSON.stringify({ [appid]: { success: true, data: { name: 'Game ' + appid, platforms } } });
function harness(clock = { t: T0 }, { reply = store(10, { windows: true, mac: false, linux: true }), withNetwork = true, dir = fs.mkdtempSync(path.join(tmp, 'd-')) } = {}) {
    const calls = []; const state = { reply };
    const fetcher = { get: async (e, p) => { calls.push([e, p]); if (state.reply instanceof Error) throw state.reply; return { status: 200, body: state.reply }; }, blockedUntil: () => 0 };
    const mod = create({ moduleData: dir, deps: Object.assign({ now: () => clock.t }, withNetwork ? { fetcher } : {}) });
    return { mod, dir, calls, state, clock, post: (route, body) => mod.handle({ method: 'POST', route, body }), get: (route) => mod.handle({ method: 'GET', route }) };
}
const entry = (status, extra = {}) => Object.assign({ status, sourceClass: 'community', source: 'a forum thread', date: '2026-11-20' }, extra);

test('adding fetches nothing; an entry needs a status, a source class, a source text and a real date; null clears it', async () => {
    const h = harness(); await h.post('add', { appid: 10, name: 'G' }); assert.strictEqual(h.calls.length, 0);
    const g = (await h.post('entry', { appid: 10, deck: entry('playable'), linux: entry('proton', { sourceClass: 'user' }) })).game;
    assert.deepStrictEqual([g.deck.status, g.deck.sourceClass, g.linux.sourceClass], ['playable', 'community', 'user']);
    for (const bad of [entry('great'), entry('playable', { sourceClass: 'steam' }), entry('playable', { source: '' }), entry('playable', { date: '2026-02-31x' }), entry('playable', { date: undefined }), 'x']) await assert.rejects(h.post('entry', { appid: 10, deck: bad }), (e) => e.status === 400, JSON.stringify(bad));
    await assert.rejects(h.post('entry', { appid: 10, linux: entry('verified') }), /status must be/);
    assert.strictEqual((await h.post('entry', { appid: 10, deck: null })).game.deck, null);
    assert.strictEqual((await h.get('state')).games[0].linux.status, 'proton', 'the other entry was left alone');
});

test('refresh reads only what the store page lists; the store flag and your entry stay separate, and a disagreement is pointed out', async () => {
    const h = harness(); await h.post('add', { appid: 10 }); await h.post('entry', { appid: 10, linux: entry('unsupported') });
    const r = await h.post('refresh', { appid: 10 }); assert.deepStrictEqual(h.calls, [['store.details', { appids: 10, cc: 'us', l: 'english' }]]);
    assert.strictEqual(r.game.store.linux, true); assert.strictEqual(r.game.linux.status, 'unsupported'); assert.strictEqual(r.game.review[0].kind, 'disagree');
    h.state.reply = store(10, { windows: true }); const m = await h.post('refresh', { appid: 10 }); assert.strictEqual(m.game.store.linux, null, 'a missing field is not "no"');
    h.state.reply = JSON.stringify({ 10: { success: false } }); assert.strictEqual((await h.post('refresh', { appid: 10 })).found, false);
});

test('old entries are marked stale; filters work; unknown stays unknown', async () => {
    const clock = { t: T0 }; const h = harness(clock); await h.post('add', { appid: 1 }); await h.post('add', { appid: 2 }); await h.post('add', { appid: 3 });
    await h.post('entry', { appid: 1, deck: entry('verified') }); await h.post('entry', { appid: 2, deck: entry('unknown', { date: '2026-01-01' }) });
    assert.deepStrictEqual((await h.post('filter', { filter: { deck: 'verified' } })).games.map((g) => g.appid), [1]);
    assert.deepStrictEqual((await h.post('filter', { filter: { deck: 'not-entered' } })).games.map((g) => g.appid), [3]);
    assert.deepStrictEqual((await h.post('filter', { filter: { needsReview: true } })).games.map((g) => [g.appid, g.review[0].kind]), [[2, 'stale']]);
    assert.strictEqual((await h.post('filter', { filter: { storeLinux: true } })).total, 0);
});

test('CSV export and import round-trip; a bad row changes nothing; formulas are defused', async () => {
    const h = harness(); await h.post('add', { appid: 10, name: '=1+1' }); await h.post('entry', { appid: 10, deck: entry('playable'), linux: entry('native', { sourceClass: 'official' }) });
    const csv = (await h.post('export', {})).text; assert.ok(csv.includes("'=1+1"));
    const h2 = harness(); await h2.post('import', { text: csv }); assert.deepStrictEqual((await h2.get('state')).games.map((g) => [g.appid, g.deck.status, g.linux.sourceClass]), [[10, 'playable', 'official']]);
    const before = JSON.stringify(await h2.get('state'));
    for (const text of ['appid,deck\n5,playable\n', 'appid\nabc\n', 'appid\n5\n5\n', 'name\nx\n', 'appid,deck,deck_source_class,deck_source,deck_date\n6,odd,user,s,2026-01-01\n']) await assert.rejects(h2.post('import', { text }), (e) => e.status === 400, text);
    assert.strictEqual(JSON.stringify(await h2.get('state')), before);
});

test('failures and persistence: no capability, broker error, unreadable answer; restart keeps data; unknown routes', async () => {
    const off = harness({ t: T0 }, { withNetwork: false }); await off.post('add', { appid: 10 }); await assert.rejects(off.post('refresh', { appid: 10 }), (e) => e.status === 503);
    const h = harness(); await h.post('add', { appid: 10 }); await h.post('entry', { appid: 10, deck: entry('playable') }); await h.post('refresh', { appid: 10 });
    h.state.reply = Object.assign(new Error('Too Many Requests'), { status: 429 }); await assert.rejects(h.post('refresh', { appid: 10 }), (e) => e.status === 429);
    for (const bad of ['nope', '{}', '[]']) { h.state.reply = bad; await assert.rejects(h.post('refresh', { appid: 10 }), (e) => e.status === 502, bad); }
    const again = harness({ t: T0 }, { dir: h.dir }); const g = (await again.get('state')).games[0]; assert.strictEqual(g.deck.status, 'playable'); assert.strictEqual(g.store.linux, true);
    await assert.rejects(again.post('nope', {}), (e) => e.status === 404); await assert.rejects(again.post('refresh', { appid: 99 }), (e) => e.status === 404);
    assert.strictEqual(C.parsePlatforms(store(5, {}), 5).linux, null);
});

test('24.5: the store reading carries a provenance record that Core\'s validator accepts', async () => {
    const prov = require('../src/provenance'); const h = harness(); await h.post('add', { appid: 10 });
    assert.strictEqual((await h.get('state')).games[0].provenance, null); await h.post('refresh', { appid: 10 });
    const rec = (await h.get('state')).games[0].provenance; assert.strictEqual(prov.validate(rec).ok, true); assert.deepStrictEqual([rec.source, rec.status], ['store.details', 'not-verified']);
});
