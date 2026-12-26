/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { createWebServer, hostnameOf, isLoopbackHost } = require('../src/web/server');

const TOKEN = 'a'.repeat(64);

function makeController() {
    const calls = [];
    return {
        calls,
        snapshot: () => ({ version: '9.9.9', startedAt: 1, accounts: [{ id: 0, account: 'vs***t', status: 'online' }] }),
        pause: (id) => { calls.push(['pause', id]); return id === 0 ? true : null; },
        resume: (id) => { calls.push(['resume', id]); return id === 0 ? true : null; },
        logs: () => ['[INFO] hello']
    };
}

async function start(extra = {}) {
    const controller = makeController();
    let clock = 1000;
    const panel = createWebServer({ controller, token: TOKEN, host: '127.0.0.1', port: 0, log: { warn() {} }, now: () => clock, ...extra });
    const addr = await panel.listen();
    const request = (opts) => new Promise((resolve, reject) => {
        const body = opts.body === undefined ? null : (typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body));
        const headers = { Host: '127.0.0.1:' + addr.port, ...(opts.headers || {}) };
        if (body !== null && !('Content-Type' in headers) && opts.json !== false) headers['Content-Type'] = 'application/json';
        const req = http.request({ host: '127.0.0.1', port: addr.port, method: opts.method || 'GET', path: opts.path, headers }, (res) => {
            let text = '';
            res.on('data', (d) => { text += d; });
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text, json: () => JSON.parse(text) }));
        });
        req.on('error', reject);
        if (body !== null) req.write(body);
        req.end();
    });
    const origin = 'http://127.0.0.1:' + addr.port;
    const login = async () => {
        const res = await request({ method: 'POST', path: '/api/login', headers: { Origin: origin }, body: { token: TOKEN } });
        assert.strictEqual(res.status, 200);
        return String(res.headers['set-cookie'][0]).split(';')[0];
    };
    return { panel, controller, request, origin, login, port: addr.port, tick: (ms) => { clock += ms; } };
}

test('serves the page with a strict CSP and no caching', async () => {
    const t = await start();
    try {
        const res = await t.request({ path: '/' });
        assert.strictEqual(res.status, 200);
        assert.ok(res.text.includes('vsa-idle'));
        assert.match(res.headers['content-security-policy'], /default-src 'none'/);
        assert.match(res.headers['content-security-policy'], /script-src 'self'/);
        assert.strictEqual(res.headers['x-content-type-options'], 'nosniff');
        // the page files hold no data: revalidated with an ETag, never stored blindly
        assert.strictEqual(res.headers['cache-control'], 'no-cache');
        assert.match(res.headers.etag, /^"[0-9a-f]{20}"$/);
        assert.strictEqual((await t.request({ path: '/app.js' })).status, 200);
        assert.strictEqual((await t.request({ path: '/style.css' })).status, 200);
        assert.strictEqual((await t.request({ path: '/etc/passwd' })).status, 404);
    } finally { await t.panel.close(); }
});

test('the page loads nothing from other hosts and renders data as text only', () => {
    const dir = path.join(__dirname, '..', 'src', 'web', 'public');
    const all = fs.readdirSync(dir).map((f) => fs.readFileSync(path.join(dir, f), 'utf8').replace(/GitHub: https:\/\/github\.com\/[A-Za-z0-9-]+/g, '')).join('\n');
    assert.ok(!/https?:\/\//i.test(all.replace(/http:\/\/www\.w3\.org/g, '')), 'no absolute URLs in the page');
    assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/.test(all));
    assert.ok(!/localStorage|sessionStorage/.test(all), 'the token is never stored in the browser');
});

test('a foreign Host header is rejected (DNS rebinding)', async () => {
    const t = await start();
    try {
        const res = await t.request({ path: '/', headers: { Host: 'evil.example:8787' } });
        assert.strictEqual(res.status, 403);
        const api = await t.request({ path: '/api/state', headers: { Host: 'evil.example' } });
        assert.strictEqual(api.status, 403);
    } finally { await t.panel.close(); }
});

test('allowedHosts lets a named host through', async () => {
    const t = await start({ allowedHosts: ['panel.example.org'] });
    try {
        assert.strictEqual((await t.request({ path: '/', headers: { Host: 'panel.example.org:8787' } })).status, 200);
    } finally { await t.panel.close(); }
});

