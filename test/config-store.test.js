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
const { validate, loadConfig } = require('../src/config');
const { createStore } = require('../src/store');
const { dataDir } = require('../src/paths');
const { maskLogin } = require('../src/privacy');
const { tokenExpiry } = require('../src/jwt');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-idle-test-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('config: defaults are privacy friendly', () => {
    const c = validate({});
    assert.strictEqual(c.persona, 'invisible');
    assert.strictEqual(c.idle.batchSize, 32);
    assert.strictEqual(c.idle.rotateHours, 6);
    assert.strictEqual(c.accounts, null);
});

test('config: rejects bad values with a clear message', () => {
    assert.throws(() => validate({ idle: { batchSize: 33 } }), /batchSize/);
    assert.throws(() => validate({ idle: { batchSize: 0 } }), /batchSize/);
    assert.throws(() => validate({ idle: { rotateHours: 0.1 } }), /rotateHours/);
    assert.throws(() => validate({ idle: { excludeApps: ['x'] } }), /excludeApps/);
    assert.throws(() => validate({ persona: 'loud' }), /persona/);
    assert.throws(() => validate({ accounts: [''] }), /accounts/);
    assert.throws(() => validate([]), /object/);
});

test('config: missing file means defaults, broken file is an error', () => {
    assert.strictEqual(loadConfig(path.join(tmp, 'nope.json')).persona, 'invisible');
    const bad = path.join(tmp, 'bad.json');
    fs.writeFileSync(bad, '{ not json');
    assert.throws(() => loadConfig(bad), /not valid JSON/);
});

test('paths: VSA_IDLE_DIR wins, platform defaults differ', () => {
    assert.strictEqual(dataDir({ VSA_IDLE_DIR: '/x/y' }, 'linux', '/h'), path.resolve('/x/y'));
    assert.strictEqual(dataDir({}, 'linux', '/h'), path.join('/h', '.config', 'vsa-idle'));
    assert.strictEqual(dataDir({ APPDATA: 'C:\\A' }, 'win32', 'C:\\h'), path.join('C:\\A', 'vsa-idle'));
});

test('store: tokens round-trip and the files are private', () => {
    const dir = path.join(tmp, 'store1');
    const s = createStore(dir);
    s.setToken('alice', 'tok-a');
    s.setToken('bob', 'tok-b');
    assert.strictEqual(s.getToken('alice'), 'tok-a');
    assert.deepStrictEqual(s.listAccounts().sort(), ['alice', 'bob']);
    assert.strictEqual(s.getToken('carol'), null);
    if (process.platform !== 'win32') {
        assert.strictEqual(fs.statSync(dir).mode & 0o777, 0o700);
        assert.strictEqual(fs.statSync(path.join(dir, 'tokens.json')).mode & 0o777, 0o600);
    }
    assert.strictEqual(s.removeToken('alice'), true);
    assert.strictEqual(s.removeToken('alice'), false);
    assert.deepStrictEqual(s.listAccounts(), ['bob']);
});

test('store: dangerous account names are rejected', () => {
    const s = createStore(path.join(tmp, 'store2'));
    assert.throws(() => s.setToken('__proto__', 't'), /Invalid/);
    assert.throws(() => s.getToken('a\nb'), /Invalid/);
    assert.strictEqual(s.getToken('constructor' + 'x'), null);
    assert.throws(() => s.getToken('constructor'), /Invalid/);
});

test('store: state is saved and purge removes everything it created', () => {
    const dir = path.join(tmp, 'store3');
    const s = createStore(dir);
    s.setToken('alice', 't');
    s.setState('alice', { batchIndex: 2, rotatedAt: 123 });
    assert.deepStrictEqual(s.getState('alice'), { batchIndex: 2, rotatedAt: 123 });
    assert.strictEqual(s.purge(), 2);
    assert.deepStrictEqual(s.listAccounts(), []);
    assert.strictEqual(s.getState('alice'), null);
    assert.deepStrictEqual(fs.readdirSync(dir), []);
});

test('privacy: login names are masked', () => {
    assert.strictEqual(maskLogin('vsampleaccount'), 'vs***t');
    assert.strictEqual(maskLogin('abc'), '***');
    assert.strictEqual(maskLogin(''), '***');
});

test('jwt: reads the expiry from a token payload and tolerates garbage', () => {
    const payload = Buffer.from(JSON.stringify({ exp: 2000000000 })).toString('base64url');
    assert.strictEqual(tokenExpiry('h.' + payload + '.s').getTime(), 2000000000 * 1000);
    assert.strictEqual(tokenExpiry('garbage'), null);
    assert.strictEqual(tokenExpiry(''), null);
});
