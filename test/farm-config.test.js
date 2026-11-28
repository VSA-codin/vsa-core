/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { validate } = require('../src/config');

test('farm config: off by default, sane limits', () => {
    assert.deepStrictEqual(validate({}).farm, { enabled: false, simultaneous: 32, recheckMinutes: 15 });
    assert.deepStrictEqual(validate({ farm: { enabled: true, simultaneous: 8, recheckMinutes: 30 } }).farm, { enabled: true, simultaneous: 8, recheckMinutes: 30 });
});

test('farm config: rejects bad values with a clear message', () => {
    assert.throws(() => validate({ farm: [] }), /"farm"/);
    assert.throws(() => validate({ farm: { enabled: 'yes' } }), /farm\.enabled/);
    assert.throws(() => validate({ farm: { simultaneous: 0 } }), /farm\.simultaneous/);
    assert.throws(() => validate({ farm: { simultaneous: 33 } }), /farm\.simultaneous/);
    assert.throws(() => validate({ farm: { recheckMinutes: 1 } }), /farm\.recheckMinutes/);
    assert.throws(() => validate({ farm: { recheckMinutes: 1000 } }), /farm\.recheckMinutes/);
});
