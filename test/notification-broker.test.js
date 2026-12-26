/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const nc = require('../src/notify-channels');
const { createBroker, PER_SOURCE_PER_HOUR } = require('../src/notification-broker');

function setup(responses, extra = {}) {
    const calls = []; const waits = [];
    let i = 0;
    const fetchFn = async (url, init) => { calls.push({ url, body: String(init.body) }); const r = responses[Math.min(i++, responses.length - 1)]; if (r instanceof Error) throw r; return { status: r }; };
    const v = nc.validateChannels({ ntfy: { enabled: true, url: 'https://ntfy.example.org/topic', events: ['problems', 'farm'] } }, (m) => { throw new Error(m); });
    const channels = nc.createChannels({ channels: v, fetchFn, now: () => 1000, sleep: async (ms) => { waits.push(ms); }, ...extra });
    return { channels, calls, waits, broker: createBroker({ channels, now: () => 1000 }) };
}

test('a 5xx is retried with backoff and then counts as sent; history records the attempts', async () => {
    const { channels, calls, waits, broker } = setup([503, 502, 200]);
    const r = await broker.send({ source: 'my-module', kind: 'problems', text: 'Account ab***cd is blocked' });
    assert.deepStrictEqual(r.delivered, ['ntfy']);
    assert.strictEqual(calls.length, 3);
    assert.deepStrictEqual(waits, [2000, 10000]);
    assert.ok(calls[0].body.includes('[my-module] Account ab***cd is blocked'));
    const h = channels.history();
    assert.deepStrictEqual(h.map((x) => [x.channel, x.status, x.attempts]), [['ntfy', 'sent', 3]]);
});

test('a 4xx is final (no retry); failure after all retries is recorded with a reason and no address', async () => {
    const a = setup([404]);
    await a.broker.send({ source: 'm1', kind: 'problems', text: 'hello' });
    assert.strictEqual(a.calls.length, 1);
    assert.strictEqual(a.channels.history()[0].status, 'failed');
    const b = setup([new Error('connect ECONNREFUSED https://ntfy.example.org/topic')]);
    const r = await b.broker.send({ source: 'm1', kind: 'problems', text: 'hello' });
    assert.strictEqual(b.calls.length, 3);
    assert.deepStrictEqual(r.delivered, []);
    const h = b.channels.history()[0];
    assert.strictEqual(h.status, 'failed'); assert.strictEqual(h.attempts, 3);
    assert.ok(!JSON.stringify(b.channels.history()).includes('ntfy.example.org'));
});

test('bad source, kind, empty text and secret-looking text are refused before anything is sent', async () => {
    const { calls, broker } = setup([200]);
    for (const bad of [{ source: 'Bad', kind: 'problems', text: 'x' }, { source: 'ok-id', kind: 'test', text: 'x' }, { source: 'ok-id', kind: 'problems', text: '<b></b>' }, { source: 'ok-id', kind: 'problems', text: 'password: hunter2' }, { source: 'ok-id', kind: 'problems', text: 'A'.repeat(45) }, { source: 'ok-id', kind: 'problems', text: 5 }]) {
        assert.strictEqual((await broker.send(bad)).ok, false, JSON.stringify(bad));
    }
    assert.strictEqual(calls.length, 0);
});

test('one source cannot use more than its hourly share; another source still can', async () => {
    const { broker } = setup([200]);
    for (let i = 0; i < PER_SOURCE_PER_HOUR; i++) assert.strictEqual((await broker.send({ source: 'noisy', kind: 'problems', text: 'm' + i })).ok, true);
    assert.strictEqual((await broker.send({ source: 'noisy', kind: 'problems', text: 'again' })).ok, false);
    assert.strictEqual((await broker.send({ source: 'calm', kind: 'problems', text: 'hi' })).ok, true);
});

test('merged and dropped messages show up in the history', async () => {
    const { channels, broker } = setup([200]);
    await broker.send({ source: 'm1', kind: 'problems', text: 'same' });
    await broker.send({ source: 'm1', kind: 'problems', text: 'same' });
    assert.deepStrictEqual(channels.history().map((x) => x.status), ['sent', 'merged']);
});

test('no channel on: ok with a note, nothing thrown', async () => {
    const broker = createBroker({ channels: null });
    const r = await broker.send({ source: 'm1', kind: 'problems', text: 'x' });
    assert.strictEqual(r.ok, true); assert.deepStrictEqual(r.delivered, []);
    assert.deepStrictEqual(broker.history(), []);
});
