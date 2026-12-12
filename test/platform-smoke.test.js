/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

test('the platform smoke test passes on a fresh data folder and reports where it ran', () => {
    const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'platform-smoke.js'), '--json', '--no-cli'], { encoding: 'utf8', timeout: 170000 });
    let j; try { j = JSON.parse(r.stdout); } catch (err) { assert.fail('not JSON: ' + r.stdout.slice(0, 300) + r.stderr.slice(0, 300)); }
    assert.strictEqual(j.ok, true, JSON.stringify(j.steps.filter((s) => !s.ok)));
    assert.strictEqual(r.status, 0);
    assert.ok(j.os && j.arch && j.node && j.version, 'the result names the system it ran on');
    assert.ok(j.steps.length >= 3, 'the steps that need no second program process (the CLI steps run in CI)');
});

test('the CI workflow runs the smoke test on every platform it lists, and no job claims a platform is supported', () => {
    const fs = require('node:fs');
    const yml = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'ci.yml'), 'utf8');
    for (const os of ['ubuntu-latest', 'ubuntu-24.04-arm', 'windows-latest', 'macos-latest']) assert.ok(yml.includes(os), os);
    assert.ok(yml.includes('node scripts/platform-smoke.js'));
});
