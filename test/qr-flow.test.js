/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const EventEmitter = require('node:events');
const { createQrFlow, qrMatrix } = require('../src/qr-login');

function fakeSession(script) {
    const s = new EventEmitter();
    s.cancelled = 0;
    s.cancelLoginAttempt = () => { s.cancelled++; };
    s.startWithQR = async () => { if (script) setImmediate(() => script(s)); return { qrChallengeUrl: 'https://s.team/q/1/123456789' }; };
    return s;
}
const tick = () => new Promise((r) => setImmediate(r));
const until = async (flow, wanted) => { for (let i = 0; i < 50 && flow.state().state !== wanted; i++) await tick(); return flow.state(); };

test('qrMatrix: a square of "0" and "1" characters, with the three finder squares in the corners', () => {
    const rows = qrMatrix('https://s.team/q/1/123456789012345678');
    assert.ok(rows.length >= 21 && rows.length <= 177);
    assert.ok(rows.every((r) => r.length === rows.length && /^[01]+$/.test(r)));
    const n = rows.length;
    assert.strictEqual(rows[0].slice(0, 7), '1111111');
    assert.strictEqual(rows[0].slice(n - 7), '1111111');
    assert.strictEqual(rows[n - 1].slice(0, 7), '1111111');
});

test('flow: waiting with a drawable code, then scanned, then done; the token goes only to onSignedIn', async () => {
    const saved = [];
    const session = fakeSession();
    const flow = createQrFlow({
        createSession: () => session,
        maskName: (n) => n.slice(0, 2) + '***' + n.slice(-1),
        onSignedIn: (r) => { saved.push(r); return { added: true, note: '' }; }
    });
    assert.deepStrictEqual(flow.state(), { state: 'idle' });

    assert.strictEqual(flow.start().state, 'starting');
    const waiting = await until(flow, 'waiting');
    assert.ok(Array.isArray(waiting.rows) && waiting.rows.length >= 21);
    assert.ok(waiting.secondsLeft > 0);

    session.emit('remoteInteraction');
    assert.strictEqual(flow.state().state, 'scanned');

    session.accountName = 'someaccount';
    session.refreshToken = 'SECRET.REFRESH.TOKEN';
    session.emit('authenticated');
    const done = await until(flow, 'done');
    assert.strictEqual(done.account, 'so***t');
    assert.strictEqual(done.added, true);
    assert.deepStrictEqual(saved, [{ accountName: 'someaccount', refreshToken: 'SECRET.REFRESH.TOKEN' }]);
    const text = JSON.stringify(flow.state());
    assert.ok(!text.includes('SECRET') && !text.includes('someaccount'), 'the page never gets the token or the full login name');
});

test('flow: a second start while one runs returns the running one; cancel stops it and ignores late answers', async () => {
    let made = 0;
    const session = fakeSession();
    const flow = createQrFlow({ createSession: () => { made++; return session; }, onSignedIn: () => assert.fail('must not save') });
    flow.start();
    await until(flow, 'waiting');
    flow.start();
    assert.strictEqual(made, 1);

    assert.strictEqual(flow.cancel().state, 'cancelled');
    assert.strictEqual(session.cancelled, 1);
    session.accountName = 'late';
    session.refreshToken = 'T';
    session.emit('authenticated'); // too late
    await tick();
    assert.strictEqual(flow.state().state, 'cancelled');

    const next = fakeSession();
    const flow2 = createQrFlow({ createSession: () => next, onSignedIn: () => ({}) });
    flow2.start(); await until(flow2, 'waiting'); flow2.cancel();
    assert.strictEqual(flow2.start().state, 'starting'); // can start again after a cancel
});

test('flow: expiry, a Steam error and a failing save end as "failed" with a message', async () => {
    const expired = createQrFlow({ createSession: () => fakeSession((s) => s.emit('timeout')), onSignedIn: () => ({}) });
    expired.start();
    assert.match((await until(expired, 'failed')).error, /expired/);

    const denied = createQrFlow({ createSession: () => fakeSession((s) => s.emit('error', new Error('AccessDenied'))), onSignedIn: () => ({}) });
    denied.start();
    assert.match((await until(denied, 'failed')).error, /AccessDenied/);

    const nosave = createQrFlow({
        createSession: () => fakeSession((s) => { s.accountName = 'x'; s.refreshToken = 'T'; s.emit('authenticated'); }),
        onSignedIn: () => { throw new Error('disk full'); }
    });
    nosave.start();
    assert.match((await until(nosave, 'failed')).error, /disk full/);
});

test('flow: when the code cannot be drawn the attempt is stopped and reported', async () => {
    const session = fakeSession();
    const flow = createQrFlow({ createSession: () => session, makeMatrix: () => { throw new Error('boom'); }, onSignedIn: () => ({}) });
    flow.start();
    const failed = await until(flow, 'failed');
    assert.match(failed.error, /could not be drawn/);
    assert.strictEqual(session.cancelled, 1);
});

test('flow: "already running" accounts are reported as renewed, not added', async () => {
    const flow = createQrFlow({
        createSession: () => fakeSession((s) => { s.accountName = 'x'; s.refreshToken = 'T'; s.emit('authenticated'); }),
        onSignedIn: () => ({ added: false, note: 'renewed' })
    });
    flow.start();
    const done = await until(flow, 'done');
    assert.strictEqual(done.added, false);
    assert.strictEqual(done.note, 'renewed');
});
