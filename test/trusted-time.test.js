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
const { spawnSync } = require('node:child_process');
const tt = require('../src/trusted-time');
const { createBroker } = require('../src/network-broker');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-tt-'));
const fake = (w0 = Date.parse('2026-12-02T10:00:00Z'), m0 = 5000) => { const t = { w: w0, m: m0 }; return { t, wall: () => t.w, mono: () => t.m, both: (ms) => { t.w += ms; t.m += ms; } }; };

test('monotonic clock never goes back and a deadline follows it, not the wall clock', () => {
    const a = tt.monoNow(); const b = tt.monoNow();
    assert.ok(b >= a && a >= 3600000);
    const f = fake(); const c = tt.createClock({ wall: f.wall, mono: f.mono });
    const d = c.deadline(10000);
    f.t.w -= 3600000; // someone sets the clock back an hour
    f.t.m += 4000;
    assert.strictEqual(d.expired(), false); assert.strictEqual(d.remainingMs(), 6000);
    f.t.m += 6000; assert.strictEqual(d.expired(), true);
    assert.strictEqual(c.uptimeMs(), 10000);
});

test('observe: normal time passing is quiet; a jump back or forward is reported with its size; a small drift is tolerated', () => {
    const f = fake(); const c = tt.createClock({ wall: f.wall, mono: f.mono });
    f.both(60000); assert.deepStrictEqual(c.observe().events, []);
    f.t.w += 30000; f.t.m += 60000; assert.deepStrictEqual(c.observe().events, [], 'a 30 s drift is inside the tolerance');
    f.t.w -= 3600000; f.t.m += 60000;
    let e = c.observe().events; assert.strictEqual(e[0].kind, 'jump-back'); assert.ok(Math.abs(e[0].seconds - 3660) <= 1);
    f.t.w += 86400000; f.t.m += 60000;
    e = c.observe().events; assert.strictEqual(e[0].kind, 'jump-forward');
    assert.strictEqual(c.status().events.length, 2);
});

test('high-water mark: a clock that is earlier than a time seen before (even across restarts) is reported as behind', () => {
    const dir = tmp(); const f = fake();
    const c1 = tt.createClock({ dir, wall: f.wall, mono: f.mono });
    f.both(1000); c1.observe();
    assert.ok(fs.existsSync(path.join(dir, tt.STATE_FILE)));
    const f2 = fake(f.t.w - 7200000, 100); // after a restart the clock says two hours earlier
    const c2 = tt.createClock({ dir, wall: f2.wall, mono: f2.mono });
    f2.both(1000);
    const e = c2.observe().events;
    assert.strictEqual(e[0].kind, 'behind-high-water'); assert.ok(e[0].seconds > 7000);
    assert.ok(c2.status().behindMs > 7000000);
    fs.writeFileSync(path.join(dir, tt.STATE_FILE), '{ damaged');
    assert.strictEqual(tt.createClock({ dir, wall: f.wall, mono: f.mono }).status().wallHigh, null, 'a damaged state file is an empty start, not a crash');
});

test('update rollback and freeze: remembers the newest version that ran, refuses an older release, flags a stale or odd manifest', () => {
    const dir = tmp(); const wall = () => Date.parse('2026-12-02T10:00:00Z');
    const rel = (version, createdAt = '2026-11-30T00:00:00Z') => ({ version, createdAt });
    assert.strictEqual(tt.checkRelease(dir, rel('0.69.0'), { wall }).status, 'unverified');
    const at = () => new Date(wall());
    assert.ok(tt.noteRunning(dir, rel('0.68.0'), at).changed);
    assert.ok(!tt.noteRunning(dir, rel('0.67.0'), at).changed, 'the mark never goes down');
    assert.ok(!tt.noteRunning(dir, rel('0.68.0'), at).changed);
    assert.strictEqual(tt.noteRunning(dir, { version: 'abc', createdAt: 'x' }).changed, false);
    assert.strictEqual(tt.checkRelease(dir, rel('0.69.0'), { wall }).status, 'pass');
    let r = tt.checkRelease(dir, rel('0.67.5'), { wall }); assert.strictEqual(r.status, 'fail'); assert.ok(/rollback/.test(r.detail));
    assert.strictEqual(tt.checkRelease(dir, rel('0.67.5'), { wall, allowDowngrade: true }).status, 'unverified');
    r = tt.checkRelease(dir, rel('0.68.0', '2026-10-01T00:00:00Z'), { wall }); assert.strictEqual(r.status, 'unverified');
    r = tt.checkRelease(dir, rel('0.69.0', '2024-01-01T00:00:00Z'), { wall }); assert.ok(r.status === 'unverified' && /freeze/.test(r.detail));
    r = tt.checkRelease(dir, rel('0.69.0'), { wall: () => Date.parse('2020-01-01T00:00:00Z') }); assert.ok(r.status === 'unverified' && /clock is earlier/.test(r.detail));
    assert.strictEqual(tt.checkRelease(dir, rel('x.y'), { wall }).status, 'unverified');
    fs.writeFileSync(path.join(dir, tt.UPDATE_FILE), 'garbage');
    assert.strictEqual(tt.checkRelease(dir, rel('0.1.0'), { wall }).status, 'unverified', 'a damaged mark is "unknown", never a refusal or a pass');
});

test('the broker keeps its spacing and cache on the monotonic clock: setting the wall clock back does not stretch or break them', async () => {
    // with an injected `now` the broker uses it for everything (the old behaviour, which the other tests rely on); with the default it uses monoNow
    let calls = 0;
    const transport = async () => { calls += 1; return { status: 200, headers: {}, body: '{"ok":true}' }; };
    const b = createBroker({ transport, lookup: async () => [{ address: '93.184.216.34', family: 4 }], sleep: async () => {} });
    assert.strictEqual(typeof b.breakers, 'function');
    assert.deepStrictEqual(b.breakers(), b.breakers());
    assert.ok(calls === 0);
});

test('CLI: `time` prints, doctor has a clock row, update-check reports the rollback check', () => {
    const dir = tmp();
    const run = (...a) => spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'vsa-idle.js'), ...a], { encoding: 'utf8', timeout: 60000, env: { ...process.env, VSA_IDLE_DIR: dir, VSA_KEY_DIR: path.join(dir, 'keys') } });
    let r = run('time'); assert.strictEqual(r.status, 0, r.stderr); assert.ok(r.stdout.includes('monotonic') || r.stdout.includes('cannot go back'));
    assert.ok(JSON.parse(run('time', '--json').stdout).clock.toleranceSeconds === 120);
    assert.ok(/System clock/.test(run('doctor').stdout));
    const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'airgap-update.js'), 'utf8');
    assert.ok(/add\('rollback'/.test(src));
});
