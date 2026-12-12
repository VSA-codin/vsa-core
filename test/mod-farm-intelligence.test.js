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
const { create } = require('../modules/farm-intelligence/server');
const suite = require('../modules/farm-intelligence/suite');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-farmint-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const MIN = 60000; const HOUR = 3600000; const DAY = 24 * HOUR;
const NOW = Date.parse('2026-12-05T12:00:00Z');
const A = '0123456789abcdef'; const B = 'fedcba9876543210';

const farm = (t, a, d, o = {}) => Object.assign({ t, k: 'f', a, c: t, d, e: null, en: true, m: 'farming' }, o);
const stat = (t, a, s) => ({ t, k: 's', a, s });
const beat = (t, mu = 50, l1 = 0.5) => ({ t, k: 'r', mu, l1, cpu: null });
const beats = (from, to, step = 5 * MIN, mu = 50) => { const out = []; for (let t = from; t <= to; t += step) out.push(beat(t, typeof mu === 'function' ? mu(t) : mu)); return out; };
const ov = (records, extra = {}) => suite.overview(records, Object.assign({ range: '7d', now: NOW, intervalMs: 5 * MIN }, extra));

test('empty history: no crash, "no-data", no totals, nothing invented', () => {
    const o = ov([]);
    assert.strictEqual(o.reliability.level, 'no-data');
    assert.strictEqual(o.totals.dropsLeft, null);
    assert.deepStrictEqual(o.accounts, []);
    assert.strictEqual(o.observation.coveragePct, null);
    assert.ok(o.series.every((b) => b.dropsLeftTotal === null && b.validReadPct === null && b.memUsedPct === null && b.observed === false));
    assert.ok(o.origin.includes('Nothing is read from your Steam profile'));
});

test('totals only when every account has a valid reading; a failing account is not counted as zero', () => {
    const base = beats(NOW - 6 * HOUR, NOW);
    let o = ov(base.concat([farm(NOW - HOUR, A, 5), farm(NOW - HOUR, B, null, { e: 'could not read', d: null })]));
    assert.strictEqual(o.totals.dropsLeft, null);
    assert.ok(o.totals.dropsLeftNote.includes('not zero'));
    assert.strictEqual(o.accounts.find((a) => a.accountId === B).reliability, 'unknown');
    assert.strictEqual(o.accounts.find((a) => a.accountId === A).dropsLeft, 5);
    o = ov(base.concat([farm(NOW - HOUR, A, 5), farm(NOW - HOUR, B, 7)]));
    assert.strictEqual(o.totals.dropsLeft, 12);
    assert.strictEqual(o.reliability.level, 'partial', 'coverage of the 7 days is low because the history is 6 hours long');
});

test('reliability: stale when VSA stopped looking; failing after 3 failed reads; stale reading is not "good"', () => {
    const o = ov(beats(NOW - 3 * DAY, NOW - HOUR).concat([farm(NOW - 3 * DAY, A, 5)]));
    assert.strictEqual(o.reliability.level, 'stale');
    assert.strictEqual(o.accounts[0].reliability, 'stale', 'last valid reading is older than 3 h');
    const recs = beats(NOW - 6 * HOUR, NOW).concat([farm(NOW - 5 * HOUR, A, 5), farm(NOW - 3 * HOUR, A, null, { d: null, e: 'x' }), farm(NOW - 2 * HOUR, A, null, { d: null, e: 'y' }), farm(NOW - HOUR, A, null, { d: null, e: 'z' })]);
    const f = ov(recs, { staleHours: 12 });
    assert.strictEqual(f.accounts[0].reliability, 'failing');
    assert.deepStrictEqual(f.accounts[0].readings, { total: 4, valid: 1, failed: 3, validPct: 25 });
    assert.deepStrictEqual(f.accounts[0].errors.map((e) => e.text).sort(), ['x', 'y', 'z']);
});

test('observation: a hole in the heartbeat is unobserved time, not zero and not fine', () => {
    const recs = beats(NOW - 6 * HOUR, NOW - 4 * HOUR).concat(beats(NOW - 2 * HOUR, NOW));
    const obs = ov(recs).observation;
    assert.strictEqual(obs.gaps.length, 1);
    assert.strictEqual(obs.gaps[0].ongoing, false);
    assert.strictEqual(obs.gaps[0].to - obs.gaps[0].from, 2 * HOUR);
    assert.strictEqual(obs.unobservedMs, 2 * HOUR);
    assert.strictEqual(obs.coveragePct, Math.round((4 / 6) * 100));
    const open = ov(beats(NOW - 6 * HOUR, NOW - HOUR)).observation;
    assert.strictEqual(open.gaps[0].ongoing, true);
    assert.strictEqual(open.lastAt, NOW - HOUR);
});

