/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { hashPassword, checkPassword, passwordAdvice } = require('../src/web/auth');
const { createWebServer } = require('../src/web/server');
const { createApiTokens } = require('../src/api-tokens');
const { tmpDir } = require('./helpers-modules');
const fs = require('node:fs');
const root = tmpDir('vsa-hard-');
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

test('weak passwords are refused with a reason, good ones pass', () => {
    assert.throws(() => checkPassword('password123'), /too easy to guess/);
    assert.throws(() => checkPassword('aaaaaaaaaaaa'), /too easy to guess/);
    assert.throws(() => checkPassword('1234567890123'), /too easy to guess/);
    assert.throws(() => checkPassword('my-admin-panel-1', 'admin'), /user name/);
    assert.strictEqual(checkPassword('correct horse battery staple', 'admin'), 'correct horse battery staple');
    assert.ok(passwordAdvice('Short1!pw').length >= 1);
    assert.deepStrictEqual(passwordAdvice('correct horse battery staple'), []);
});

const TOKEN = 'e'.repeat(64);
async function boot(opts) {
    const p = createWebServer(Object.assign({ controller: { snapshot: () => ({ accounts: [] }), logs: () => [] }, token: TOKEN, port: 0, log: { info() {}, warn() {} } }, opts));
    const addr = await p.listen();
    const call = (method, route, body, headers = {}) => new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port: addr.port, method, path: route, headers: Object.assign({ Host: '127.0.0.1:' + addr.port }, body ? { 'Content-Type': 'application/json' } : {}, headers) }, (res) => {
            let text = '';
            res.on('data', (d) => { text += d; });
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
        });
        req.on('error', reject);
        req.end(body ? JSON.stringify(body) : undefined);
    });
    return { p, call };
}

test('API failures: one token is limited early, a different token is still answered', async () => {
    const apiData = { status: () => ({ api: 'v1' }), accounts: () => [], farming: () => [], stats: () => ({}) };
    const { p, call } = await boot({ apiTokens: createApiTokens({ dir: root }), controller: { snapshot: () => ({ accounts: [] }), logs: () => [], apiData } });
    try {
        const bad = (c) => ({ Authorization: 'Bearer vsa_' + c.repeat(43) });
        for (let i = 0; i < 5; i++) assert.strictEqual((await call('GET', '/api/v1/status', null, bad('A'))).status, 401);
        assert.strictEqual((await call('GET', '/api/v1/status', null, bad('A'))).status, 429);
        assert.strictEqual((await call('GET', '/api/v1/status', null, bad('B'))).status, 401);
    } finally { await p.close(); }
});

test('changing the panel password ends every session', async () => {
    let auth = { username: 'admin', hash: hashPassword('a long enough password') };
    let t = 1e6;
    const { p, call } = await boot({ auth, readAuth: () => auth, now: () => (t += 4000) });
    try {
        const login = await call('POST', '/api/login', { username: 'admin', password: 'a long enough password' });
        assert.strictEqual(login.status, 200);
        const cookie = { Cookie: String(login.headers['set-cookie'][0]).split(';')[0] };
        assert.strictEqual((await call('GET', '/api/state', null, cookie)).status, 200);
        auth = { username: 'admin', hash: hashPassword('another long password here') };
        assert.strictEqual((await call('GET', '/api/state', null, cookie)).status, 401);
        assert.strictEqual((await call('POST', '/api/login', { username: 'admin', password: 'another long password here' })).status, 200);
    } finally { await p.close(); }
});
