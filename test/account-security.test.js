/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const sec = require('../src/account-security');

const acc = (over = {}) => Object.assign({ label: 'ab***d', status: 'online', loginDaysLeft: 90, lastErrorKind: null, lastErrorAt: null, reconnects: 0, quarantined: false }, over);

test('session state: needs-login, expired, expiring soon, ok, unknown; never a secret in the result', () => {
    const r = sec.build({ accounts: [acc({ label: 'a1', status: 'needs-login' }), acc({ label: 'a2', loginDaysLeft: 0 }), acc({ label: 'a3', loginDaysLeft: 5 }), acc({ label: 'a4' }), acc({ label: 'a5', loginDaysLeft: null }), acc({ label: 'a6', quarantined: true })], now: 1 });
    assert.deepStrictEqual(r.accounts.map((a) => a.session), ['login-needed', 'expired', 'expires-soon', 'ok', 'unknown', 'ok']);
    assert.strictEqual(r.counts.loginNeeded, 2); assert.strictEqual(r.counts.expiresSoon, 1);
    assert.ok(r.accounts[5].warnings.some((w) => /quarantine/.test(w)));
    assert.ok(!/token|password|secret"/i.test(JSON.stringify(r.accounts)));
});

test('local 2FA: present, pending, none, and unknown when it cannot be read or the account is not listed', () => {
    const accounts = [acc({ label: 'a1' }), acc({ label: 'a2' }), acc({ label: 'a3' }), acc({ label: 'a4' })];
    const r = sec.build({ accounts, twofa: [{ label: 'a1', guard: true, pending: false }, { label: 'a2', guard: false, pending: true }, { label: 'a3', guard: false, pending: false }] });
    assert.deepStrictEqual(r.accounts.map((a) => a.twofa), ['local-secret-present', 'setup-pending', 'none', 'unknown']);
    assert.ok(r.accounts[1].warnings.some((w) => /not finished/.test(w)));
    assert.strictEqual(r.counts.withoutLocal2fa, 1);
    assert.ok(sec.build({ accounts, twofa: null }).accounts.every((a) => a.twofa === 'unknown'));
});

test('recovery copy and local warnings are global; the limits are always stated; the last problem is a kind, not text', () => {
    const r = sec.build({ accounts: [acc({ lastErrorKind: 'slow', lastErrorAt: 5, reconnects: 2 }), acc({ label: 'x', lastErrorKind: 'bad kind with spaces' })], recovery: 'none', localWarnings: ['Host hardening is 7 of 10.', 42] });
    assert.deepStrictEqual(r.accounts[0].lastProblem, { kind: 'slow', at: 5 });
    assert.strictEqual(r.accounts[1].lastProblem, null);
    assert.strictEqual(r.warnings.length, 2);
    assert.ok(sec.build({ accounts: [], recovery: 'stale' }).warnings[0].includes('does not cover'));
    assert.strictEqual(sec.build({ accounts: [], recovery: 'current' }).warnings.length, 0);
    assert.ok(r.limits.some((l) => /cannot say that an account is safe/.test(l)));
    assert.ok(r.limits.some((l) => /Only the last connection problem/.test(l)));
    assert.strictEqual(sec.build({ accounts: Array(100).fill(acc()) }).accounts.length, 64);
});