test('drops: decreases between lists are counted as observed, increases separately, games that left the list separately', () => {
    const g = (list) => list.map(([appid, d]) => [appid, d, null, 0]);
    const recs = beats(NOW - 6 * HOUR, NOW).concat([
        farm(NOW - 5 * HOUR, A, 10, { g: g([[1, 6], [2, 4], [3, 2]]) }),
        farm(NOW - 4 * HOUR, A, 7, { g: g([[1, 4], [2, 4], [3, 2]]) }),
        farm(NOW - 3 * HOUR, A, 5, { g: g([[1, 5], [2, 4]]) })
    ]);
    const o = ov(recs);
    const row = (appid) => o.games.find((x) => x.appid === appid);
    assert.strictEqual(row(1).observedDecrease, 2);
    assert.strictEqual(row(1).increases, 1);
    assert.strictEqual(row(2).observedDecrease, 0);
    assert.strictEqual(o.accounts[0].observedDecrease, 2);
    const flow = suite.dropFlow(recs.filter((r) => r.k === 'f'), 0);
    assert.strictEqual(flow.perGame.get(3).leftList, 1);
    assert.strictEqual(flow.perGame.get(3).leftDrops, 2);
    assert.strictEqual(flow.perGame.get(3).observedDecrease, 0, 'leaving the list is not counted as a decrease');
    assert.ok(o.totals.observedDecreaseNote.includes('does not prove'));
});

test('correlation: needs enough events; shows two numbers side by side and says it is no cause', () => {
    const recs = beats(NOW - 2 * DAY, NOW, 5 * MIN, (t) => (Math.floor(t / (30 * MIN)) % 2 === 0 ? 90 : 40));
    const few = [stat(NOW - HOUR, A, 'reconnecting'), stat(NOW - 2 * HOUR, A, 'reconnecting')];
    const c1 = suite.correlate(suite.problemEvents([], few, 0, NOW), recs.filter((r) => r.k === 'r'));
    assert.strictEqual(c1.enough, false);
    assert.strictEqual(c1.highAtEventPct, null);
    assert.match(c1.note, /not enough/);
    const events = []; for (let i = 0; i < 8; i++) events.push(stat(NOW - (i + 1) * 3 * HOUR - 10 * MIN, A, i % 2 ? 'blocked' : 'reconnecting'));
    const c2 = suite.correlate(suite.problemEvents([], events, 0, NOW), recs);
    assert.strictEqual(c2.enough, true);
    assert.strictEqual(c2.withSample, 8);
    assert.ok(Number.isInteger(c2.highAtEventPct) && Number.isInteger(c2.highShareOfSamplesPct));
    assert.match(c2.note, /does not show a cause/);
    assert.ok(!('cause' in c2));
    // statuses that are not trouble are not events
    assert.strictEqual(suite.problemEvents([], [stat(NOW - HOUR, A, 'online'), stat(NOW - HOUR, A, 'queued'), stat(NOW - HOUR, A, 'absent')], 0, NOW).length, 0);
});

test('read errors count once per run, not once per failed reading', () => {
    const f = [farm(1000, A, null, { d: null, e: 'x' }), farm(2000, A, null, { d: null, e: 'x' }), farm(3000, A, 4), farm(4000, A, null, { d: null, e: 'y' })];
    assert.strictEqual(suite.problemEvents(f, [], 0, 10000).length, 2);
});

test('series: ranges 7/30/90 have their buckets; a bucket with no data is null', () => {
    assert.deepStrictEqual(Object.keys(suite.RANGES), ['7d', '30d', '90d']);
    for (const [r, n] of [['7d', 28], ['30d', 30], ['90d', 45]]) assert.strictEqual(ov([], { range: r }).series.length, n, r);
    const recs = beats(NOW - 2 * HOUR, NOW).concat([farm(NOW - HOUR, A, 3)]);
    const s = ov(recs).series;
    const last = s[s.length - 1];
    assert.strictEqual(last.dropsLeftTotal, 3);
    assert.strictEqual(last.observed, true);
    assert.strictEqual(s[0].dropsLeftTotal, null);
    assert.strictEqual(s[0].memUsedPct, null);
    assert.strictEqual(s[0].problems, null, 'no data in the bucket is not "0 problems"');
});

