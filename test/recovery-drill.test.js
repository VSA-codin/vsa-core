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
const backup = require('../src/backup');
const drill = require('../src/recovery-drill');
const replay = require('../src/replay');
const { loadConfig } = require('../src/config');

const PW = 'correct horse battery staple 42';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-drilltest-'));
const mk = (files, at) => backup.seal(files, PW, () => at || Date.parse('2026-11-20T00:00:00Z'));
const good = () => mk([
    { path: 'vsa/config.json', data: Buffer.from(JSON.stringify({ ui: { timeZone: 'UTC' } })) },
    { path: 'vsa/goals.json', data: Buffer.from('{"a":1}') }
]);

test('drill restores into a temporary folder, reads back, and deletes it', () => {
    const live = tmp(); let seen = null;
    const r = drill.run({ buffer: good(), password: PW, liveDirs: [live], now: () => new Date('2026-12-02T00:00:00Z'), hook: (s, root) => { seen = root; assert.ok(fs.existsSync(root)); } });
    assert.strictEqual(r.ok, true, JSON.stringify(r.steps));
    assert.deepStrictEqual(r.steps.map((s) => s.name), ['open', 'plan', 'restore', 'readback', 'cleanup']);
    assert.strictEqual(r.files, 2); assert.strictEqual(r.backupAgeDays, 12);
    assert.ok(seen && !fs.existsSync(seen), 'temporary folder must be gone');
    assert.deepStrictEqual(fs.readdirSync(live), [], 'live folder untouched');
});

test('wrong password and damaged file fail at "open" and create no folder', () => {
    const before = fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('vsa-drill-')).length;
    const w = drill.run({ buffer: good(), password: 'not the password at all 1' });
    assert.strictEqual(w.ok, false); assert.strictEqual(w.steps[0].status, 'fail');
    const b = good(); b[b.length - 5] ^= 0xff;
    assert.strictEqual(drill.run({ buffer: b, password: PW }).ok, false);
    assert.strictEqual(fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('vsa-drill-')).length, before);
});

test('a JSON file that does not parse after restore is a failed drill, and the folder is still deleted', () => {
    const buf = mk([{ path: 'vsa/goals.json', data: Buffer.from('{ not json') }]);
    const r = drill.run({ buffer: buf, password: PW });
    assert.strictEqual(r.ok, false);
    assert.ok(r.steps.find((s) => s.name === 'readback' && s.status === 'fail'));
    assert.strictEqual(r.steps[r.steps.length - 1].name, 'cleanup'); assert.strictEqual(r.steps[r.steps.length - 1].status, 'ok');
});

test('a drill whose temp root overlaps live data is refused', () => {
    const live = tmp();
    const r = drill.run({ buffer: good(), password: PW, liveDirs: [live], tmpRoot: live });
    assert.strictEqual(r.ok, false); assert.ok(r.steps.find((s) => s.name === 'target'));
});

test('state keeps no password or file names, and status says never / ok / due / failed', () => {
    const d = tmp(); const day = 86400000; const t0 = Date.parse('2026-12-02T00:00:00Z');
    assert.strictEqual(drill.status(d).state, 'never');
    const r = drill.run({ buffer: good(), password: PW, now: () => new Date(t0) });
    drill.record(d, r);
    const raw = fs.readFileSync(path.join(d, drill.FILE), 'utf8');
    assert.ok(!raw.includes(PW) && !raw.includes('goals.json') && !raw.includes('vsa/'));
    assert.strictEqual(drill.status(d, () => new Date(t0 + 5 * day)).state, 'ok');
    assert.strictEqual(drill.status(d, () => new Date(t0 + 40 * day)).state, 'due');
    drill.record(d, drill.run({ buffer: good(), password: 'wrong wrong wrong wrong 1' }));
    assert.strictEqual(drill.status(d).state, 'failed');
    for (let i = 0; i < 15; i++) drill.record(d, r);
    assert.ok(drill.readState(d).history.length <= 10);
});

// ---------- replay ----------
const cfg = () => loadConfig(path.join(tmp(), 'none.json'));
const withHours = (c, w) => { c.idle.activeHours = w; c.ui.timeZone = 'UTC'; c.accountSettings = { alice_real: { activeHours: { from: '10:00', to: '12:00' } }, bob_real: {} }; return c; };

