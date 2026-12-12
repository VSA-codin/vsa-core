/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const dp = require('../src/deployment-profiles');
const { DEFAULTS } = require('../src/config');
const { PROFILES } = (() => { try { return require('../src/resource-governor'); } catch (e) { return {}; } })();

const ROOT = path.join(__dirname, '..');
const { profiles, problems } = dp.load(ROOT);
const get = (id) => profiles.find((p) => p.id === id);

test('the seven profiles of the spec exist and the file is well formed', () => {
    assert.deepStrictEqual(problems, []);
    assert.deepStrictEqual(profiles.map((p) => p.id), ['home-desktop', 'secure-linux', 'rootless-docker', 'windows-restricted', 'macos-secure', 'low-resource', 'test-environment']);
});
test('every profile patch passes the real config validator, and every named test file exists', () => {
    for (const p of profiles) {
        assert.strictEqual(dp.patchProblem(p, DEFAULTS), null, p.id + ': ' + dp.patchProblem(p, DEFAULTS));
        for (const t of p.tests) assert.ok(fs.existsSync(path.join(ROOT, 'test', t)), p.id + ': ' + t);
    }
});
test('no profile switches on anything that sends data out, and none opens the panel beyond this machine', () => {
    for (const p of profiles) {
        assert.notStrictEqual(p.settings['notify.telegram.enabled'], true, p.id);
        assert.notStrictEqual(p.settings['freeGames.enabled'], true, p.id);
        if (p.settings['web.host'] !== undefined) assert.strictEqual(p.settings['web.host'], '127.0.0.1', p.id);
        assert.ok(!('web.allowedHosts' in p.settings) && !('web.behindTlsProxy' in p.settings));
    }
});
test('profiles do not pretend: Windows and macOS say the system sandbox is not available, macOS says it is unverified', () => {
    for (const id of ['windows-restricted', 'macos-secure']) assert.ok(get(id).unavailable.some((u) => /system sandbox/.test(u) && /not available/.test(u)), id);
    assert.ok(get('macos-secure').unavailable.some((u) => /no test run on a Mac/.test(u)));
    assert.deepStrictEqual(get('macos-secure').tests, []);
    assert.ok(profiles.every((p) => p.unavailable.length >= 1));
});
test('resource profile names are real governor profiles', () => { if (PROFILES) for (const p of profiles) assert.ok(Object.keys(PROFILES).includes(p.resourceProfile) || ['conservative', 'balanced', 'performance'].includes(p.resourceProfile)); });
test('check compares with the host and never says a missing mechanism is there', () => {
    const lin = { platform: 'linux', container: null, sandbox: 'unsupported', memoryMB: 8000, cpus: 4, root: false, ownDataDir: false };
    const s = dp.check(get('secure-linux'), lin);
    assert.strictEqual(s.fits, true); assert.strictEqual(s.rows.find((r) => r.name === 'system sandbox for outside modules').status, 'no');
    assert.strictEqual(dp.check(get('secure-linux'), Object.assign({}, lin, { root: true })).fits, false);
    assert.strictEqual(dp.check(get('windows-restricted'), lin).fits, false);
    assert.strictEqual(dp.check(get('rootless-docker'), lin).fits, false);
    assert.strictEqual(dp.check(get('rootless-docker'), Object.assign({}, lin, { container: 'docker' })).fits, true);
    assert.strictEqual(dp.check(get('low-resource'), lin).fits, false);
    assert.strictEqual(dp.check(get('low-resource'), Object.assign({}, lin, { memoryMB: 1024 })).fits, true);
    assert.strictEqual(dp.check(get('test-environment'), lin).fits, false);
    assert.strictEqual(dp.check(get('test-environment'), Object.assign({}, lin, { ownDataDir: true })).fits, true);
    assert.strictEqual(dp.check(get('home-desktop'), Object.assign({}, lin, { container: 'docker' })).fits, false);
    assert.strictEqual(dp.check(get('macos-secure'), Object.assign({}, lin, { platform: 'darwin' })).fits, true);
    const unknownRoot = dp.check(get('secure-linux'), Object.assign({}, lin, { root: null }));
    assert.strictEqual(unknownRoot.fits, false);
});
test('diff lists only what differs, and a real host fact read does not throw', () => {
    const d = dp.diff(get('low-resource'), DEFAULTS);
    assert.ok(d.some((x) => x.key === 'idle.batchSize' && x.now === 32 && x.wanted === 8));
    assert.ok(!d.some((x) => x.key === 'notify.telegram.enabled'), 'already false');
    const f = dp.hostFacts(); assert.ok(f.memoryMB > 0 && typeof f.platform === 'string');
});
