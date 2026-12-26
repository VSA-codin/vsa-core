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
const { create } = require('../modules/farm-insights/server');
const analysis = require('../modules/farm-insights/analysis');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-farm-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const fresh = () => fs.mkdtempSync(path.join(tmp, 'd-'));
const H = 3600000;
const A = 'aaaaaaaaaaaaaaaa'; const B = 'bbbbbbbbbbbbbbbb';

function item(id, over = {}) {
    return Object.assign({ accountId: id, label: id === A ? 'Alpha' : 'Beta', enabled: true, mode: 'farming', checkedAt: 1, error: null, dropsLeft: 10, games: [{ appid: 730, dropsRemaining: 6, hours: 1.5, playing: true }, { appid: 440, dropsRemaining: 4, hours: 0, playing: false }] }, over);
}

function harness(opts = {}) {
    const clock = { t: 1_800_000_000_000 };
    let current = opts.list || [item(A)];
    const farmRead = { list: async () => { if (opts.denied) throw Object.assign(new Error('403'), { status: 403 }); if (opts.fail) throw new Error('boom'); return current; } };
    const dir = opts.dir || fresh();
    const mod = create({ options: opts.options || {}, moduleData: dir, farmRead, deps: { now: () => clock.t, setInterval: () => ({ unref() {} }), setTimeout: () => ({ unref() {} }), clearInterval() {}, clearTimeout() {} } });
    return { mod, clock, dir, set: (l) => { current = l; }, report: (range = '7d') => mod.handle({ method: 'POST', route: 'report', body: { range } }), call: (route, body, method = 'POST') => mod.handle({ method, route, body }) };
}

