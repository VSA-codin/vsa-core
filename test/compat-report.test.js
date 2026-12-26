/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const cr = require('../src/compat-report');

const facts = { node: 'v22.23.5', platform: 'linux', arch: 'x64', osRelease: '6.1.0', container: 'docker', memoryMB: 1900, cpus: 2, sandbox: 'unsupported' };
const areas = [{ id: 'privacy', source: 'RUN HERE', verdict: 'PASS', at: '2026-12-02T10:00:00Z', detail: '40 passed, 0 failed (3 files)' }, { id: 'modules', source: 'NOT RUN', verdict: 'NOT RUN', at: null, detail: '' }];

test('the report holds only environment and results, rounded, with the day only', () => {
    const r = cr.build({ version: '0.80.0', facts, areas, release: { version: '0.80.0', tests: 900, pass: 900, fail: 0, node: 'v22', platform: 'linux/x64' }, now: () => new Date('2026-12-02T10:11:12Z') });
    assert.strictEqual(r.madeAt, '2026-12-02'); assert.strictEqual(r.environment.memoryMB, 1792);
    assert.deepStrictEqual(r.testsNotRunHere, ['modules']); assert.strictEqual(r.testsRunHere[0].date, '2026-12-02');
    for (const w of ['logins', 'SteamIDs', 'tokens', 'host name', 'IP addresses']) assert.ok(r.notIncluded.includes(w));
    const text = cr.render(r, { forbidden: [] });
    assert.deepStrictEqual(text.problems, []); assert.ok(!/hostname|username|homedir/i.test(text.text));
});
test('the export is blocked when a secret, a SteamID or a value of this machine got in', () => {
    const r = cr.build({ version: '0.80.0', facts, areas });
    const bad = JSON.parse(JSON.stringify(r)); bad.note = 'id 76561198000000001';
    assert.ok(cr.render(bad, { forbidden: [] }).problems.length >= 1);
    const jwt = JSON.parse(JSON.stringify(r)); jwt.note = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghij';
    assert.ok(cr.render(jwt, { forbidden: [] }).problems.length >= 1);
    const host = JSON.parse(JSON.stringify(r)); host.note = 'built on my-secret-box-42';
    const out = cr.render(host, { forbidden: ['my-secret-box-42'] });
    assert.ok(out.problems.some((p) => /value of this machine/.test(p)));
    assert.ok(cr.localSecrets().length >= 1);
});
test('a normal report on this very machine passes its own check', () => {
    const os = require('node:os');
    const r = cr.build({ version: '1.0.0', facts: { node: process.version, platform: process.platform, arch: process.arch, osRelease: null, container: null, memoryMB: Math.round(os.totalmem() / 1048576), cpus: os.cpus().length, sandbox: 'unsupported' }, areas: [] });
    assert.deepStrictEqual(cr.render(r).problems, []);
});
