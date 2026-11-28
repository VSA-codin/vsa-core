/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const control = require('../src/panel-control');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'r4r-ctl-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;
const fresh = () => path.join(tmp, 'c' + (n++));

test('controlDir honours R4R_CONTROL_DIR and has a private default', () => {
    assert.strictEqual(control.controlDir({ R4R_CONTROL_DIR: tmp }, '/h'), path.resolve(tmp));
    assert.strictEqual(control.controlDir({}, '/h'), path.join('/h', '.config', 'r4r', 'panel'));
});

test('a missing folder means nothing is paused or disabled', () => {
    const r = control.readControl(fresh());
    assert.strictEqual(r.paused, false);
    assert.strictEqual(r.disabled.size, 0);
});

test('pause and resume toggle the flag file', () => {
    const dir = fresh();
    control.setPaused(dir, true);
    assert.strictEqual(control.readControl(dir).paused, true);
    control.setPaused(dir, false);
    assert.strictEqual(control.readControl(dir).paused, false);
    control.setPaused(dir, false); // already resumed: no error
});

test('accounts can be switched off and on again, the list stays sorted and unique', () => {
    const dir = fresh();
    control.setAccountEnabled(dir, '76561198000000002', false);
    control.setAccountEnabled(dir, '76561198000000001', false);
    control.setAccountEnabled(dir, '76561198000000001', false);
    assert.deepStrictEqual([...control.readControl(dir).disabled], ['76561198000000001', '76561198000000002']);
    control.setAccountEnabled(dir, '76561198000000001', true);
    assert.deepStrictEqual([...control.readControl(dir).disabled], ['76561198000000002']);
});

test('an invalid SteamID is refused', () => {
    assert.throws(() => control.setAccountEnabled(fresh(), '../etc', false), /Invalid SteamID/);
    assert.throws(() => control.setAccountEnabled(fresh(), 123, false), /Invalid SteamID/);
});

test('a damaged accounts file is an error, not a guess', () => {
    for (const bad of ['{nope', '{"disabled":"x"}', '{"disabled":["abc"]}', '[]']) {
        const dir = fresh();
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, control.DISABLED_FILE), bad);
        assert.throws(() => control.readControl(dir), /damaged/);
        assert.throws(() => control.setAccountEnabled(dir, '76561198000000001', false), /damaged/);
    }
});

test('written files are private on POSIX', { skip: process.platform === 'win32' }, () => {
    const dir = fresh();
    control.setAccountEnabled(dir, '76561198000000001', false);
    assert.strictEqual(fs.statSync(dir).mode & 0o777, 0o700);
    assert.strictEqual(fs.statSync(path.join(dir, control.DISABLED_FILE)).mode & 0o777, 0o600);
});
