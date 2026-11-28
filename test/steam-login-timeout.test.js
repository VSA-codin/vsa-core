/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const { interactiveLogin } = require('../src/steam');

function fakeClient(onLogOn) {
    const client = new EventEmitter();
    client.loggedOff = 0;
    client.logOn = (details) => { client.details = details; if (onLogOn) onLogOn(client); };
    client.logOff = () => { client.loggedOff++; };
    return client;
}

test('interactiveLogin gives up when Steam does not answer, and says so', async () => {
    const client = fakeClient();
    await assert.rejects(
        interactiveLogin({ account: 'a', password: 'p', askCode: () => '', timeoutMs: 30, makeClient: () => client }),
        (err) => err.code === 'TIMEOUT' && /did not answer within/.test(err.message)
    );
    assert.strictEqual(client.loggedOff, 1);
});

test('interactiveLogin returns the token and does not time out afterwards', async () => {
    const client = fakeClient((c) => setImmediate(() => c.emit('refreshToken', 'TOKEN')));
    const token = await interactiveLogin({ account: 'a', password: 'p', askCode: () => '', timeoutMs: 30, makeClient: () => client });
    assert.strictEqual(token, 'TOKEN');
    await new Promise((r) => setTimeout(r, 60));
    assert.strictEqual(client.loggedOff, 1);
});

test('the clock does not run while a Steam Guard code is being asked for', async () => {
    const client = fakeClient((c) => setImmediate(() => c.emit('steamGuard', null, (code) => {
        assert.strictEqual(code, '12345');
        setImmediate(() => c.emit('refreshToken', 'TOKEN2'));
    }, false)));
    const token = await interactiveLogin({
        account: 'a', password: 'p', timeoutMs: 40, makeClient: () => client,
        askCode: () => new Promise((resolve) => setTimeout(() => resolve('12345'), 120)) // slower than the timeout
    });
    assert.strictEqual(token, 'TOKEN2');
});

test('the clock restarts after the code is handed over', async () => {
    const client = fakeClient((c) => setImmediate(() => c.emit('steamGuard', null, () => { /* Steam never answers */ }, false)));
    await assert.rejects(
        interactiveLogin({ account: 'a', password: 'p', askCode: () => '12345', timeoutMs: 30, makeClient: () => client }),
        (err) => err.code === 'TIMEOUT'
    );
});

test('a failed code lookup rejects with that error, not a timeout', async () => {
    const client = fakeClient((c) => setImmediate(() => c.emit('steamGuard', 'x.com', () => {}, false)));
    await assert.rejects(
        interactiveLogin({ account: 'a', password: 'p', askCode: () => { throw new Error('no code'); }, timeoutMs: 30, makeClient: () => client }),
        /no code/
    );
});

test('timeoutMs 0 turns the limit off', async () => {
    const client = fakeClient((c) => setTimeout(() => c.emit('refreshToken', 'LATE'), 60));
    assert.strictEqual(await interactiveLogin({ account: 'a', password: 'p', askCode: () => '', timeoutMs: 0, makeClient: () => client }), 'LATE');
});