test('the API needs a session; a wrong token is refused; the right one opens a private cookie', async () => {
    const t = await start();
    try {
        assert.strictEqual((await t.request({ path: '/api/state' })).status, 401);
        assert.strictEqual((await t.request({ path: '/api/logs' })).status, 401);

        const bad = await t.request({ method: 'POST', path: '/api/login', headers: { Origin: t.origin }, body: { token: 'b'.repeat(64) } });
        assert.strictEqual(bad.status, 401);
        assert.ok(!bad.headers['set-cookie']);

        const ok = await t.request({ method: 'POST', path: '/api/login', headers: { Origin: t.origin }, body: { token: TOKEN } });
        assert.strictEqual(ok.status, 200);
        const cookie = String(ok.headers['set-cookie'][0]);
        assert.match(cookie, /HttpOnly/);
        assert.match(cookie, /SameSite=Strict/);
        assert.ok(!cookie.includes(TOKEN), 'the cookie is a separate session id, not the token');

        const state = await t.request({ path: '/api/state', headers: { Cookie: cookie.split(';')[0] } });
        assert.strictEqual(state.status, 200);
        assert.strictEqual(state.json().accounts[0].account, 'vs***t');
        const logs = await t.request({ path: '/api/logs', headers: { Cookie: cookie.split(';')[0] } });
        assert.deepStrictEqual(logs.json().lines, ['[INFO] hello']);
    } finally { await t.panel.close(); }
});

test('the bearer token works for scripts, a wrong bearer does not', async () => {
    const t = await start();
    try {
        assert.strictEqual((await t.request({ path: '/api/state', headers: { Authorization: 'Bearer ' + TOKEN } })).status, 200);
        assert.strictEqual((await t.request({ path: '/api/state', headers: { Authorization: 'Bearer ' + 'c'.repeat(64) } })).status, 401);
        assert.strictEqual((await t.request({ path: '/api/state', headers: { Authorization: 'Bearer short' } })).status, 401);
    } finally { await t.panel.close(); }
});

test('controls: need JSON, a matching Origin, and a session', async () => {
    const t = await start();
    try {
        const cookie = await t.login();
        const url = '/api/accounts/0/pause';

        // cookie but no Origin: a browser would always send one, so this is refused
        assert.strictEqual((await t.request({ method: 'POST', path: url, headers: { Cookie: cookie }, body: {} })).status, 403);
        // another site's Origin
        assert.strictEqual((await t.request({ method: 'POST', path: url, headers: { Cookie: cookie, Origin: 'http://evil.example' }, body: {} })).status, 403);
        // not JSON (a plain HTML form post)
        assert.strictEqual((await t.request({ method: 'POST', path: url, headers: { Cookie: cookie, Origin: t.origin, 'Content-Type': 'text/plain' }, body: 'x' })).status, 403);
        // no session
        assert.strictEqual((await t.request({ method: 'POST', path: url, headers: { Origin: t.origin }, body: {} })).status, 401);
        assert.deepStrictEqual(t.controller.calls, []);

        const ok = await t.request({ method: 'POST', path: url, headers: { Cookie: cookie, Origin: t.origin }, body: {} });
        assert.strictEqual(ok.status, 200);
        assert.deepStrictEqual(t.controller.calls, [['pause', 0]]);

        const resume = await t.request({ method: 'POST', path: '/api/accounts/0/resume', headers: { Cookie: cookie, Origin: t.origin }, body: {} });
        assert.strictEqual(resume.status, 200);
        assert.strictEqual((await t.request({ method: 'POST', path: '/api/accounts/7/pause', headers: { Cookie: cookie, Origin: t.origin }, body: {} })).status, 404);
        assert.strictEqual((await t.request({ method: 'POST', path: '/api/accounts/x/pause', headers: { Cookie: cookie, Origin: t.origin }, body: {} })).status, 404);
        assert.strictEqual((await t.request({ method: 'GET', path: url, headers: { Cookie: cookie } })).status, 403);
    } finally { await t.panel.close(); }
});

test('controls via bearer token need no Origin', async () => {
    const t = await start();
    try {
        const res = await t.request({ method: 'POST', path: '/api/accounts/0/pause', headers: { Authorization: 'Bearer ' + TOKEN }, body: {} });
        assert.strictEqual(res.status, 200);
    } finally { await t.panel.close(); }
});

