/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { planFarm, totalDrops } = require('../src/farm');

const badges = [
    { appid: 1, dropsRemaining: 2, hours: 10 },
    { appid: 2, dropsRemaining: 0, hours: 99 },
    { appid: 3, dropsRemaining: 1, hours: 0.5 },
    { appid: 4, dropsRemaining: 5, hours: null },
    { appid: 5, dropsRemaining: 1, hours: 10 }
];

test('planFarm keeps only games with drops left, most played first, ties by app id', () => {
    assert.deepStrictEqual(planFarm(badges), [1, 5, 3, 4]);
});

test('planFarm honours the exclude list, the owned list and the simultaneous limit', () => {
    assert.deepStrictEqual(planFarm(badges, { excluded: [1] }), [5, 3, 4]);
    assert.deepStrictEqual(planFarm(badges, { owned: [3, 4] }), [3, 4]);
    assert.deepStrictEqual(planFarm(badges, { simultaneous: 2 }), [1, 5]);
});

test('planFarm ignores malformed entries', () => {
    assert.deepStrictEqual(planFarm([null, { appid: -1, dropsRemaining: 1 }, { appid: 7, dropsRemaining: 'x' }, { appid: 8, dropsRemaining: 1 }]), [8]);
    assert.deepStrictEqual(planFarm([]), []);
});

test('totalDrops sums drops and skips excluded games', () => {
    assert.strictEqual(totalDrops(badges), 9);
    assert.strictEqual(totalDrops(badges, [4]), 4);
});
