/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('../src/farm-scheduler');
const { planFarm } = require('../src/farm');

const B = (appid, dropsRemaining, hours) => ({ appid, dropsRemaining, hours });

test('balanced mode picks the same games as the old planner (hours first), when no priority is set', () => {
    const rows = [B(1, 2, 5), B(2, 1, 50), B(3, 0, 99), B(4, 3, 50), B(5, 1, 1)];
    const p = fs.plan(rows, { simultaneous: 3 });
    assert.deepStrictEqual(p.active, planFarm(rows, { simultaneous: 3 }));
    assert.deepStrictEqual(p.active, [2, 4, 1]);
    assert.strictEqual(p.queue.find((q) => q.appid === 5).state, 'waiting');
    assert.match(p.queue.find((q) => q.appid === 5).reason, /limit of 3/);
    assert.strictEqual(p.queue.find((q) => q.appid === 3).state, 'done');
});
test('manual priority goes first, in the order given, and the reason says so; ids that are not candidates are ignored', () => {
    const p = fs.plan([B(1, 1, 100), B(2, 1, 1), B(3, 1, 2)], { priority: [3, 999, 2], simultaneous: 2 });
    assert.deepStrictEqual(p.active, [3, 2]);
    assert.match(p.queue.find((q) => q.appid === 3).reason, /your priority #1/);
    assert.strictEqual(p.queue.find((q) => q.appid === 1).state, 'waiting');
});
test('exclusions, ownership and unknown drops are never played, each with its own state and reason', () => {
    const p = fs.plan([B(1, 2, 1), B(2, 2, 1), B(3, null, 1), B(4, 2, 1), { appid: 5, dropsRemaining: 'x', hours: 1 }], { excluded: [1], owned: [2, 3, 5], simultaneous: 32 });
    assert.deepStrictEqual(p.active, [2]);
    const st = Object.fromEntries(p.queue.map((q) => [q.appid, q.state]));
    assert.deepStrictEqual(st, { 1: 'excluded', 2: 'active', 3: 'unknown', 4: 'not-owned', 5: 'unknown' });
    assert.match(p.queue.find((q) => q.appid === 3).reason, /unknown, not played/);
});
test('low resource mode never plays more than 8, and nothing exceeds Steam\'s 32', () => {
    const rows = Array.from({ length: 40 }, (_, i) => B(i + 1, 1, 40 - i));
    assert.strictEqual(fs.plan(rows, { mode: 'lowResource', simultaneous: 32 }).active.length, 8);
    assert.strictEqual(fs.plan(rows, { mode: 'lowResource', simultaneous: 3 }).active.length, 3);
    assert.strictEqual(fs.plan(rows, { mode: 'balanced', simultaneous: 99 }).active.length, 32);
    assert.throws(() => fs.plan(rows, { mode: 'turbo' }), /unknown farm mode/);
});
test('malformed rows and non-arrays do not throw', () => {
    assert.deepStrictEqual(fs.plan(null).active, []);
    assert.deepStrictEqual(fs.plan([null, {}, { appid: -1 }, 'x'], {}).queue, []);
});
test('the check limiter enforces cooldown and an hourly cap, and recovers after the hour', () => {
    let t = 0; const l = fs.createCheckLimiter({ cooldownMs: 60000, perHour: 3, now: () => t });
    assert.strictEqual(l.attempt().ok, true);
    t = 30000; const r = l.attempt(); assert.strictEqual(r.ok, false); assert.strictEqual(r.retryInMs, 30000);
    t = 70000; assert.strictEqual(l.attempt().ok, true); t = 140000; assert.strictEqual(l.attempt().ok, true);
    t = 210000; const cap = l.attempt(); assert.strictEqual(cap.ok, false); assert.match(cap.reason, /hourly limit/);
    t = 3600001; assert.strictEqual(l.attempt().ok, true);
    assert.strictEqual(l.status().perHour, 3);
});