test('a group is a list of account ids: other accounts do not enter totals or the correlation', () => {
    const recs = beats(NOW - HOUR, NOW).concat([farm(NOW - 30 * MIN, A, 2), farm(NOW - 30 * MIN, B, 9), stat(NOW - 20 * MIN, B, 'blocked')]);
    const o = ov(recs, { accounts: [A] });
    assert.strictEqual(o.accounts.length, 1);
    assert.strictEqual(o.totals.dropsLeft, 2);
    assert.strictEqual(o.totals.problemEvents, 0);
    assert.strictEqual(ov(recs).totals.problemEvents, 1);
});

test('bad parameters are RangeErrors', () => {
    for (const bad of [{ range: '1y' }, { staleHours: 0 }, { memLimit: 0 }, { memLimit: 101 }, { loadLimit: -1 }]) assert.throws(() => ov([], bad), RangeError, JSON.stringify(bad));
});

// ---- server ------------------------------------------------------------------------------------------------------------------------

function harness({ farmItems = null, statusItems = null, snapshot = null, denyFarm = false, clock = { t: NOW } } = {}) {
    const dir = fs.mkdtempSync(path.join(tmp, 'd-'));
    const items = { farm: farmItems || [{ accountId: A, label: 'Alpha', enabled: true, mode: 'farming', checkedAt: NOW - MIN, error: null, dropsLeft: 4, games: [{ appid: 440, dropsRemaining: 4, hours: 1.5, playing: true }] }], status: statusItems || [{ accountId: A, label: 'Alpha', status: 'online' }] };
    const fakeOs = { totalmem: () => 1000, freemem: () => 400, cpus: () => [], loadavg: () => [0.4, 0.3, 0.2], uptime: () => 100 };
    const mod = create({
        moduleData: dir,
        farmRead: { list: async () => { if (denyFarm) throw Object.assign(new Error('no'), { status: 403 }); return items.farm; } },
        accountStatusRead: { list: async () => items.status },
        resourceRead: { snapshot: async () => snapshot || { process: { rssBytes: 200 * 1048576 }, disk: { totalBytes: 1000, freeBytes: 250 } } },
        deps: { now: () => clock.t, os: fakeOs, platform: 'linux', setInterval: () => ({ unref() {} }), setTimeout: () => ({ unref() {} }), clearInterval() {}, clearTimeout() {} }
    });
    return { mod, dir, clock, items, post: (route, body) => mod.handle({ method: 'POST', route, body }), get: (route) => mod.handle({ method: 'GET', route }) };
}