test('login attempts are rate limited and recover after a minute', async () => {
    const t = await start();
    try {
        for (let i = 0; i < 10; i++) {
            const r = await t.request({ method: 'POST', path: '/api/login', headers: { Origin: t.origin }, body: { token: 'x' } });
            assert.strictEqual(r.status, 401);
        }
        const blocked = await t.request({ method: 'POST', path: '/api/login', headers: { Origin: t.origin }, body: { token: TOKEN } });
        assert.strictEqual(blocked.status, 429);
        t.tick(61 * 1000);
        const again = await t.request({ method: 'POST', path: '/api/login', headers: { Origin: t.origin }, body: { token: TOKEN } });
        assert.strictEqual(again.status, 200);
    } finally { await t.panel.close(); }
});

test('login refuses a cross-site origin and non-JSON bodies', async () => {
    const t = await start();
    try {
        assert.strictEqual((await t.request({ method: 'POST', path: '/api/login', headers: { Origin: 'http://evil.example' }, body: { token: TOKEN } })).status, 403);
        assert.strictEqual((await t.request({ method: 'POST', path: '/api/login', headers: { Origin: t.origin, 'Content-Type': 'text/plain' }, body: TOKEN })).status, 403);
        assert.strictEqual((await t.request({ method: 'POST', path: '/api/login', headers: { Origin: t.origin }, body: '{not json' })).status, 400);
        assert.strictEqual((await t.request({ method: 'POST', path: '/api/login', headers: { Origin: t.origin }, body: { token: 123 } })).status, 401);
    } finally { await t.panel.close(); }
});

test('oversized bodies are refused', async () => {
    const t = await start();
    try {
        const res = await t.request({ method: 'POST', path: '/api/login', headers: { Origin: t.origin }, body: { token: 'x'.repeat(10000) } }).catch((e) => ({ status: 'closed', error: e }));
        assert.ok(res.status === 413 || res.status === 'closed');
    } finally { await t.panel.close(); }
});

test('sessions expire and logout ends them', async () => {
    const t = await start();
    try {
        const cookie = await t.login();
        assert.strictEqual((await t.request({ path: '/api/state', headers: { Cookie: cookie } })).status, 200);
        const out = await t.request({ method: 'POST', path: '/api/logout', headers: { Cookie: cookie, Origin: t.origin }, body: {} });
        assert.strictEqual(out.status, 200);
        assert.strictEqual((await t.request({ path: '/api/state', headers: { Cookie: cookie } })).status, 401);

        const cookie2 = await t.login();
        t.tick(8 * 24 * 3600 * 1000);
        assert.strictEqual((await t.request({ path: '/api/state', headers: { Cookie: cookie2 } })).status, 401);
    } finally { await t.panel.close(); }
});

test('the panel refuses to start with a short token', () => {
    assert.throws(() => createWebServer({ controller: makeController(), token: 'short' }), /access token/);
});

test('hostnameOf and isLoopbackHost', () => {
    assert.strictEqual(hostnameOf('Example.COM:8787'), 'example.com');
    assert.strictEqual(hostnameOf('[::1]:8787'), '[::1]');
    assert.strictEqual(hostnameOf(''), '');
    assert.ok(isLoopbackHost('127.0.0.1') && isLoopbackHost('localhost') && isLoopbackHost('::1'));
    assert.ok(!isLoopbackHost('0.0.0.0') && !isLoopbackHost('192.168.1.5'));
});

test('page files: 304 when unchanged, gzip when asked, API answers are never cached', async () => {
    const t = await start();
    try {
        const first = await t.request({ path: '/app.js' });
        const again = await t.request({ path: '/app.js', headers: { 'If-None-Match': first.headers.etag } });
        assert.strictEqual(again.status, 304);
        assert.strictEqual(again.text, '');
        assert.strictEqual((await t.request({ path: '/app.js', headers: { 'If-None-Match': '"other"' } })).status, 200);

        const raw = await new Promise((resolve, reject) => {
            http.get({ host: '127.0.0.1', port: t.port, path: '/app.js', headers: { Host: '127.0.0.1:' + t.port, 'Accept-Encoding': 'gzip, br' } }, (res) => {
                const chunks = [];
                res.on('data', (d) => chunks.push(d));
                res.on('end', () => resolve({ headers: res.headers, body: Buffer.concat(chunks) }));
            }).on('error', reject);
        });
        assert.strictEqual(raw.headers['content-encoding'], 'gzip');
        assert.strictEqual(raw.headers.vary, 'Accept-Encoding');
        assert.strictEqual(require('node:zlib').gunzipSync(raw.body).toString('utf8'), first.text);
        assert.ok(raw.body.length < first.text.length / 2);

        const cookie = await t.login();
        const api = await t.request({ path: '/api/state', headers: { Cookie: cookie } });
        assert.strictEqual(api.status, 200);
        assert.strictEqual(api.headers['cache-control'], 'no-store');
    } finally { await t.panel.close(); }
});