test('a reading is stored once; the same reading again is not a duplicate; a change is stored', async () => {
    const h = harness();
    assert.strictEqual((await h.mod.sample()).stored, 1);
    h.clock.t += 15 * 60000;
    assert.strictEqual((await h.mod.sample()).stored, 0, 'nothing changed');
    h.set([item(A, { checkedAt: 2, dropsLeft: 9 })]);
    h.clock.t += 15 * 60000;
    assert.strictEqual((await h.mod.sample()).stored, 1);
    const lines = fs.readFileSync(path.join(h.dir, 'history.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.strictEqual(lines.length, 2);
    assert.strictEqual(lines[1].d, 9);
    assert.strictEqual(lines[1].g, undefined, 'the games list is stored only when it changed');
    assert.ok(!JSON.stringify(lines).includes('Alpha'), 'names are kept apart from the history');
});

test('history survives a restart and the restart does not store the same reading again', async () => {
    const h = harness();
    await h.mod.sample();
    h.mod.stop();
    const again = harness({ dir: h.dir });
    again.clock.t = h.clock.t + 60000;
    assert.strictEqual((await again.mod.sample()).stored, 0);
    const rep = await again.report('24h');
    assert.strictEqual(rep.accounts.length, 1);
    assert.strictEqual(rep.accounts[0].dropsLeft, 10);
    assert.strictEqual(rep.accounts[0].label, 'Alpha');
});

test('an error or a missing reading is never counted as zero drops', async () => {
    const h = harness();
    await h.mod.sample();
    h.clock.t += 20 * 60000;
    h.set([item(A, { checkedAt: 5, dropsLeft: null, error: 'page could not be read' })]);
    await h.mod.sample();
    const rep = await h.report('24h');
    const a = rep.accounts[0];
    assert.strictEqual(a.dropsLeft, 10, 'the last valid reading stays');
    assert.strictEqual(a.lastError, 'page could not be read');
    assert.ok(rep.total.every((v) => v === null || v === 10), 'no zero in the chart');
    assert.ok(!rep.total.includes(0));
    const never = harness({ list: [item(A, { dropsLeft: null, error: 'x', checkedAt: null })] });
    await never.mod.sample();
    assert.strictEqual((await never.report('24h')).accounts[0].dropsLeft, null);
});

test('several accounts: the total exists only where every account has a value', async () => {
    const h = harness({ list: [item(A, { dropsLeft: 10 })] });
    await h.mod.sample();
    h.clock.t += 6 * H;
    h.set([item(A, { checkedAt: 3, dropsLeft: 8 }), item(B, { checkedAt: 3, dropsLeft: 20 })]);
    await h.mod.sample();
    const rep = await h.report('24h');
    assert.strictEqual(rep.accounts.length, 2);
    assert.strictEqual(rep.totalNow, 28);
    const last = rep.total[rep.total.length - 1];
    assert.strictEqual(last, 28);
    assert.strictEqual(rep.total[0], null, 'B had no reading at the start of the range');
    assert.ok(rep.series.every((s) => s.accountId !== undefined));
});

test('retention and size limit: old records are dropped, the newest kept', async () => {
    const h = harness();
    for (let i = 0; i < 4; i++) { h.set([item(A, { checkedAt: i + 1, dropsLeft: 10 - i })]); await h.mod.sample(); h.clock.t += 40 * 24 * H; }
    const jsonl = require('../modules/_shared/store').createJsonl(path.join(h.dir, 'history.jsonl'), { retentionMs: 90 * 24 * H, now: () => h.clock.t });
    const kept = jsonl.compact();
    assert.ok(kept >= 2 && kept <= 3, 'kept ' + kept);
    assert.strictEqual(jsonl.readAll().records.pop().d, 7, 'the newest record is still there');
});

test('a damaged history file: bad lines are skipped, the state says so, the module keeps working', async () => {
    const dir = fresh();
    fs.writeFileSync(path.join(dir, 'history.jsonl'), JSON.stringify({ t: 1_799_999_000_000, a: A, c: 1, d: 5, e: null, en: true, m: 'farming', g: [] }) + '\n{"t":17999999\nnot json\n');
    const h = harness({ dir });
    const state = await h.call('state', {}, 'GET');
    assert.strictEqual(state.damaged, true);
    assert.strictEqual(state.records, 1);
    assert.strictEqual((await h.mod.sample()).stored, 1);
});

test('not granted farmRead: the module reports it instead of failing; other read errors are reported too', async () => {
    const denied = harness({ denied: true });
    await denied.mod.sample();
    assert.strictEqual((await denied.call('state', {}, 'GET')).needsGrant, true);
    const failing = harness({ fail: true });
    await failing.mod.sample();
    const st = await failing.call('state', {}, 'GET');
    assert.strictEqual(st.needsGrant, false);
    assert.strictEqual(st.lastSampleError, 'boom');
});

test('anomalies: stale reading, repeated errors, jump up, no change for a long time', () => {
    const now = 1_800_000_000_000;
    const rec = (hAgo, o) => Object.assign({ t: now - hAgo * H, a: A, c: now - hAgo * H, d: 10, e: null, en: true, m: 'farming' }, o);
    assert.deepStrictEqual(analysis.anomalies([rec(5)], now).map((x) => x.kind), ['stale']);
    assert.deepStrictEqual(analysis.anomalies([rec(0, { c: null })], now).map((x) => x.kind), ['never-read']);
    const errs = [rec(3, { d: null, e: 'x' }), rec(2, { d: null, e: 'x' }), rec(1, { d: null, e: 'x' }), rec(0.5, { d: null, e: 'x' })];
    assert.ok(analysis.anomalies(errs, now).some((x) => x.kind === 'errors' && x.count === 4));
    assert.ok(analysis.anomalies([rec(2, { d: 5 }), rec(1, { d: 20 })], now).some((x) => x.kind === 'jump' && x.from === 5 && x.to === 20));
    assert.ok(!analysis.anomalies([rec(2, { d: 5 }), rec(1, { d: 9 })], now).some((x) => x.kind === 'jump'), 'a small rise is not flagged');
    assert.ok(analysis.anomalies([rec(30, { d: 7 }), rec(10, { d: 7 }), rec(0.2, { d: 7 })], now).some((x) => x.kind === 'stalled'));
    assert.deepStrictEqual(analysis.anomalies([rec(30, { d: 0 }), rec(0.2, { d: 0 })], now), [], 'zero drops left is finished, not stalled');
    assert.deepStrictEqual(analysis.anomalies([rec(1, { en: false, c: null })], now), [], 'farming off: nothing to warn about');
});

test('estimate: only from a real decrease over enough readings, labelled rough', () => {
    const now = 1_800_000_000_000;
    const rec = (hAgo, d) => ({ t: now - hAgo * H, a: A, c: 1, d, e: null, en: true, m: 'farming' });
    assert.deepStrictEqual(analysis.estimate([rec(10, 30), rec(5, 20), rec(0, 10)], now), { perHour: 2, hoursLeft: 5 });
    assert.strictEqual(analysis.estimate([rec(10, 30), rec(0, 30)], now), null);
    assert.strictEqual(analysis.estimate([rec(10, 10), rec(5, 20), rec(0, 30)], now), null, 'rising drops give no estimate');
    assert.strictEqual(analysis.estimate([rec(0.2, 30), rec(0.1, 29), rec(0, 28)], now), null, 'too short a span');
});

test('games table: farming, waiting and finished games from the history', async () => {
    const h = harness();
    await h.mod.sample();
    h.clock.t += 2 * H;
    h.set([item(A, { checkedAt: 9, dropsLeft: 4, games: [{ appid: 440, dropsRemaining: 4, hours: 3, playing: true }] })]);
    await h.mod.sample();
    const games = (await h.report('24h')).accounts[0].games;
    assert.deepStrictEqual(games.map((g) => [g.appid, g.status]), [[440, 'farming'], [730, 'done']]);
});

test('sample-now is limited to once a minute; export holds no logins and marks empty values; formulas are neutralised', async () => {
    const h = harness({ list: [item(A, { label: '=cmd|x' })] });
    const first = await h.call('sample', {});
    assert.strictEqual(first.stored, 1);
    await assert.rejects(() => h.call('sample', {}), (e) => e.status === 429);
    h.clock.t += 61000;
    await h.call('sample', {});
    h.set([item(A, { checkedAt: 7, dropsLeft: null, error: 'bad page', label: '=cmd|x' })]);
    h.clock.t += 61000;
    await h.call('sample', {});
    const csv = (await h.call('export', { range: '24h', format: 'csv' })).text;
    assert.match(csv, /^# /);
    assert.ok(csv.includes("'=cmd|x"), 'a label that looks like a formula gets an apostrophe');
    assert.ok(!/(^|,)=cmd/m.test(csv));
    assert.ok(csv.includes(',,true,bad page'), 'an empty drops value for the failed reading, not 0');
    const json = JSON.parse((await h.call('export', { range: '30d', format: 'json' })).text);
    assert.ok(json.unit.includes('not zero'));
    await assert.rejects(() => h.call('export', { range: 'forever' }), (e) => e.status === 400);
    await assert.rejects(() => h.call('report', { range: 'x' }), (e) => e.status === 400);
});

test('stop clears the timers', () => {
    const cleared = [];
    const mod = create({ moduleData: fresh(), farmRead: { list: async () => [] }, deps: { setInterval: () => 'I', setTimeout: () => 'T', clearInterval: (x) => cleared.push(x), clearTimeout: (x) => cleared.push(x) } });
    mod.stop();
    assert.deepStrictEqual(cleared.sort(), ['I', 'T']);
});

test('23.1: thresholds are validated, error history and drop changes ignore missing readings, parser status and completion are honest', () => {
    const now = 1700000000000; const H = 3600000;
    const rec = (hAgo, d, e = null, extra = {}) => Object.assign({ t: now - hAgo * H, a: 'a'.repeat(16), c: now - hAgo * H, d, e, en: true, m: 'all' }, extra);
    assert.throws(() => analysis.cleanThresholds({ staleHours: 0 }), /staleHours/);
    assert.throws(() => analysis.cleanThresholds({ jump: 'x' }), /jump/);
    assert.deepStrictEqual(analysis.cleanThresholds({ errorRun: 5 }).values, { staleHours: 3, stallHours: 24, jump: 10, errorRun: 5 });
    const list = [rec(10, 9), rec(9, null, 'parse failed'), rec(8, null, 'parse failed'), rec(7, 9), rec(6, 7), rec(5, null, 'timeout'), rec(4, 7)];
    const runs = analysis.errorHistory(list);
    assert.deepStrictEqual(runs.map((r) => [r.count, r.error]), [[2, 'parse failed'], [1, 'timeout']]);
    assert.deepStrictEqual(analysis.dropChanges(list, now - 20 * H).map((c) => [c.from, c.to]), [[9, 7]], 'a gap of errors is not a change');
    assert.strictEqual(analysis.parserStatus(null), null);
    assert.deepStrictEqual(analysis.parserStatus({ p: { s: 'partial', v: 'ok', pv: 2, sc: true, f: 3 } }), { status: 'partial', validation: 'ok', parserVersion: 2, structureChangeSuspected: true, failuresInARow: 3 });
    const out = analysis.report(list.concat([rec(3, null, null, { a: 'b'.repeat(16), en: false })]), { range: '24h', now, thresholds: { errorRun: 2 }, freshHours: 2 });
    assert.strictEqual(out.completion.unknown, 1, 'an account with no valid reading is unknown, not done');
    assert.strictEqual(out.completion.done, 0);
    assert.strictEqual(out.hiddenStale, 2, 'the freshness filter hides accounts whose last valid reading is old');
    assert.strictEqual(out.accounts.length, 0);
    assert.strictEqual(out.accounts.every((a) => a.estimate === null), true);
    assert.throws(() => analysis.report(list, { range: '24h', now, freshHours: 0 }), /freshHours/);
});
