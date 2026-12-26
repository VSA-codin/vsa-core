/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { createStartQueue } = require('../src/start-queue');

function fakeTimers() {
    const list = [];
    return { list, setTimeout: (fn, ms) => { const t = { fn, ms, cleared: false }; list.push(t); return t; }, clearTimeout: (t) => { if (t) t.cleared = true; },
        fire(ms) { const t = list.find((x) => !x.cleared && !x.fired && x.ms === ms); assert.ok(t, 'no timer of ' + ms); t.fired = true; t.fn(); } };
}
const fakeIdler = (account, calls) => ({ account, who: account, stopped: false, start() { calls.push(account); } });
const logs = () => { const l = []; return { l, info: (m) => l.push(m), warn: (m) => l.push('WARN ' + m) }; };

test('accounts start one at a time: the next only after the one before is settled', () => {
    const timers = fakeTimers(); const calls = []; const log = logs();
    const q = createStartQueue({ log, timers, maxWaitMs: 1000, gapMs: 50 });
    ['a', 'b', 'c'].forEach((n) => q.add(fakeIdler(n, calls)));
    assert.deepStrictEqual(calls, ['a'], 'only the first starts');
    assert.strictEqual(q.waitingCount(), 2);
    assert.strictEqual(q.settled('b'), false, 'a settle from an account that is not current changes nothing');
    assert.strictEqual(q.settled('a'), true);
    assert.deepStrictEqual(calls, ['a'], 'a short gap first');
    timers.fire(50);
    assert.deepStrictEqual(calls, ['a', 'b']);
    q.settled('b'); timers.fire(50);
    assert.deepStrictEqual(calls, ['a', 'b', 'c']);
    q.settled('c');
    assert.strictEqual(q.current(), null);
});

test('an account that never settles does not block the others: it is passed after the time limit', () => {
    const timers = fakeTimers(); const calls = []; const log = logs();
    const q = createStartQueue({ log, timers, maxWaitMs: 1000, gapMs: 50 });
    ['a', 'b'].forEach((n) => q.add(fakeIdler(n, calls)));
    timers.fire(1000);
    assert.ok(log.l.some((m) => /WARN a: its library is not complete after/.test(m)));
    timers.fire(50);
    assert.deepStrictEqual(calls, ['a', 'b']);
});

test('a stopped (removed) account is skipped, one added later starts when the queue is idle, a failing start does not stall', () => {
    const timers = fakeTimers(); const calls = []; const log = logs();
    const q = createStartQueue({ log, timers, maxWaitMs: 1000, gapMs: 50 });
    const gone = fakeIdler('gone', calls); gone.stopped = true;
    const bad = { account: 'bad', who: 'bad', stopped: false, start() { throw new Error('boom'); } };
    q.add(fakeIdler('a', calls)); q.add(gone); q.add(bad); q.add(fakeIdler('c', calls));
    q.settled('a'); timers.fire(50);   // gone is skipped, bad throws and is finished at once
    assert.ok(log.l.some((m) => /WARN bad: could not start \(boom\)/.test(m)));
    timers.fire(50);
    assert.deepStrictEqual(calls, ['a', 'c']);
    q.settled('c');
    q.add(fakeIdler('late', calls));
    assert.deepStrictEqual(calls, ['a', 'c', 'late']);
});