test('the session cookie is Secure only when web.secureCookie is on', async () => {
    const plain = await start();
    try {
        const res = await plain.request({ method: 'POST', path: '/api/login', headers: { Origin: plain.origin }, body: { token: TOKEN } });
        const cookie = String(res.headers['set-cookie'][0]);
        assert.match(cookie, /HttpOnly; SameSite=Strict/);
        assert.ok(!/Secure/.test(cookie));
    } finally { await plain.panel.close(); }

    const secure = await start({ secureCookie: true });
    try {
        const res = await secure.request({ method: 'POST', path: '/api/login', headers: { Origin: secure.origin }, body: { token: TOKEN } });
        assert.match(String(res.headers['set-cookie'][0]), /; Secure$/);
        const cookie = String(res.headers['set-cookie'][0]).split(';')[0];
        const out = await secure.request({ method: 'POST', path: '/api/logout', headers: { Origin: secure.origin, Cookie: cookie }, body: {} });
        assert.match(String(out.headers['set-cookie'][0]), /Max-Age=0; Secure$/);
    } finally { await secure.panel.close(); }
});

test('QR sign-in routes: sign-in required, 404 without support, same-origin JSON for the POSTs, state passed through', async () => {
    const t = await start();
    try {
        assert.strictEqual((await t.request({ path: '/api/qr' })).status, 401);
        const cookie = await t.login();
        const auth = { Cookie: cookie };

        assert.strictEqual((await t.request({ path: '/api/qr', headers: auth })).status, 404); // the test controller has no QR support

        const calls = [];
        t.controller.qrState = () => ({ state: 'waiting', rows: ['101'], secondsLeft: 100 });
        t.controller.qrStart = () => { calls.push('start'); return { state: 'starting' }; };
        t.controller.qrCancel = () => { calls.push('cancel'); return { state: 'cancelled' }; };

        const state = await t.request({ path: '/api/qr', headers: auth });
        assert.strictEqual(state.status, 200);
        assert.strictEqual(state.headers['cache-control'], 'no-store');
        assert.deepStrictEqual(state.json(), { state: 'waiting', rows: ['101'], secondsLeft: 100 });

        const started = await t.request({ method: 'POST', path: '/api/qr/start', headers: { ...auth, Origin: t.origin }, body: {} });
        assert.strictEqual(started.status, 200);
        assert.deepStrictEqual(started.json(), { state: 'starting' });
        const cancelled = await t.request({ method: 'POST', path: '/api/qr/cancel', headers: { ...auth, Origin: t.origin }, body: {} });
        assert.deepStrictEqual(cancelled.json(), { state: 'cancelled' });
        assert.deepStrictEqual(calls, ['start', 'cancel']);

        // another site cannot start a sign-in, and a plain form post is refused
        assert.strictEqual((await t.request({ method: 'POST', path: '/api/qr/start', headers: { ...auth, Origin: 'http://evil.example' }, body: {} })).status, 403);
        assert.strictEqual((await t.request({ method: 'POST', path: '/api/qr/start', headers: { ...auth, Origin: t.origin, 'Content-Type': 'text/plain' }, body: 'x', json: false })).status, 403);
        assert.strictEqual((await t.request({ method: 'GET', path: '/api/qr/start', headers: auth })).status, 403);
        assert.deepStrictEqual(calls, ['start', 'cancel']);
    } finally { await t.panel.close(); }
});

