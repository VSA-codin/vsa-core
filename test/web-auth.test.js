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
    assert.match(a, /^scrypt\$131072\$8\$1\$/);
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
        assert.match(wrongUser.json().error, /username or password/);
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

const crypto = require('node:crypto');
const { verifyLoginAsync, parseHash } = require('../src/web/auth');
const legacyHash = (password) => {
    const salt = crypto.randomBytes(16);
    return ['scrypt', 16384, 8, 1, salt.toString('base64'), crypto.scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 }).toString('base64')].join('$');
};

test('auth: only the two known costs are read; other costs, lengths and shapes are refused without hashing', () => {
    assert.ok(parseHash(hashPassword('a long enough password')));
    assert.ok(parseHash(legacyHash('a long enough password')));
    const good = hashPassword('a long enough password').split('$');
    for (const bad of [['scrypt', 1048576, 8, 1], ['scrypt', 2, 8, 1], ['scrypt', 131072, 9, 1], ['scrypt', 131072, 8, 2]]) {
        assert.strictEqual(parseHash([...bad, good[4], good[5]].join('$')), null, bad.join('/'));
    }
    assert.strictEqual(parseHash(['scrypt', 131072, 8, 1, 'AAAA', good[5]].join('$')), null, 'short salt');
    assert.strictEqual(parseHash(null), null);
    assert.strictEqual(parseHash('garbage'), null);
});

test('auth: an old hash still works, and a correct sign-in renews it; a wrong password renews nothing', async () => {
    const entry = { username: 'admin', hash: legacyHash('a long enough password') };
    assert.strictEqual((await verifyLoginAsync('admin', 'wrong wrong wrong', entry)).upgrade, null);
    const ok = await verifyLoginAsync('admin', 'a long enough password', entry);
    assert.strictEqual(ok.ok, true);
    assert.match(ok.upgrade, /^scrypt\$131072\$8\$1\$/);
    assert.strictEqual(verifyPassword('a long enough password', ok.upgrade), true);
    const current = { username: 'admin', hash: hashPassword('a long enough password') };
    assert.strictEqual((await verifyLoginAsync('admin', 'a long enough password', current)).upgrade, null, 'nothing to renew');
    assert.strictEqual((await verifyLoginAsync('nobody', 'a long enough password', entry)).ok, false);
    assert.strictEqual((await verifyLoginAsync('admin', 'x', null)).ok, false);
});

test('auth: too many checks at once get "busy" instead of piling up memory', async () => {
    const entry = { username: 'admin', hash: hashPassword('a long enough password') };
    const results = await Promise.allSettled(Array.from({ length: 12 }, () => verifyLoginAsync('admin', 'wrong wrong wrong', entry)));
    assert.ok(results.some((r) => r.status === 'rejected' && r.reason.busy), 'some were refused as busy');
    assert.ok(results.some((r) => r.status === 'fulfilled'), 'some were checked');
});

test('web: the web panel renews an old stored hash at a correct sign-in and tells the store', async () => {
    const auth = { username: 'admin', hash: legacyHash('a long enough password') };
    const renewed = [];
    const TOKEN = 'd'.repeat(64);
    const p = createWebServer({ controller: { snapshot: () => ({ accounts: [] }), logs: () => [] }, token: TOKEN, auth, port: 0, log: { warn() {}, info() {} }, onAuthUpgrade: (h) => renewed.push(h) });
    const addr = await p.listen();
    const call = (body) => new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port: addr.port, method: 'POST', path: '/api/login', headers: { Host: '127.0.0.1:' + addr.port, 'Content-Type': 'application/json' } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
        req.on('error', reject); req.end(JSON.stringify(body));
    });
    try {
        assert.strictEqual(await call({ username: 'admin', password: 'wrong wrong wrong' }), 401);
        assert.strictEqual(renewed.length, 0);
        assert.strictEqual(await call({ username: 'admin', password: 'a long enough password' }), 200);
        assert.strictEqual(renewed.length, 1);
        assert.match(renewed[0], /^scrypt\$131072\$/);
        assert.strictEqual(await call({ username: 'admin', password: 'a long enough password' }), 200);
        assert.strictEqual(renewed.length, 1, 'renewed once');
    } finally { await p.close(); }
});

test('web: failed sign-ins are counted per source; X-Forwarded-For counts only behind a local TLS proxy', async () => {
    const auth = { username: 'admin', hash: hashPassword('a long enough password') };
    const TOKEN = 'c'.repeat(64);
    const make = (extra) => createWebServer({ controller: { snapshot: () => ({ accounts: [] }), logs: () => [] }, token: TOKEN, auth, port: 0, log: { warn() {}, info() {} }, ...extra });
    const run = async (p, forwarded) => {
        const addr = await p.listen();
        const call = (pw, xff) => new Promise((resolve, reject) => {
            const headers = { Host: '127.0.0.1:' + addr.port, 'Content-Type': 'application/json', 'X-Forwarded-Proto': 'https' };
            if (xff) headers['X-Forwarded-For'] = xff;
            const req = http.request({ host: '127.0.0.1', port: addr.port, method: 'POST', path: '/api/login', headers }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
            req.on('error', reject); req.end(JSON.stringify({ username: 'admin', password: pw }));
        });
        for (let i = 0; i < 10; i++) await call('wrong wrong ' + i, forwarded ? '203.0.113.7' : undefined);
        return { blocked: await call('a long enough password', forwarded ? '203.0.113.7' : undefined), other: await call('a long enough password', forwarded ? '203.0.113.8' : undefined) };
    };
    const behind = make({ behindTlsProxy: true });
    try {
        const r = await run(behind, true);
        assert.strictEqual(r.blocked, 429, 'the source that failed is blocked');
        assert.strictEqual(r.other, 200, 'another source is not');
    } finally { await behind.close(); }
    const direct = make({});
    try {
        // without a proxy the header is ignored: both "sources" are the same socket address
        const r = await run(direct, true);
        assert.strictEqual(r.blocked, 429);
        assert.strictEqual(r.other, 429);
    } finally { await direct.close(); }
});

test('web: a sign-in block ends by itself after a minute, and a flood from many addresses cannot lock the owner out for longer than that', async () => {
    const auth = { username: 'admin', hash: hashPassword('a long enough password') };
    let clock = 1000000;
    const p = createWebServer({ controller: { snapshot: () => ({ accounts: [] }), logs: () => [] }, token: 'd'.repeat(64), auth, port: 0, log: { warn() {}, info() {} }, behindTlsProxy: true, now: () => clock });
    try {
        const addr = await p.listen();
        const call = (pw, xff) => new Promise((resolve, reject) => {
            const headers = { Host: '127.0.0.1:' + addr.port, 'Content-Type': 'application/json', 'X-Forwarded-Proto': 'https', 'X-Forwarded-For': xff };
            const req = http.request({ host: '127.0.0.1', port: addr.port, method: 'POST', path: '/api/login', headers }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
            req.on('error', reject); req.end(JSON.stringify({ username: 'admin', password: pw }));
        });
        // 100 failures from 100 different addresses fill the global limit: even the owner is refused ...
        for (let i = 0; i < 100; i++) await call('wrong wrong ' + i, '198.51.100.' + (i + 1));
        assert.strictEqual(await call('a long enough password', '203.0.113.50'), 429, 'global limit reached');
        // ... but only until the window (one minute) has passed. Nothing is stored, nothing is permanent.
        clock += 61 * 1000;
        assert.strictEqual(await call('a long enough password', '203.0.113.50'), 200, 'the block ended by itself');
    } finally { await p.close(); }
});
