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
const { create } = require('../modules/account-diary/server');
const tl = require('../modules/account-diary/timeline');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-diary-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const fresh = () => fs.mkdtempSync(path.join(tmp, 'd-'));
const A = 'aaaaaaaaaaaaaaaa'; const B = 'bbbbbbbbbbbbbbbb';
const MIN = 60000; const H = 3600000;
const T0 = 1_800_000_000_000;

function harness(opts = {}) {
    const clock = opts.clock || { t: T0 };
    let current = opts.list || [{ accountId: A, label: 'Alpha', status: 'online' }];
    const cap = { list: async () => { if (opts.denied) throw Object.assign(new Error('x'), { status: 403 }); if (opts.fail) throw new Error('down'); return current; } };
    const dir = opts.dir || fresh();
    const mod = create({ options: opts.options || {}, moduleData: dir, accountStatusRead: cap, deps: { now: () => clock.t, setInterval: () => ({ unref() {} }), setTimeout: () => ({ unref() {} }), clearInterval() {}, clearTimeout() {} } });
    return { mod, clock, dir, set: (l) => { current = l; }, report: (range = '24h') => mod.handle({ method: 'POST', route: 'report', body: { range } }), state: () => mod.handle({ method: 'GET', route: 'state', body: {} }) };
}
// time passes the way it does for real: a poll every 45 s (a jump of minutes between two polls is a gap, see the tests for gaps)
async function advance(h, ms) { for (let left = ms; left > 0; left -= 45000) { h.clock.t += Math.min(45000, left); await h.mod.poll(); } }
const events = (dir) => fs.readFileSync(path.join(dir, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));

test('only changes are written; a repeated identical status is not stored', async () => {
    const h = harness();
    await h.mod.poll();
    for (let i = 0; i < 5; i++) { h.clock.t += 45000; await h.mod.poll(); }
    assert.strictEqual(events(h.dir).length, 1);
    h.set([{ accountId: A, label: 'Alpha', status: 'reconnecting' }]);
    h.clock.t += 45000; await h.mod.poll();
    h.set([{ accountId: A, label: 'Alpha', status: 'online' }]);
    h.clock.t += 45000; await h.mod.poll();
    assert.deepStrictEqual(events(h.dir).map((e) => e.s), ['online', 'reconnecting', 'online']);
});

test('timeline and totals: uptime counts only observed time, disconnects are counted by status', async () => {
    const h = harness();
    await h.mod.poll();                                           // t0 online
    await advance(h, 1 * H);
    h.set([{ accountId: A, label: 'Alpha', status: 'reconnecting' }]); await advance(h, 30 * MIN);
    h.set([{ accountId: A, label: 'Alpha', status: 'online' }]); await advance(h, 30 * MIN);
    const rep = await h.report('24h');
    const a = rep.accounts[0];
    assert.strictEqual(a.label, 'Alpha');
    assert.ok(Math.abs(a.totals.onlineMs - 90 * MIN) <= 45000, 'online ' + a.totals.onlineMs);
    assert.ok(Math.abs(a.totals.problemMs - 30 * MIN) <= 45000);
    assert.ok(Math.abs(a.uptimePct - 75) <= 1);
    assert.strictEqual(a.disconnects, 1);
    assert.strictEqual(a.transitions.reconnecting, 1);
    assert.ok(Math.abs(a.longestProblemMs - 30 * MIN) <= 45000);
    assert.strictEqual(a.current, 'online');
    assert.deepStrictEqual(a.segments.map((s) => s.cls), ['ok', 'problem', 'ok']);
});

test('a stop is a gap, not offline time: after a long break the time in between is "unobserved"', async () => {
    const h = harness();
    await h.mod.poll();
    await advance(h, 10 * MIN);
    h.mod.stop();
    const stoppedAt = h.clock.t;
    h.clock.t += 5 * H;                                           // VSA / the module was not running
    const again = harness({ dir: h.dir, clock: h.clock });
    await again.mod.poll();
    await advance(again, 20 * MIN);
    const rep = await again.report('24h');
    const a = rep.accounts[0];
    assert.strictEqual(rep.gaps.length, 1);
    assert.strictEqual(rep.gaps[0].from, stoppedAt);
    assert.strictEqual(a.totals.unobservedMs, 5 * H);
    assert.strictEqual(a.totals.problemMs, 0, 'the break is not a problem');
    assert.ok(Math.abs(a.totals.observedMs - 30 * MIN) <= 90000, '10 min before + 20 min after, not the 5 hours between: ' + a.totals.observedMs);
    assert.strictEqual(a.uptimePct, 100);
    assert.ok(a.segments.some((s) => s.cls === 'unobserved'));
    assert.ok(events(h.dir).some((e) => e.k === 'g'));
    assert.strictEqual(events(h.dir).filter((e) => e.k === 'g').length, 1, 'one gap, not one per poll');
});

