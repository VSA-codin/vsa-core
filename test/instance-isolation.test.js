/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { check } = require('../src/instance-isolation');

const two = (a, b) => check([{ name: 'live', env: { VSA_IDLE_DIR: '/srv/live/data', VSA_KEY_DIR: '/srv/live/keys', R4R_2FA_DIR: '/srv/live/r4r', ...a.env }, port: 8787, user: 'live', ...a.rest }, { name: 'test', env: { VSA_IDLE_DIR: '/srv/test/data', VSA_KEY_DIR: '/srv/test/keys', R4R_2FA_DIR: '/srv/test/r4r', ...b.env }, port: 8788, user: 'test', ...b.rest }]);
const ids = (r) => r.findings.map((f) => f.what);

test('two separate instances pass', () => { const r = two({}, {}); assert.strictEqual(r.ok, true); assert.deepStrictEqual(r.findings, []); });
test('a shared data folder, key folder, port and 2FA folder are each a fault', () => {
    assert.ok(ids(two({}, { env: { VSA_IDLE_DIR: '/srv/live/data' } })).includes('shared-data'));
    assert.ok(ids(two({}, { env: { VSA_KEY_DIR: '/srv/live/keys' } })).includes('shared-keys'));
    assert.ok(ids(two({}, { rest: { port: 8787 } })).includes('shared-port'));
    assert.ok(ids(two({}, { env: { R4R_2FA_DIR: '/srv/live/r4r' } })).includes('shared-r4r'));
});
test('a folder inside another one is a fault, also for keys, and keys inside the data folder', () => {
    assert.ok(ids(two({}, { env: { VSA_IDLE_DIR: '/srv/live/data/test' } })).includes('nested-data'));
    assert.ok(ids(two({}, { env: { VSA_KEY_DIR: '/srv/live/keys/t' } })).includes('nested-keys'));
    assert.ok(ids(two({ env: { VSA_KEY_DIR: '/srv/live/data/keys' } }, {})).includes('keys-with-data'));
    assert.ok(!ids(two({ env: { VSA_IDLE_DIR: '/srv/live/data2' } }, {})).includes('nested-data'), 'a name that only starts with the same letters is not nested');
});
test('the same operating-system user is a risk, not a fault; a bad port and a duplicate name are faults', () => {
    const r = two({}, { rest: { user: 'live' } }); assert.strictEqual(r.ok, true); assert.ok(r.findings.some((f) => f.what === 'shared-os-user' && f.level === 'risk'));
    assert.ok(ids(two({}, { rest: { port: 80 } })).includes('bad-port'));
    assert.ok(ids(check([{ name: 'a', env: { VSA_IDLE_DIR: '/a', VSA_KEY_DIR: '/ak', R4R_2FA_DIR: '/ar' } }, { name: 'a', env: { VSA_IDLE_DIR: '/b', VSA_KEY_DIR: '/bk', R4R_2FA_DIR: '/br' }, port: 9000 }])).includes('duplicate-name'));
});
test('with no settings at all, two instances share everything and are reported', () => {
    const r = check([{ name: 'a' }, { name: 'b' }]);
    assert.strictEqual(r.ok, false); for (const w of ['shared-data', 'shared-keys', 'shared-port']) assert.ok(ids(r).includes(w));
});
