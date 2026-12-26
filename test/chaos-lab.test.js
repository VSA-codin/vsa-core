/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const chaos = require('../src/chaos-lab');

test('chaos lab: every scenario passes against the real components, and what is not run is listed', async () => {
    const r = await chaos.run();
    assert.deepStrictEqual(r.results.filter((x) => x.verdict !== 'PASS'), []);
    assert.strictEqual(r.verdict, 'PASS');
    assert.ok(r.results.length >= 10);
    assert.ok(r.notRun.length >= 6 && r.notRun.every((x) => x.verdict === 'NOT RUN' && x.detail.length > 20));
    assert.ok(r.notRun.some((x) => x.id === 'os-enforced-limits'));
});

test('chaos lab can fail: a writer that leaves its temporary file behind makes the scenario FAIL', async () => {
    const real = fs.rmSync;
    fs.rmSync = (p, o) => { if (String(p).includes('.tmp-')) return; return real(p, o); };
    try {
        const r = await chaos.run({ only: 'disk-full' });
        assert.strictEqual(r.results[0].verdict, 'FAIL');
        assert.match(r.results[0].detail, /left:/);
        assert.strictEqual(r.verdict, 'FAIL');
    } finally { fs.rmSync = real; }
});

test('chaos lab can fail: a circuit breaker that never opens makes the broker scenario FAIL', async () => {
    const cb = require('../src/circuit-breaker'); const real = cb.createBreakerSet;
    cb.createBreakerSet = () => ({ get: () => ({ allow: () => ({ ok: true }), success() {}, failure() {}, neutral() {}, snapshot: () => ({}) }), snapshot: () => ({}) });
    delete require.cache[require.resolve('../src/network-broker')];
    try {
        const r = await require('../src/chaos-lab').run({ only: 'broker-unreachable' });
        assert.strictEqual(r.results[0].verdict, 'FAIL');
    } finally { cb.createBreakerSet = real; delete require.cache[require.resolve('../src/network-broker')]; }
});

test('chaos lab: unknown scenario refused; ids are listed; files are left clean', async () => {
    await assert.rejects(() => chaos.run({ only: 'nope' }), /unknown scenario/);
    assert.ok(chaos.ids().includes('clock-jump'));
    const before = fs.readdirSync(require('os').tmpdir()).filter((n) => n.startsWith('chaos-')).length;
    await chaos.run();
    assert.strictEqual(fs.readdirSync(require('os').tmpdir()).filter((n) => n.startsWith('chaos-')).length, before);
});
