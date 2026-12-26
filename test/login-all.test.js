/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { readPasswords, planLogins, isRateLimit } = require('../src/login-all');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-loginall-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('readPasswords keeps only usable entries and never echoes a password in an error', () => {
    const file = path.join(tmp, 'p.json');
    fs.writeFileSync(file, JSON.stringify({ one: 'pw-one', two: '', three: 5, four: 'pw-four', ' ': 'x' }));
    assert.deepStrictEqual([...readPasswords(file).keys()], ['one', 'four']);

    fs.writeFileSync(file, '["pw-secret"]');
    assert.throws(() => readPasswords(file), (e) => /JSON object/.test(e.message) && !e.message.includes('pw-secret'));
    fs.writeFileSync(file, '{ pw-secret');
    assert.throws(() => readPasswords(file), (e) => /not valid JSON/.test(e.message) && !e.message.includes('pw-secret'));
    assert.throws(() => readPasswords(path.join(tmp, 'missing.json')), /not found/);
});

test('planLogins skips signed-in accounts and accounts without a secret, honours --only and --force', () => {
    const base = { logins: ['A1', 'b2', 'c3', 'd4'], hasToken: (l) => l === 'A1', hasSecret: (l) => l !== 'c3' };
    const plan = planLogins(base);
    assert.deepStrictEqual(plan.todo, ['b2', 'd4']);
    assert.deepStrictEqual(plan.skipped.map((s) => s.login + ':' + s.reason), ['A1:already signed in', 'c3:no authenticator secret in the Guard file']);

    assert.deepStrictEqual(planLogins(Object.assign({ only: ['a1', 'D4'], force: true }, base)).todo, ['A1', 'd4']);
    assert.deepStrictEqual(planLogins(Object.assign({ only: ['nobody'] }, base)), { todo: [], skipped: [] });
});

test('isRateLimit recognises the two "slow down" answers only', () => {
    const E = { RateLimitExceeded: 84, AccountLoginDeniedThrottle: 87 };
    assert.strictEqual(isRateLimit({ eresult: 84 }, E), true);
    assert.strictEqual(isRateLimit({ eresult: 87 }, E), true);
    assert.strictEqual(isRateLimit({ eresult: 5 }, E), false);
    assert.strictEqual(isRateLimit(new Error('x'), E), false);
    assert.strictEqual(isRateLimit(null, E), false);
});

test('login-all refuses missing options and a bad delay before anything is read or sent', () => {
    const run = (args) => spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'vsa-idle.js'), 'login-all'].concat(args), { env: Object.assign({}, process.env, { VSA_IDLE_DIR: tmp }), encoding: 'utf8' });
    assert.strictEqual(run([]).status, 2);
    assert.strictEqual(run(['--passwords-file', 'a', '--guard-file', 'b', '--delay', '1']).status, 2);
    const r = run(['--passwords-file', path.join(tmp, 'nope.json'), '--guard-file', path.join(tmp, 'nope2.json')]);
    assert.strictEqual(r.status, 2);
    assert.match(r.stderr, /Password file not found/);
});
