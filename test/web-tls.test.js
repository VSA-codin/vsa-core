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
const https = require('node:https');
const { execFileSync } = require('node:child_process');
const { createWebServer, checkExposure, SESSION_COOKIE, SECURE_SESSION_COOKIE } = require('../src/web/server');
const { validate, applyEnv } = require('../src/config');

const TOKEN = 'b'.repeat(64);
const controller = { snapshot: () => ({ version: '1', startedAt: 1, accounts: [] }), logs: () => [] };

let pem = null;
try {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-tls-'));
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(dir, 'k.pem'), '-out', path.join(dir, 'c.pem'), '-days', '2', '-subj', '/CN=localhost'], { stdio: 'ignore' });
    pem = { cert: fs.readFileSync(path.join(dir, 'c.pem')), key: fs.readFileSync(path.join(dir, 'k.pem')) };
    fs.rmSync(dir, { recursive: true, force: true });
} catch (err) { /* openssl missing: the HTTPS tests are skipped */ }

function call(lib, port, opts) {
    return new Promise((resolve, reject) => {
        const body = opts.body === undefined ? null : JSON.stringify(opts.body);
        const headers = { Host: 'localhost:' + port, ...(opts.headers || {}) };
        if (body !== null) headers['Content-Type'] = 'application/json';
        const req = lib.request({ host: '127.0.0.1', port, method: opts.method || 'GET', path: opts.path, headers, rejectUnauthorized: false }, (res) => {
            let text = '';
            res.on('data', (d) => { text += d; });
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
        });
        req.on('error', reject);
        if (body !== null) req.write(body);
        req.end();
    });
}

test('a reachable address without TLS is refused unless allowed on purpose', () => {
    assert.throws(() => checkExposure({ host: '0.0.0.0' }), /plain HTTP/);
    assert.throws(() => checkExposure({ host: '203.0.113.5' }), /plain HTTP/);
    for (const ok of [{ host: '127.0.0.1' }, { host: 'localhost' }, { host: '::1' }, { host: '0.0.0.0', behindTlsProxy: true }, { host: '0.0.0.0', tls: {} }, { host: '0.0.0.0', insecureHttp: true }]) {
        assert.doesNotThrow(() => checkExposure(ok), JSON.stringify(ok));
    }
    assert.throws(() => createWebServer({ controller, token: TOKEN, host: '0.0.0.0', port: 0 }), /plain HTTP/);
});

test('config: the same rule at load time, tls shape, and the container switch', () => {
    assert.throws(() => validate({ web: { enabled: true, host: '0.0.0.0' } }), /plain HTTP/);
    assert.doesNotThrow(() => validate({ web: { enabled: false, host: '0.0.0.0' } }), 'a panel that is off is not exposed');
    assert.strictEqual(validate({ web: { enabled: true, host: '0.0.0.0', behindTlsProxy: true } }).web.behindTlsProxy, true);
    assert.throws(() => validate({ web: { enabled: true, tls: { cert: 'relative.pem', key: '/k.pem' } } }), /web.tls/);
    assert.throws(() => validate({ web: { enabled: true, tls: { cert: '/c.pem', key: '/k.pem' }, behindTlsProxy: true } }), /not both/);
    const c = validate({ web: { enabled: true } });
    assert.throws(() => applyEnv(c, { VSA_IDLE_WEB_HOST: '0.0.0.0' }), /plain HTTP/);
    assert.strictEqual(applyEnv(c, { VSA_IDLE_WEB_HOST: '0.0.0.0', VSA_IDLE_WEB_INSECURE_HTTP: '1' }).web.insecureHttp, true);
});

test('own TLS: HTTPS answers with HSTS and a __Host- cookie (Secure, HttpOnly, SameSite=Strict, Path=/, no Domain)', { skip: !pem }, async () => {
    const panel = createWebServer({ controller, token: TOKEN, host: '127.0.0.1', port: 0, tls: pem, log: { warn() {} } });
    const { port } = await panel.listen();
    try {
        const page = await call(https, port, { path: '/' });
        assert.match(page.headers['strict-transport-security'], /max-age=\d+/);
        const login = await call(https, port, { method: 'POST', path: '/api/login', headers: { Origin: 'https://localhost:' + port }, body: { token: TOKEN } });
        assert.strictEqual(login.status, 200);
        const cookie = String(login.headers['set-cookie'][0]);
        assert.ok(cookie.startsWith(SECURE_SESSION_COOKIE + '='), cookie);
        for (const flag of ['Secure', 'HttpOnly', 'SameSite=Strict', 'Path=/']) assert.ok(cookie.includes(flag), flag);
        assert.ok(!/Domain=/i.test(cookie));
        const state = await call(https, port, { path: '/api/state', headers: { Cookie: cookie.split(';')[0] } });
        assert.strictEqual(state.status, 200);
        const out = await call(https, port, { method: 'POST', path: '/api/logout', headers: { Origin: 'https://localhost:' + port, Cookie: cookie.split(';')[0] }, body: {} });
        assert.match(out.headers['set-cookie'][0], /^__Host-vsa_idle_session=; .*Max-Age=0.*Secure/);
        // plain HTTP to the TLS port gets nothing usable
        await assert.rejects(call(http, port, { path: '/' }));
    } finally { await panel.close(); }
});

test('behind a TLS proxy: only requests marked https from this computer are served; the cookie is secure', async () => {
    const panel = createWebServer({ controller, token: TOKEN, host: '127.0.0.1', port: 0, behindTlsProxy: true, log: { warn() {} } });
    const { port } = await panel.listen();
    try {
        const plain = await call(http, port, { path: '/' });
        assert.strictEqual(plain.status, 403);
        assert.strictEqual(plain.text, 'Use HTTPS.');
        const viaProxy = { 'X-Forwarded-Proto': 'https' };
        const page = await call(http, port, { path: '/', headers: viaProxy });
        assert.strictEqual(page.status, 200);
        assert.ok(page.headers['strict-transport-security']);
        const login = await call(http, port, { method: 'POST', path: '/api/login', headers: { ...viaProxy, Origin: 'http://localhost:' + port }, body: { token: TOKEN } });
        const cookie = String(login.headers['set-cookie'][0]);
        assert.ok(cookie.startsWith(SECURE_SESSION_COOKIE + '=') && cookie.includes('Secure'));
        assert.strictEqual((await call(http, port, { path: '/api/state', headers: { ...viaProxy, Cookie: cookie.split(';')[0] } })).status, 200);
    } finally { await panel.close(); }
});

test('loopback over plain HTTP keeps the ordinary cookie (a browser would drop __Host- there) unless secureCookie is set', async () => {
    const panel = createWebServer({ controller, token: TOKEN, host: '127.0.0.1', port: 0, log: { warn() {} } });
    const { port } = await panel.listen();
    try {
        const login = await call(http, port, { method: 'POST', path: '/api/login', headers: { Origin: 'http://localhost:' + port }, body: { token: TOKEN } });
        const cookie = String(login.headers['set-cookie'][0]);
        assert.ok(cookie.startsWith(SESSION_COOKIE + '='));
        assert.ok(!cookie.includes('Secure'));
        assert.ok(!login.headers['strict-transport-security']);
    } finally { await panel.close(); }
});
