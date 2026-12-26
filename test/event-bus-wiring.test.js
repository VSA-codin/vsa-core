/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createEventBus } = require('../src/event-bus');
const { Idler } = require('../src/idler');

function make(events) {
    const log = { info() {}, warn() {}, error() {}, debug() {} };
    return new Idler({ account: 'alice_login', client: { on() {}, removeListener() {} }, enums: {}, config: { idle: { excludeApps: [] }, farm: {} }, store: {}, log, getToken: () => null, events });
}

test('a change of status is published once, with the masked label and no login', () => {
    const bus = createEventBus();
    const seen = [];
    bus.subscribe(['account.status.changed'], (e) => seen.push(e));
    const idler = make(bus);
    idler.status = 'connecting';
    idler.status = 'connecting';
    idler.status = 'online';
    assert.deepStrictEqual(seen.map((e) => e.data), [{ from: 'queued', to: 'connecting' }, { from: 'connecting', to: 'online' }]);
    assert.ok(seen.every((e) => e.account === idler.label && !JSON.stringify(e).includes('alice_login')));
});

test('without a bus the idler behaves as before', () => {
    const idler = make(null);
    idler.status = 'online';
    assert.strictEqual(idler.status, 'online');
});

test('a bus that refuses an event does not break the idler', () => {
    const idler = make({ publish() { throw new Error('refused'); } });
    idler.status = 'online';
    assert.strictEqual(idler.status, 'online');
});
