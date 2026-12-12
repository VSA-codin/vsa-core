/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const cap = require('../src/capacity');
const { PROFILES } = require('../src/resource-governor');

const SYS = { memory: { usedPercent: 91 }, load: [0.5, 0.4, 0.3], cpus: 2, disk: { freePercent: 40, freeBytes: 5 * 1073741824 } };

test('every profile shows its own configured limits next to the measurements, each row says measured or configured', () => {
    for (const name of Object.keys(PROFILES)) {
        const r = cap.report({ sys: SYS, profile: name, procRss: 100 * 1048576 });
        assert.ok(r.rows.every((x) => x.kind === 'measured now' || x.kind.startsWith('configured')));
        assert.ok(r.rows.some((x) => x.what.startsWith('memory pause') && x.value.startsWith(PROFILES[name].memPause + ' %')));
    }
});
test('memory above the pause level is said plainly; below it is too; missing readings are "unknown", not 0', () => {
    assert.match(cap.report({ sys: SYS, profile: 'balanced' }).rows.find((x) => x.what.startsWith('memory pause')).note, /already above/);
    assert.match(cap.report({ sys: { ...SYS, memory: { usedPercent: 10 } }, profile: 'balanced' }).rows.find((x) => x.what.startsWith('memory pause')).note, /below/);
    const u = cap.report({ sys: {}, profile: 'balanced' });
    for (const w of ['memory used now', 'load average (1/5/15 min) now', 'disk free']) assert.strictEqual(u.rows.find((x) => x.what === w).value, 'unknown');
});
test('it never promises a number of accounts and does not divide process memory by accounts', () => {
    const r = cap.report({ sys: SYS, profile: 'conservative', accounts: 5, procRss: 200 * 1048576 });
    assert.match(r.note, /No number of accounts is promised/);
    assert.match(r.rows.find((x) => x.what.startsWith('this process')).note, /not a per-account figure/);
    assert.ok(!r.rows.some((x) => /per account|max accounts|can run/i.test(x.what)));
});
test('an unknown profile is refused', () => { assert.throws(() => cap.report({ sys: SYS, profile: 'turbo' }), /unknown profile/); });

test('warnings come only from measured readings and configured limits', () => {
    const w = (sys, profile) => cap.report({ sys, profile }).warnings;
    assert.deepStrictEqual(w({ memory: { usedPercent: 20, totalBytes: 8e9 }, load: [0.1, 0.1, 0.1], cpus: 4, disk: { freePercent: 50, freeBytes: 1e10 } }, 'balanced'), []);
    assert.ok(w({ memory: { usedPercent: 95 } }, 'balanced').some((x) => /pause level/.test(x)));
    assert.ok(w({ load: [3, 3, 3], cpus: 2 }, 'balanced').some((x) => /load average/.test(x)));
    assert.ok(w({ disk: { freePercent: 5, freeBytes: 1 } }, 'balanced').some((x) => /disk/.test(x)));
    assert.ok(w({ memory: { usedPercent: 10, totalBytes: 5e8 } }, 'performance').some((x) => /less than 1.2 GB/.test(x)));
    assert.ok(!w({ memory: { usedPercent: 10, totalBytes: 5e8 } }, 'conservative').some((x) => /1.2 GB/.test(x)));
    assert.deepStrictEqual(w({}, 'balanced'), [], 'unknown readings give no warning (and no all-clear either)');
});
