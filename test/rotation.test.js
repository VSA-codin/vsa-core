/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { selectGames, makeBatches, chooseBatch } = require('../src/rotation');

const apps = {
    10: { appinfo: { common: { type: 'Game' } } },
    20: { appinfo: { common: { type: 'game' } } },
    30: { appinfo: { common: { type: 'DLC' } } },
    40: { appinfo: { common: { type: 'Tool' } } },
    50: { appinfo: { common: {} } },
    60: { appinfo: { common: { type: 'Game' } } }
};

test('selectGames keeps only games and honours the exclude list', () => {
    assert.deepStrictEqual(selectGames([60, 10, 20, 30, 40, 50, 99], apps, [60]), [10, 20]);
    assert.deepStrictEqual(selectGames([], apps), []);
    assert.deepStrictEqual(selectGames([10], undefined), []);
});

test('makeBatches splits by size', () => {
    assert.deepStrictEqual(makeBatches([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
    assert.deepStrictEqual(makeBatches([], 32), []);
});

const HOUR = 3600 * 1000;
const batches = [[1], [2], [3]];

test('chooseBatch: first run starts at batch 0', () => {
    assert.deepStrictEqual(chooseBatch({ batches, state: null, now: 1000, intervalMs: 6 * HOUR }),
        { batchIndex: 0, rotatedAt: 1000, changed: true });
    assert.strictEqual(chooseBatch({ batches: [], state: null, now: 0, intervalMs: HOUR }), null);
});

test('chooseBatch: a restart before the interval keeps the batch', () => {
    const state = { batchIndex: 1, rotatedAt: 0 };
    assert.deepStrictEqual(chooseBatch({ batches, state, now: 5 * HOUR, intervalMs: 6 * HOUR }),
        { batchIndex: 1, rotatedAt: 0, changed: false });
});

test('chooseBatch: advances when the interval is over, wraps around, and on timer', () => {
    const state = { batchIndex: 2, rotatedAt: 0 };
    assert.deepStrictEqual(chooseBatch({ batches, state, now: 6 * HOUR, intervalMs: 6 * HOUR }),
        { batchIndex: 0, rotatedAt: 6 * HOUR, changed: true });
    assert.strictEqual(chooseBatch({ batches, state: { batchIndex: 0, rotatedAt: 0 }, now: 1, intervalMs: 6 * HOUR, advance: true }).batchIndex, 1);
});

test('chooseBatch: a saved index outside the library falls back to batch 0', () => {
    const r = chooseBatch({ batches, state: { batchIndex: 9, rotatedAt: 0 }, now: 10, intervalMs: HOUR });
    assert.strictEqual(r.batchIndex, 0);
    assert.strictEqual(r.changed, true);
});