test('a look stores farm, status and heartbeat records; an unchanged look stores only the heartbeat', async () => {
    const h = harness();
    assert.strictEqual((await h.mod.sample()).stored, 3);
    h.clock.t += 5 * MIN;
    assert.strictEqual((await h.mod.sample()).stored, 1, 'only the heartbeat');
    h.items.status[0].status = 'reconnecting';
    h.clock.t += 5 * MIN;
    assert.strictEqual((await h.mod.sample()).stored, 2);
    const lines = fs.readFileSync(path.join(h.dir, 'samples.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    const hb = lines.filter((r) => r.k === 'r');
    assert.strictEqual(hb.length, 3);
    assert.strictEqual(hb[0].mu, 60);
    assert.strictEqual(hb[0].rs, 200);
    assert.strictEqual(hb[0].du, 75);
    const o = await h.post('overview', { range: '7d' });
    assert.strictEqual(o.accounts[0].label, 'Alpha');
    assert.strictEqual(o.accounts[0].status, 'reconnecting');
    assert.strictEqual(o.totals.problemEvents, 1);
});

test('without a grant the heartbeat is still written and the page says what is missing', async () => {
    const h = harness({ denyFarm: true });
    await h.mod.sample();
    const st = await h.get('state');
    assert.strictEqual(st.grants.farm, 'not-granted');
    assert.strictEqual(st.grants.status, 'ok');
    assert.strictEqual(st.records, 2, 'a status record and a heartbeat');
    const none = create({ moduleData: fs.mkdtempSync(path.join(tmp, 'n-')), deps: { now: () => NOW, os: { totalmem: () => 1, freemem: () => 1, cpus: () => [], loadavg: () => [0, 0, 0], uptime: () => 1 }, setInterval: () => ({ unref() {} }), setTimeout: () => ({ unref() {} }) } });
    await none.sample();
    assert.strictEqual((await none.handle({ method: 'GET', route: 'state' })).grants.farm, 'not-asked');
});

test('route checks: range, accounts, report kinds, ids, method', async () => {
    const h = harness();
    await h.mod.sample();
    for (const bad of [{ range: '1y' }, { accounts: [] }, { accounts: ['x'] }, { accounts: 'abc' }, { accounts: [A].concat(Array(70).fill(B)) }, { staleHours: 0 }]) await assert.rejects(h.post('overview', bad), (e) => e.status === 400, JSON.stringify(bad).slice(0, 40));
    await assert.rejects(h.post('report', { kind: 'account', id: 'zz' }), (e) => e.status === 400);
    await assert.rejects(h.post('report', { kind: 'account', id: B }), (e) => e.status === 404);
    await assert.rejects(h.post('report', { kind: 'group', accounts: [A] }), (e) => e.status === 400);
    await assert.rejects(h.post('report', { kind: 'game', appid: 'x' }), (e) => e.status === 400);
    await assert.rejects(h.post('report', { kind: 'game', appid: 999 }), (e) => e.status === 404);
    await assert.rejects(h.post('report', { kind: 'other' }), (e) => e.status === 400);
    await assert.rejects(h.post('nope', {}), (e) => e.status === 404);
    await assert.rejects(h.mod.handle({ method: 'DELETE', route: 'overview' }), (e) => e.status === 405);
    assert.strictEqual((await h.post('report', { kind: 'account', id: A })).subject, 'Alpha');
    assert.strictEqual((await h.post('report', { kind: 'game', appid: 440 })).game.dropsRemaining, 4);
    assert.ok(JSON.parse((await h.post('report', { kind: 'account', id: A, format: 'json' })).text).overview.origin);
});

test('look now: at most once a minute', async () => {
    const h = harness();
    await h.post('sample', {});
    await assert.rejects(h.post('sample', {}), (e) => e.status === 429);
    h.clock.t += 61000;
    assert.ok((await h.post('sample', {})).stored >= 1);
});

test('export: CSV starts with the origin line, formulas are defused, an empty value stays empty; JSON carries the origin', async () => {
    const h = harness({ farmItems: [{ accountId: A, label: '=SUM(1)', enabled: true, mode: 'farming', checkedAt: NOW, error: 'x', dropsLeft: null, games: [] }] });
    await h.mod.sample();
    const csv = (await h.post('export', { range: '7d', format: 'csv', what: 'accounts' })).text;
    assert.ok(csv.startsWith('# Every number here was measured by VSA Core'));
    assert.ok(csv.includes("'=SUM(1)"));
    assert.ok(/,,unknown,/.test(csv) || /,unknown,/.test(csv));
    const series = (await h.post('export', { range: '30d', format: 'csv', what: 'series' })).text;
    assert.strictEqual(series.trim().split('\n').length, 2 + 30);
    assert.ok(JSON.parse((await h.post('export', { range: '7d', format: 'json' })).text).origin);
});

test('history survives a restart; a damaged history file does not crash the module', async () => {
    const h = harness();
    await h.mod.sample();
    h.mod.stop();
    const again = create({ moduleData: h.dir, farmRead: null, deps: { now: () => NOW + MIN, os: { totalmem: () => 1, freemem: () => 1, cpus: () => [], loadavg: () => [0, 0, 0], uptime: () => 1 }, setInterval: () => ({ unref() {} }), setTimeout: () => ({ unref() {} }) } });
    const o = await again.handle({ method: 'POST', route: 'overview', body: {} });
    assert.strictEqual(o.accounts[0].dropsLeft, 4);
    fs.appendFileSync(path.join(h.dir, 'samples.jsonl'), '{broken\n');
    const third = create({ moduleData: h.dir, deps: { now: () => NOW + MIN, os: { totalmem: () => 1, freemem: () => 1, cpus: () => [], loadavg: () => [0, 0, 0], uptime: () => 1 }, setInterval: () => ({ unref() {} }), setTimeout: () => ({ unref() {} }) } });
    const st = await third.handle({ method: 'GET', route: 'state' });
    assert.strictEqual(st.damaged, true);
    assert.ok(st.records >= 3);
});

test('the module asks only for read-only capabilities and has no network code', () => {
    const dir = path.join(__dirname, '..', 'modules', 'farm-intelligence');
    const m = JSON.parse(fs.readFileSync(path.join(dir, 'module.json'), 'utf8'));
    assert.deepStrictEqual(m.needs.slice().sort(), ['accountStatusRead', 'farmRead', 'resourceRead']);
    assert.strictEqual(m.network, undefined);
    for (const f of ['server.js', 'suite.js']) {
        const src = fs.readFileSync(path.join(dir, f), 'utf8');
        assert.ok(!/require\(['"](https?|net|child_process|dgram|tls|worker_threads)['"]\)/.test(src), f);
        assert.ok(!/\bfetch\(|XMLHttpRequest|eval\(|new Function/.test(src), f);
    }
});