test('a quick restart continues the same timeline without a gap or a duplicate status', async () => {
    const h = harness();
    await h.mod.poll();
    h.mod.stop();
    h.clock.t += 20000;
    const again = harness({ dir: h.dir, clock: h.clock });
    await again.mod.poll();
    assert.strictEqual(events(h.dir).length, 1);
});

test('an account missing from the list is "absent" (not offline, not a problem) and returns without confusion', async () => {
    const h = harness({ list: [{ accountId: A, label: 'Alpha', status: 'online' }, { accountId: B, label: 'Beta', status: 'online' }] });
    await h.mod.poll();
    await advance(h, 10 * MIN);
    h.set([{ accountId: A, label: 'Alpha', status: 'online' }]);
    await advance(h, 10 * MIN);
    h.set([{ accountId: A, label: 'Alpha', status: 'online' }, { accountId: B, label: 'Beta', status: 'online' }]);
    await advance(h, 5 * MIN);
    const rep = await h.report('24h');
    const b = rep.accounts.find((x) => x.accountId === B);
    assert.deepStrictEqual(b.segments.map((s) => s.cls), ['ok', 'absent', 'ok']);
    assert.ok(Math.abs(b.totals.absentMs - 10 * MIN) <= 45000);
    assert.strictEqual(b.totals.problemMs, 0);
    assert.strictEqual(b.disconnects, 0, 'being listed again is not a disconnect');
});

test('not granted, or the read fails: the module says so, stores nothing and does not invent offline time', async () => {
    const denied = harness({ denied: true });
    await denied.mod.poll();
    assert.strictEqual((await denied.state()).needsGrant, true);
    const failing = harness({ fail: true });
    await failing.mod.poll();
    const st = await failing.state();
    assert.strictEqual(st.needsGrant, false);
    assert.strictEqual(st.lastError, 'down');
    assert.strictEqual(st.events, 0);
    assert.strictEqual((await failing.report()).accounts.length, 0);
});

test('a failed read for a long time followed by a good one becomes a gap', async () => {
    const h = harness();
    await h.mod.poll();
    h.clock.t += 4 * MIN;                                         // polls failed for a while (nothing stored), then it works again
    await h.mod.poll();
    const rep = await h.report('24h');
    assert.strictEqual(rep.gaps.length, 1);
    assert.strictEqual(rep.accounts[0].totals.unobservedMs, 4 * MIN);
});

test('damaged event file: bad and torn lines are skipped; retention drops old events', async () => {
    const dir = fresh();
    fs.writeFileSync(path.join(dir, 'events.jsonl'), JSON.stringify({ t: T0 - 1000, a: A, k: 's', s: 'online' }) + '\nnot json\n{"t":17999');
    const h = harness({ dir });
    assert.strictEqual((await h.state()).damaged, true);
    await h.mod.poll();
    const rep = await h.report('24h');
    assert.strictEqual(rep.accounts.length, 1);
    const old = fresh();
    const lines = [{ t: T0 - 100 * 24 * H, a: A, k: 's', s: 'online' }, { t: T0 - H, a: A, k: 's', s: 'blocked' }].map((e) => JSON.stringify(e)).join('\n') + '\n';
    fs.writeFileSync(path.join(old, 'events.jsonl'), lines);
    const jl = require('../modules/_shared/store').createJsonl(path.join(old, 'events.jsonl'), { retentionMs: 90 * 24 * H, now: () => T0 });
    assert.strictEqual(jl.compact(), 1);
});

test('input, labels and export: range is checked, statuses are cleaned, the CSV explains gaps and neutralises formulas', async () => {
    const h = harness({ list: [{ accountId: A, label: '=evil()', status: 'ONLINE<script>' }, { accountId: 'not-an-id', status: 'online' }, { accountId: B, status: 5 }] });
    await h.mod.poll();
    await assert.rejects(() => h.report('forever'), (e) => e.status === 400);
    await assert.rejects(() => h.mod.handle({ method: 'GET', route: 'report', body: {} }), (e) => e.status === 405);
    const csv = (await h.mod.handle({ method: 'POST', route: 'export', body: { range: '24h' } })).text;
    assert.match(csv, /observation-gap is time nobody was watching/);
    assert.ok(csv.includes("'=evil()"));
    assert.strictEqual(events(h.dir).length, 1, 'only the valid account was stored');
    assert.ok(!/script|<|>/.test(events(h.dir)[0].s));
});