test('replay export is anonymous, contains no real names, and replays to the same decisions', () => {
    const c = withHours(cfg(), { from: '08:00', to: '20:00' });
    const e = replay.exportScenario({ config: c, accounts: ['alice_real', 'bob_real'], fromMs: Date.parse('2026-12-02T06:00:00Z'), hours: 24, note: 'paused at night' });
    assert.deepStrictEqual(e.problems, []);
    assert.ok(!/alice|bob/i.test(e.text));
    assert.deepStrictEqual(Object.keys(e.scenario.accounts), ['acct1', 'acct2']);
    const a = replay.run(JSON.parse(e.text)); const b = replay.run(JSON.parse(e.text));
    assert.strictEqual(a.ok, true); assert.strictEqual(a.fingerprint, b.fingerprint);
    const first = e.scenario.steps[0].expect; assert.strictEqual(first.acct1, 'pause'); assert.strictEqual(first.acct2, 'pause');
    assert.ok(e.scenario.steps.length >= 3);
});

test('replay shows a mismatch when the expected decision is not what the code decides', () => {
    const c = withHours(cfg(), { from: '08:00', to: '20:00' });
    const sc = replay.exportScenario({ config: c, accounts: ['bob_real'], fromMs: Date.parse('2026-12-02T09:00:00Z') }).scenario;
    sc.steps[0].expect.acct1 = 'pause';
    const r = replay.run(sc);
    assert.strictEqual(r.ok, false); assert.strictEqual(r.mismatches, 1);
});

test('replay refuses real-looking names, bad windows and oversized scenarios', () => {
    const base = () => ({ v: 1, kind: 'schedule-replay', timeZone: 'UTC', global: { activeHours: null }, accounts: { acct1: {} }, steps: [{ at: '2026-12-02T00:00:00Z', expect: { acct1: 'run' } }] });
    assert.strictEqual(replay.run(base()).ok, true);
    const n = base(); n.accounts = { gabe_real: {} }; assert.strictEqual(replay.run(n).ok, false);
    const w = base(); w.global.activeHours = { from: '25:00', to: '10:00' }; assert.strictEqual(replay.run(w).ok, false);
    const z = base(); z.timeZone = 'Not/AZone'; assert.strictEqual(replay.run(z).ok, false);
    const big = base(); big.steps = Array.from({ length: 300 }, () => big.steps[0]); assert.strictEqual(replay.run(big).ok, false);
    assert.strictEqual(replay.run({ v: 2 }).ok, false);
});

test('export is blocked when the note holds a secret or a real name appears', () => {
    const c = withHours(cfg(), null);
    const e = replay.exportScenario({ config: c, accounts: ['alice_real'], fromMs: 0, note: 'token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghij' });
    assert.ok(e.problems.length >= 1);
    const e2 = replay.exportScenario({ config: c, accounts: ['alice_real'], fromMs: 0, note: 'alice_real stopped' });
    assert.ok(e2.problems.some((p) => /real account name/.test(p)));
    const e3 = replay.exportScenario({ config: c, accounts: ['alice_real'], fromMs: 0, note: 'id 76561198000000001 stopped' });
    assert.ok(e3.problems.length >= 1);
});

test('a secret file is restored sealed with this machine\'s keys; the drill opens it before parsing (it used to call it "not valid JSON")', () => {
    const buf = mk([{ path: 'vsa/tokens.json', data: Buffer.from('{"acc":"made-up-token"}') }, { path: 'vsa/rep4rep.json', data: Buffer.from('{"k":1}') }, { path: 'r4r-config/steam-2fa.json', data: Buffer.from('{"x":{"shared":"made-up"}}') }]);
    const r = drill.run({ buffer: buf, password: PW });
    assert.strictEqual(r.ok, true, JSON.stringify(r.steps));
});

test('a secret file that is not JSON even after opening still fails the drill', () => {
    const buf = mk([{ path: 'vsa/tokens.json', data: Buffer.from('{ not json') }]);
    const r = drill.run({ buffer: buf, password: PW });
    assert.strictEqual(r.ok, false);
    assert.ok(r.steps.find((s) => s.name === 'readback' && s.status === 'fail'));
});
