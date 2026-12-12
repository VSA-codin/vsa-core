/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const EventEmitter = require('node:events');
const { qrLogin, renderQr } = require('../src/qr-login');

function fakeSession(script) {
    const s = new EventEmitter();
    s.cancelled = 0;
    s.cancelLoginAttempt = () => { s.cancelled++; };
    s.startWithQR = async () => { setImmediate(() => script(s)); return { actionRequired: true, qrChallengeUrl: 'https://s.team/q/1/123456789' }; };
    return s;
}

test('QR login: shows the address, reports the scan, returns the account and token, cancels the polling', async () => {
    const seen = [];
    const session = fakeSession((s) => {
        s.emit('remoteInteraction');
        s.accountName = 'someaccount';
        s.refreshToken = 'REFRESH.TOKEN.VALUE';
        s.emit('authenticated');
    });
    const result = await qrLogin({ createSession: () => session, onChallenge: (u) => seen.push(['qr', u]), onScanned: () => seen.push(['scanned']) });
    assert.deepStrictEqual(result, { accountName: 'someaccount', refreshToken: 'REFRESH.TOKEN.VALUE' });
    assert.deepStrictEqual(seen, [['qr', 'https://s.team/q/1/123456789'], ['scanned']]);
    assert.strictEqual(session.cancelled, 1);
});

test('QR login: a timeout, a polling error, a missing token and a bad address all end with a clear error', async () => {
    await assert.rejects(qrLogin({ createSession: () => fakeSession((s) => s.emit('timeout')), onChallenge() {} }), /expired/);
    await assert.rejects(qrLogin({ createSession: () => fakeSession((s) => s.emit('error', new Error('AccessDenied'))), onChallenge() {} }), /AccessDenied/);
    await assert.rejects(qrLogin({ createSession: () => fakeSession((s) => { s.accountName = 'x'; s.emit('authenticated'); }), onChallenge() {} }), /usable token/);

    const bad = fakeSession(() => {});
    bad.startWithQR = async () => ({ qrChallengeUrl: 'javascript:alert(1)' });
    await assert.rejects(qrLogin({ createSession: () => bad, onChallenge() {} }), /QR address/);

    const failing = fakeSession(() => {});
    failing.startWithQR = async () => { throw new Error('NoConnection'); };
    await assert.rejects(qrLogin({ createSession: () => failing, onChallenge() {} }), /NoConnection/);
    await assert.rejects(qrLogin({ createSession: () => { throw new Error('boom'); }, onChallenge() {} }), /boom/);
});

test('QR login: a display problem in the scan callback does not break the login; the timeout is passed to the session', async () => {
    const session = fakeSession((s) => {
        s.emit('remoteInteraction');
        s.accountName = 'a'; s.refreshToken = 'b';
        s.emit('authenticated');
    });
    const result = await qrLogin({ createSession: () => session, onChallenge() {}, onScanned: () => { throw new Error('console closed'); }, timeoutMs: 1234 });
    assert.strictEqual(result.accountName, 'a');
    assert.strictEqual(session.loginTimeout, 1234);
});

test('renderQr draws a code in the terminal for a real address', () => {
    const out = [];
    assert.strictEqual(renderQr('https://s.team/q/1/123456789', (t) => out.push(t)), true);
    assert.ok(out.join('\n').length > 100, 'a multi-line block is printed');
});