test('remove account: sign-in and same-origin JSON required, id and label passed on, errors shown, 404 without support', async () => {
    const t = await start();
    try {
        const auth = { Cookie: await t.login(), Origin: t.origin };
        const post = (body, headers = auth) => t.request({ method: 'POST', path: '/api/accounts/remove', headers, body });

        assert.strictEqual((await post({ id: 0, label: 'vs***t' })).status, 404, 'the test controller cannot remove accounts');

        const calls = [];
        t.controller.removeAccount = (id, label) => {
            calls.push([id, label]);
            if (label === 'stale') throw new Error('Invalid config: no such account (the page may be out of date, reload it).');
            return true;
        };
        assert.strictEqual((await post({ id: 0, label: 'vs***t' }, { Origin: t.origin })).status, 401);
        assert.strictEqual((await post({ id: 0, label: 'vs***t' }, { Cookie: auth.Cookie })).status, 403, 'no Origin header');
        assert.strictEqual((await post({ id: '0', label: 'vs***t' })).status, 400);
        assert.strictEqual((await post({ id: 0 })).status, 400);
        assert.deepStrictEqual(calls, []);

        const ok = await post({ id: 0, label: 'vs***t' });
        assert.strictEqual(ok.status, 200);
        assert.deepStrictEqual(calls, [[0, 'vs***t']]);

        const stale = await post({ id: 3, label: 'stale' });
        assert.strictEqual(stale.status, 400);
        assert.match(stale.json().error, /out of date/);
        assert.strictEqual((await t.request({ path: '/api/accounts/remove', headers: auth })).status, 403, 'GET is refused');
    } finally {
        await t.panel.close();
    }
});

test('the backup button: needs the panel login and a JSON POST, passes the notifier error on, never breaks the panel', async () => {
    let result = { ok: true };
    const calls = [];
    const t = await start();
    t.controller.sendBackupNow = async () => { calls.push('send'); if (result.error) throw new Error(result.error); return result; };
    try {
        const cookie = await t.login();
        const auth = { Origin: t.origin, Cookie: cookie };
        assert.strictEqual((await t.request({ method: 'POST', path: '/api/backup/send', headers: { Origin: t.origin }, body: {} })).status, 401, 'not signed in');
        assert.strictEqual((await t.request({ path: '/api/backup/send', headers: auth })).status, 403, 'GET is refused');
        assert.strictEqual((await t.request({ method: 'POST', path: '/api/backup/send', headers: { Cookie: cookie, Origin: 'http://evil.example' }, body: {} })).status, 403, 'other origin');
        assert.deepStrictEqual(calls, []);
        const ok = await t.request({ method: 'POST', path: '/api/backup/send', headers: auth, body: {} });
        assert.strictEqual(ok.status, 200);
        assert.deepStrictEqual(ok.json(), { ok: true });
        result = { error: 'Telegram answered HTTP 413' };
        const bad = await t.request({ method: 'POST', path: '/api/backup/send', headers: auth, body: {} });
        assert.strictEqual(bad.status, 400);
        assert.match(bad.json().error, /413/);
    } finally {
        await t.panel.close();
    }
});

test('sessions: 8 hours without use ends a session, use keeps it, "sign out everywhere" ends all, a new sign-in replaces the old id', async () => {
    const t = await start();
    try {
        const a = await t.login();
        t.tick(7 * 3600 * 1000);
        assert.strictEqual((await t.request({ path: '/api/state', headers: { Cookie: a } })).status, 200, 'used after 7 h: still valid');
        t.tick(7 * 3600 * 1000);
        assert.strictEqual((await t.request({ path: '/api/state', headers: { Cookie: a } })).status, 200, 'the use 7 h ago renewed it');
        t.tick(9 * 3600 * 1000);
        assert.strictEqual((await t.request({ path: '/api/state', headers: { Cookie: a } })).status, 401, 'idle for 9 h: ended');

        const b = await t.login();
        const c = await t.login();
        const out = await t.request({ method: 'POST', path: '/api/logout', headers: { Cookie: b, Origin: t.origin }, body: { all: true } });
        assert.strictEqual(out.status, 200);
        assert.strictEqual((await t.request({ path: '/api/state', headers: { Cookie: b } })).status, 401);
        assert.strictEqual((await t.request({ path: '/api/state', headers: { Cookie: c } })).status, 401, 'the other browser is signed out too');

        const d = await t.login();
        const plain = await t.request({ method: 'POST', path: '/api/logout', headers: { Cookie: d, Origin: t.origin }, body: {} });
        assert.strictEqual(plain.status, 200);
        const e = await t.login();
        const f = await t.login();
        await t.request({ method: 'POST', path: '/api/logout', headers: { Cookie: e, Origin: t.origin }, body: {} });
        assert.strictEqual((await t.request({ path: '/api/state', headers: { Cookie: f } })).status, 200, 'a plain sign-out leaves other sessions alone');
    } finally { await t.panel.close(); }
});