test('the timeline builder keeps problem runs apart when a gap lies between them', () => {
    const ev = [{ t: T0, a: A, k: 's', s: 'blocked' }, { t: T0 + 10 * MIN, k: 'g', u: T0 + 20 * MIN }, { t: T0 + 20 * MIN, a: A, k: 's', s: 'blocked', r: 1 }];
    const r = tl.build(ev, { range: '24h', now: T0 + 30 * MIN, lastSeen: T0 + 30 * MIN });
    assert.strictEqual(r.accounts[0].longestProblemMs, 10 * MIN);
    assert.strictEqual(r.accounts[0].totals.unobservedMs, 10 * MIN);
    assert.strictEqual(r.accounts[0].disconnects, 0, 'the first look after a gap is not a new disconnect');
});

test('stop clears the timers', () => {
    const cleared = [];
    const mod = create({ moduleData: fresh(), accountStatusRead: { list: async () => [] }, deps: { setInterval: () => 'I', setTimeout: () => 'T', clearInterval: (x) => cleared.push(x), clearTimeout: (x) => cleared.push(x) } });
    mod.stop();
    assert.deepStrictEqual(cleared.sort(), ['I', 'T']);
});

test('23.3: notes are cleaned, tied to a known account, filtered, removable; they never change the timeline; export holds no notes', async () => {
    const h = harness();
    await h.mod.poll();
    const note = (body) => h.mod.handle({ method: 'POST', route: 'note', body });
    const bad = async (body, status) => assert.rejects(() => note(body), (e) => e.status === status);
    await bad({ accountId: A, category: 'weather', text: 'x' }, 400);
    await bad({ accountId: A, category: 'network', text: '   ' }, 400);
    await bad({ accountId: A, category: 'network', text: 'x'.repeat(201) }, 400);
    await bad({ accountId: B, category: 'network', text: 'unknown account' }, 404);
    const a = await note({ accountId: A, category: 'network', text: 'router‮ restarted\n twice' });
    const b = await note({ accountId: A, category: 'login', text: 'password changed' });
    assert.notStrictEqual(a.id, b.id);
    const all = (await h.mod.handle({ method: 'POST', route: 'notes', body: { range: '24h' } })).notes;
    assert.deepStrictEqual(all.map((n) => n.text), ['router restarted twice', 'password changed']);
    assert.deepStrictEqual((await h.mod.handle({ method: 'POST', route: 'notes', body: { range: '24h', category: 'login' } })).notes.map((n) => n.category), ['login']);
    await assert.rejects(() => h.mod.handle({ method: 'POST', route: 'notes', body: { range: '24h', category: 'nope' } }), (e) => e.status === 400);
    const rep = await h.report('24h');
    assert.strictEqual(rep.accounts[0].notes.length, 2);
    assert.ok(rep.accounts[0].coveragePct >= 0 && rep.accounts[0].coveragePct <= 100);
    await h.mod.handle({ method: 'POST', route: 'note-remove', body: { id: a.id } });
    await assert.rejects(() => h.mod.handle({ method: 'POST', route: 'note-remove', body: { id: a.id } }), (e) => e.status === 404);
    assert.strictEqual((await h.mod.handle({ method: 'POST', route: 'notes', body: { range: '24h' } })).notes.length, 1);
    const exp = await h.mod.handle({ method: 'POST', route: 'export', body: { range: '24h' } });
    assert.ok(!/password changed/.test(exp.text));
    assert.strictEqual((await h.report('24h')).accounts[0].segments.every((s) => s.cls !== undefined), true);
});

test('23.3: patterns are descriptive (3 changes into a problem at the same UTC hour), gaps lower coverage', () => {
    const base = Date.UTC(2026, 0, 1, 0, 0, 0);
    const ev = [];
    for (let d = 0; d < 4; d++) { ev.push({ t: base + d * 86400000 + 1 * 3600000, a: A, k: 's', s: 'online' }); ev.push({ t: base + d * 86400000 + 3 * 3600000 + 600000, a: A, k: 's', s: 'reconnecting' }); }
    const p = tl.patterns(ev, { from: base, to: base + 5 * 86400000 });
    assert.deepStrictEqual(p, [{ accountId: A, kind: 'hour-of-day-utc', hour: 3, count: 4, of: 4 }]);
    assert.deepStrictEqual(tl.patterns(ev.slice(0, 4), { from: base, to: base + 5 * 86400000 }), [], 'two changes are not a pattern');
    assert.strictEqual(tl.coveragePct({ totals: { observedMs: 3 * H, absentMs: 0 } }, 0, 6 * H), 50);
    assert.strictEqual(tl.coveragePct({ totals: { observedMs: 0, absentMs: 0 } }, 5, 5), null);
});
