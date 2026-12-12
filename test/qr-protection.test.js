/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const EventEmitter = require('node:events');
const { createQrFlow, checkChallengeUrl, APPROVED_QR_HOSTS } = require('../src/qr-login');
const { redact } = require('../src/redact');

test('the QR address must be https on an approved Steam host, without credentials or a port', () => {
    assert.deepStrictEqual(APPROVED_QR_HOSTS.slice().sort(), ['s.team', 'steamcommunity.com']);
    assert.strictEqual(checkChallengeUrl('https://s.team/q/1/123456789').host, 's.team');
    assert.strictEqual(checkChallengeUrl('https://S.TEAM/q/1/1').ok, true);
    assert.strictEqual(checkChallengeUrl('https://steamcommunity.com/q/1/1').ok, true);
    for (const bad of [
        'http://s.team/q/1/1', 'https://s.team.evil.example/q/1/1', 'https://evil.example/s.team/q/1/1', 'https://s.team@evil.example/q/1/1',
        'https://user:pw@s.team/q/1/1', 'https://s.team:8443/q/1/1', 'https://steamcommunlty.com/q/1/1', 'https://1.2.3.4/q/1/1',
        'javascript:alert(1)', 'ftp://s.team/x', '//s.team/q/1/1', '', 'not a url'
    ]) assert.strictEqual(checkChallengeUrl(bad).ok, false, bad);
    assert.match(checkChallengeUrl('https://evil.example/x').reason, /evil\.example.*not an approved Steam host/);
});

function sessionWith(url) {
    const s = new EventEmitter();
    s.cancelled = 0;
    s.cancelLoginAttempt = () => { s.cancelled++; };
    s.startWithQR = async () => ({ qrChallengeUrl: url });
    return s;
}
const tick = () => new Promise((r) => setImmediate(r));
const until = async (flow, wanted) => { for (let i = 0; i < 50 && flow.state().state !== wanted; i++) await tick(); return flow.state(); };

test('flow: a substituted host fails the attempt, shows no code and stops the session', async () => {
    const session = sessionWith('https://login-steam.evil.example/q/1/1');
    const flow = createQrFlow({ createSession: () => session, onSignedIn: () => assert.fail('nothing may be saved') });
    flow.start();
    const s = await until(flow, 'failed');
    assert.strictEqual(s.state, 'failed');
    assert.match(s.error, /not an approved Steam host/);
    assert.ok(!('rows' in s) && !('host' in s));
    assert.ok(session.cancelled >= 1);
});

test('flow: the page learns the service name while waiting; after the end no code, host or token stays in the state', async () => {
    const session = sessionWith('https://s.team/q/1/123456789');
    const saved = [];
    const flow = createQrFlow({ createSession: () => session, onSignedIn: (r) => { saved.push(r); return { added: true }; } });
    flow.start();
    const waiting = await until(flow, 'waiting');
    assert.strictEqual(waiting.host, 's.team');
    assert.ok(Array.isArray(waiting.rows));
    session.accountName = 'someone'; session.refreshToken = 'REFRESH-TOKEN-VALUE-0123456789abcdef0123456789';
    session.emit('authenticated');
    const done = await until(flow, 'done');
    assert.strictEqual(done.state, 'done');
    const text = JSON.stringify(done);
    assert.ok(!('rows' in done) && !('host' in done), 'the code is dropped when the attempt ends');
    assert.ok(!text.includes('REFRESH') && !text.includes('s.team/q'), 'no token or address in the state');
    assert.strictEqual(saved.length, 1);

    const flow2 = createQrFlow({ createSession: () => sessionWith('https://s.team/q/1/5'), onSignedIn: () => ({}) });
    flow2.start();
    await until(flow2, 'waiting');
    flow2.cancel();
    assert.deepStrictEqual(flow2.state(), { state: 'cancelled' });
});

test('the log redactor removes the QR address path and a refresh token if one is ever logged by mistake', () => {
    const line = redact('QR https://s.team/q/1/123456789012345 token eyJhbGciOiJFZERTQSJ9.eyJzdWIiOiIxMjMifQ.c2lnbmF0dXJl');
    assert.ok(!line.includes('123456789012345'));
    assert.ok(!line.includes('eyJhbGci'));
});
