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
const http = require('node:http');
const { hashPassword, verifyPassword, verifyLogin, checkUsername, checkPassword } = require('../src/web/auth');
const { createStore } = require('../src/store');
const { createWebServer } = require('../src/web/server');
const { validate } = require('../src/config');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-idle-webauth-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('password hashes are salted scrypt, verify only the right password and never contain the password', () => {
    const a = hashPassword('correct horse battery');
    const b = hashPassword('correct horse battery');
    assert.notStrictEqual(a, b, 'random salt');
    assert.match(a, /^scrypt\$16384\$8\$1\$/);
    assert.ok(!a.includes('correct'));
    assert.strictEqual(verifyPassword('correct horse battery', a), true);
    assert.strictEqual(verifyPassword('correct horse batterz', a), false);
    assert.strictEqual(verifyPassword('', a), false);
    assert.strictEqual(verifyPassword('x', 'garbage'), false);
    assert.strictEqual(verifyPassword('x', null), false);
});

test('user name and password rules', () => {
    assert.strictEqual(checkUsername('vsa.admin'), 'vsa.admin');
    for (const bad of ['ab', 'a b c', 'x'.repeat(33), '', 'ü-ser', null]) assert.throws(() => checkUsername(bad), /user name/);
    assert.throws(() => checkPassword('short'), /at least 10/);
    assert.throws(() => checkPassword('x'.repeat(201)), /at most 200/);
});

test('verifyLogin needs both parts; a missing entry is always a failure', () => {
    const entry = { username: 'admin', hash: hashPassword('a long enough password') };
    assert.strictEqual(verifyLogin('admin', 'a long enough password', entry), true);
    assert.strictEqual(verifyLogin('Admin', 'a long enough password', entry), false);
    assert.strictEqual(verifyLogin('admin', 'wrong password here', entry), false);
    assert.strictEqual(verifyLogin('admin', 'a long enough password', null), false);
});

test('the store keeps only a hash, with private permissions, and purge removes it', () => {
    const dir = path.join(tmp, 'store');
    const store = createStore(dir);
    assert.strictEqual(store.getWebAuth(), null);
    store.setWebAuth('admin', 'a long enough password');
    const text = fs.readFileSync(path.join(dir, 'web-auth.json'), 'utf8');
    assert.ok(!text.includes('a long enough password'));
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(path.join(dir, 'web-auth.json')).mode & 0o777, 0o600);
    assert.strictEqual(store.getWebAuth().username, 'admin');
    assert.throws(() => store.setWebAuth('admin', 'short'), /at least/);
    store.purge();
    assert.strictEqual(store.getWebAuth(), null);
    store.setWebAuth('admin', 'a long enough password');
    assert.strictEqual(store.clearWebAuth(), true);
    assert.strictEqual(store.clearWebAuth(), false);
});

test('config: web.rotateToken defaults to true and must be a boolean', () => {
    assert.strictEqual(validate({}).web.rotateToken, true);
    assert.strictEqual(validate({ web: { rotateToken: false } }).web.rotateToken, false);
    assert.throws(() => validate({ web: { rotateToken: 'no' } }), /rotateToken/);
});

async function panel(auth) {
    const TOKEN = 'e'.repeat(64);
    const p = createWebServer({ controller: { snapshot: () => ({ accounts: [] }), logs: () => [] }, token: TOKEN, auth, port: 0, log: { warn() {} } });
    const addr = await p.listen();
    const call = (method, route, body, headers = {}) => new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port: addr.port, method, path: route, headers: { Host: '127.0.0.1:' + addr.port, 'Content-Type': 'application/json', ...headers } }, (res) => {
            let text = '';
            res.on('data', (d) => { text += d; });
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, json: () => JSON.parse(text) }));
        });
        req.on('error', reject);
        req.end(body === undefined ? undefined : JSON.stringify(body));
    });
    return { p, call, TOKEN };
}

test('web: with a user name and password set, only they work; the token is refused everywhere', async () => {
    const auth = { username: 'admin', hash: hashPassword('a long enough password') };
    const { p, call, TOKEN } = await panel(auth);
    try {
        assert.strictEqual((await call('GET', '/api/auth')).json().mode, 'password');

        assert.strictEqual((await call('POST', '/api/login', { token: TOKEN })).status, 401);
        assert.strictEqual((await call('GET', '/api/state', undefined, { Authorization: 'Bearer ' + TOKEN })).status, 401);
        const wrongUser = await call('POST', '/api/login', { username: 'root', password: 'a long enough password' });
        assert.strictEqual(wrongUser.status, 401);
        assert.match(wrongUser.json().error, /user name or password/);
        assert.strictEqual((await call('POST', '/api/login', { username: 'admin', password: 'nope nope nope' })).status, 401);
        assert.strictEqual((await call('POST', '/api/login', { username: 'admin' })).status, 401);
        assert.strictEqual((await call('POST', '/api/login', { username: 'admin', password: 5 })).status, 401);

        const ok = await call('POST', '/api/login', { username: 'admin', password: 'a long enough password' });
        assert.strictEqual(ok.status, 200);
        const cookie = ok.headers['set-cookie'][0].split(';')[0];
        assert.match(ok.headers['set-cookie'][0], /HttpOnly; SameSite=Strict/);
        assert.ok(!ok.headers['set-cookie'][0].includes('a long enough password'));
        assert.strictEqual((await call('GET', '/api/state', undefined, { Cookie: cookie })).status, 200);
    } finally { await p.close(); }
});

test('web: repeated wrong passwords are rate limited; token mode still reports its mode', async () => {
    const auth = { username: 'admin', hash: hashPassword('a long enough password') };
    const { p, call } = await panel(auth);
    try {
        let last;
        for (let i = 0; i < 12; i++) last = await call('POST', '/api/login', { username: 'admin', password: 'wrong wrong ' + i });
        assert.strictEqual(last.status, 429);
        assert.strictEqual((await call('POST', '/api/login', { username: 'admin', password: 'a long enough password' })).status, 429);
    } finally { await p.close(); }

    const t = await panel(null);
    try {
        assert.strictEqual((await t.call('GET', '/api/auth')).json().mode, 'token');
        assert.strictEqual((await t.call('POST', '/api/login', { token: t.TOKEN })).status, 200);
    } finally { await t.p.close(); }
});
