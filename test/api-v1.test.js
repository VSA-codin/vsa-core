/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { createApiTokens, ApiTokenError, MAX_TOKENS, TOKEN_RE } = require('../src/api-tokens');
const { ROUTES, openapi } = require('../src/api-v1');
const { createWebServer } = require('../src/web/server');
const { tmpDir } = require('./helpers-modules');

const root = tmpDir('vsa-api-');
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

test('tokens: made once, stored only as a hash, private file, expire, revoke', () => {
    let t = 1000000;
    const dir = path.join(root, 'tok');
    const api = createApiTokens({ dir, now: () => t });
    const made = api.create({ label: 'Grafana', days: 2 });
    assert.match(made.token, TOKEN_RE);
    const raw = fs.readFileSync(api.file, 'utf8');
    assert.ok(!raw.includes(made.token), 'the token itself is never stored');
    assert.ok(!raw.includes(made.token.slice(4, 20)));
    assert.strictEqual(fs.statSync(api.file).mode & 0o077, 0);
    assert.ok(!('token' in api.list()[0]) && !('hash' in api.list()[0]));
    assert.strictEqual(api.verify(made.token).id, made.id);
    assert.ok(api.list()[0].lastUsedAt !== null);
    assert.strictEqual(api.verify(made.token.slice(0, -1) + (made.token.endsWith('A') ? 'B' : 'A')), null);
    assert.strictEqual(api.verify('vsa_' + 'A'.repeat(43)), null);
    assert.strictEqual(api.verify(''), null);
    assert.strictEqual(api.verify(undefined), null);
    t += 3 * 86400000;
    assert.strictEqual(api.verify(made.token), null, 'expired');
    assert.strictEqual(api.list()[0].expired, true);
    t = 1000000;
    assert.strictEqual(api.revoke(made.id), true);
    assert.strictEqual(api.verify(made.token), null, 'revoked');
    assert.strictEqual(api.revoke(made.id), false);
});

test('tokens: label, days, scope and count are checked; a damaged file means no token works', () => {
    const dir = path.join(root, 'tok2');
    const api = createApiTokens({ dir });
    for (const bad of [{ label: '' }, { label: 'x'.repeat(41) }, { label: 'a\nb' }, { label: 'ok', days: 0 }, { label: 'ok', days: 366 }, { label: 'ok', days: 1.5 }, { label: 'ok', scopes: ['write'] }, { label: 'ok', scopes: [] }]) {
        assert.throws(() => api.create(bad), ApiTokenError, JSON.stringify(bad));
    }
    const first = api.create({ label: 'one' });
    for (let i = 1; i < MAX_TOKENS; i++) api.create({ label: 'n' + i });
    assert.throws(() => api.create({ label: 'eleven' }), /At most/);
    fs.writeFileSync(api.file, '{ not json');
    assert.strictEqual(api.verify(first.token), null);
    assert.deepStrictEqual(api.list(), []);
});

test('openapi: built from the same route list, GET only, bearer security, nothing secret in the examples', () => {
    const doc = openapi('9.9.9');
    assert.strictEqual(doc.openapi, '3.0.3');
    assert.deepStrictEqual(Object.keys(doc.paths).sort(), ROUTES.map((r) => r.path).sort());
    for (const p of Object.values(doc.paths)) assert.deepStrictEqual(Object.keys(p), ['get']);
    assert.ok(doc.components.securitySchemes.bearerAuth);
    assert.ok(!/refresh|password|cookie|secret|steamid64|7656119/i.test(JSON.stringify(doc).replace(/not the Steam ID/g, '')), 'no secret names in the description');
});

const TOKEN = 'e'.repeat(64);
async function panel({ withApi = true } = {}) {
    let t = Date.now();
    const dir = path.join(root, 'srv-' + Math.random().toString(36).slice(2, 8));
    const apiTokens = createApiTokens({ dir, now: () => t });
    const apiData = {
        status: () => ({ api: 'v1', version: '1.2.3', startedAt: new Date(0).toISOString(), uptimeSeconds: 5, accounts: 1 }),
        accounts: () => [{ accountId: 'a1b2', label: 'jo***', status: 'online', observedAt: new Date(0).toISOString() }],
        farming: () => [],
        stats: (days) => ({ days: [], accounts: [], asked: days })
    };
    const controller = { snapshot: () => ({ accounts: [] }), logs: () => [], apiData: withApi ? apiData : undefined };
    const p = createWebServer({ controller, token: TOKEN, port: 0, log: { info() {}, warn() {} }, apiTokens: withApi ? apiTokens : null, now: () => t });
    const addr = await p.listen();
    const call = (method, route, { body, headers = {} } = {}) => new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port: addr.port, method, path: route, headers: { Host: '127.0.0.1:' + addr.port, ...headers } }, (res) => {
            let text = '';
            res.on('data', (d) => { text += d; });
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text, json: () => JSON.parse(text) }));
        });
        req.on('error', reject);
        req.end(body === undefined ? undefined : JSON.stringify(body));
    });
    return { p, call, apiTokens, advance: (ms) => { t += ms; } };
}
const bearer = (tok) => ({ Authorization: 'Bearer ' + tok });

test('/api/v1: no token, wrong token, the panel token and a panel session are all refused', async () => {
    const { p, call, apiTokens } = await panel();
    try {
        assert.strictEqual((await call('GET', '/api/v1/status')).status, 401);
        assert.strictEqual((await call('GET', '/api/v1/status', { headers: bearer('vsa_' + 'A'.repeat(43)) })).status, 401);
        assert.strictEqual((await call('GET', '/api/v1/status', { headers: bearer(TOKEN) })).status, 401, 'the panel token does not open the API');
        const login = await call('POST', '/api/login', { body: { token: TOKEN }, headers: { 'Content-Type': 'application/json' } });
        assert.strictEqual(login.status, 200);
        const cookie = login.headers['set-cookie'][0].split(';')[0];
        assert.strictEqual((await call('GET', '/api/v1/status', { headers: { Cookie: cookie } })).status, 401, 'a panel session does not open the API');
        // and an API token does not open the panel
        const made = apiTokens.create({ label: 'x' });
        assert.strictEqual((await call('GET', '/api/state', { headers: bearer(made.token) })).status, 401);
        const ok = await call('GET', '/api/v1/status', { headers: bearer(made.token) });
        assert.strictEqual(ok.status, 200);
        assert.strictEqual(ok.json().version, '1.2.3');
        assert.ok(!('access-control-allow-origin' in ok.headers), 'no CORS: a web page cannot read it');
    } finally { await p.close(); }
});

test('/api/v1: expired and revoked tokens stop working; only GET; routes and days are checked', async () => {
    const { p, call, apiTokens, advance } = await panel();
    try {
        const made = apiTokens.create({ label: 'x', days: 1 });
        const h = bearer(made.token);
        assert.strictEqual((await call('POST', '/api/v1/status', { headers: h })).status, 405);
        assert.strictEqual((await call('DELETE', '/api/v1/accounts', { headers: h })).status, 405);
        assert.strictEqual((await call('GET', '/api/v1/nothing', { headers: h })).status, 404);
        assert.strictEqual((await call('GET', '/api/v1/stats/summary?days=0', { headers: h })).status, 400);
        assert.strictEqual((await call('GET', '/api/v1/stats/summary?days=91', { headers: h })).status, 400);
        assert.strictEqual((await call('GET', '/api/v1/stats/summary?days=x', { headers: h })).status, 400);
        const days = await call('GET', '/api/v1/stats/summary?days=7', { headers: h });
        assert.strictEqual(days.json().asked, 7);
        assert.strictEqual((await call('GET', '/api/v1/openapi.json', { headers: h })).json().openapi, '3.0.3');
        const accounts = (await call('GET', '/api/v1/accounts', { headers: h })).text;
        assert.ok(!/steamid|password|cookie|token/i.test(accounts));
        apiTokens.revoke(made.id);
        assert.strictEqual((await call('GET', '/api/v1/status', { headers: h })).status, 401);
        const again = apiTokens.create({ label: 'y', days: 1 });
        advance(2 * 86400000);
        assert.strictEqual((await call('GET', '/api/v1/status', { headers: bearer(again.token) })).status, 401);
    } finally { await p.close(); }
});

test('/api/v1: 60 requests a minute for each token; failed requests are limited too', async () => {
    const { p, call, apiTokens } = await panel();
    try {
        const h = bearer(apiTokens.create({ label: 'x' }).token);
        let last;
        for (let i = 0; i < 61; i++) last = await call('GET', '/api/v1/status', { headers: h });
        assert.strictEqual(last.status, 429);
        assert.strictEqual(last.headers['retry-after'], '60');
    } finally { await p.close(); }
    const second = await panel();
    try {
        let last;
        for (let i = 0; i < 21; i++) last = await second.call('GET', '/api/v1/status');
        assert.strictEqual(last.status, 429);
    } finally { await second.p.close(); }
});

test('/api/v1: not there when the program gave the server no API data', async () => {
    const { p, call } = await panel({ withApi: false });
    try {
        assert.strictEqual((await call('GET', '/api/v1/status')).status, 404);
        assert.strictEqual((await call('GET', '/api/tokens', { headers: bearer(TOKEN) })).status, 404);
    } finally { await p.close(); }
});

test('/api/tokens: needs the panel sign-in; creates (value shown once), lists without values, revokes', async () => {
    const { p, call } = await panel();
    try {
        assert.strictEqual((await call('GET', '/api/tokens')).status, 401);
        const json = { 'Content-Type': 'application/json' };
        const auth = { ...bearer(TOKEN), ...json };
        assert.strictEqual((await call('GET', '/api/tokens', { headers: bearer(TOKEN) })).status, 200);
        assert.strictEqual((await call('POST', '/api/tokens', { body: { label: '' }, headers: auth })).status, 400);
        assert.strictEqual((await call('POST', '/api/tokens', { body: { label: 'x' }, headers: { ...bearer(TOKEN), 'Content-Type': 'text/plain' } })).status, 403);
        const made = await call('POST', '/api/tokens', { body: { label: 'Home Assistant', days: 30 }, headers: auth });
        assert.strictEqual(made.status, 200);
        const tok = made.json().created.token;
        assert.match(tok, TOKEN_RE);
        const listed = await call('GET', '/api/tokens', { headers: bearer(TOKEN) });
        assert.ok(!listed.text.includes(tok) && !listed.text.includes('hash'));
        assert.strictEqual((await call('GET', '/api/v1/status', { headers: bearer(tok) })).status, 200);
        const id = made.json().created.id;
        const gone = await call('POST', '/api/tokens', { body: { revoke: id }, headers: auth });
        assert.strictEqual(gone.json().ok, true);
        assert.strictEqual((await call('GET', '/api/v1/status', { headers: bearer(tok) })).status, 401);
        assert.strictEqual((await call('POST', '/api/tokens', { body: { revoke: 5 }, headers: auth })).status, 400);
    } finally { await p.close(); }
});

test('/api/module-center: needs sign-in, switches only listed modules, never takes code', async () => {
    const calls = [];
    const controller = {
        snapshot: () => ({ accounts: [] }), logs: () => [],
        moduleCenter: () => ({ modules: [], limit: 8, enabledCount: 0 }),
        moduleSet: (id, on) => { calls.push([id, on]); if (id === 'bad') throw new Error('The safety check found a problem.'); return { modules: [], limit: 8, enabledCount: 0 }; }
    };
    const p = createWebServer({ controller, token: TOKEN, port: 0, log: { info() {}, warn() {} } });
    const addr = await p.listen();
    const call = (method, route, body, headers = {}) => new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port: addr.port, method, path: route, headers: { Host: '127.0.0.1:' + addr.port, ...headers } }, (res) => { let t = ''; res.on('data', (d) => { t += d; }); res.on('end', () => resolve({ status: res.statusCode, text: t })); });
        req.on('error', reject);
        req.end(body === undefined ? undefined : JSON.stringify(body));
    });
    const auth = { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' };
    try {
        assert.strictEqual((await call('GET', '/api/module-center')).status, 401);
        assert.strictEqual((await call('GET', '/api/module-center', undefined, auth)).status, 200);
        assert.strictEqual((await call('POST', '/api/module-center', { id: 'steam-news-watch', action: 'enable' }, auth)).status, 200);
        assert.strictEqual((await call('POST', '/api/module-center', { id: 'bad', action: 'enable' }, auth)).status, 400);
        assert.strictEqual((await call('POST', '/api/module-center', { id: 'x', action: 'install', path: '/tmp/x' }, auth)).status, 400);
        assert.strictEqual((await call('POST', '/api/module-center', { id: 'x', action: 'enable' }, { Authorization: auth.Authorization })).status, 403);
        assert.deepStrictEqual(calls, [['steam-news-watch', true], ['bad', true]]);
    } finally { await p.close(); }
});

test('/api/oversight and /api/inbox: need sign-in, read three views, change only the inbox, and empty it only with confirm', async () => {
    const calls = [];
    const controller = {
        snapshot: () => ({ accounts: [] }), logs: () => [],
        oversight: async () => ({ inbox: { status: { entries: 1, unread: 1 }, entries: [{ id: 'n1', text: 'x', priority: 'low', source: 'steam-news-watch', count: 1, lastAt: 1, read: false }] }, observatory: { modules: [] }, security: { accounts: [], warnings: [] } }),
        inboxOp: (op, id) => { calls.push([op, id]); if (op === 'remove' && id === 'gone') throw new Error('no such notification'); return { ok: true }; }
    };
    const p = createWebServer({ controller, token: TOKEN, port: 0, log: { info() {}, warn() {} } });
    const addr = await p.listen();
    const call = (method, route, body, headers = {}) => new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port: addr.port, method, path: route, headers: { Host: '127.0.0.1:' + addr.port, ...headers } }, (res) => { let t = ''; res.on('data', (d) => { t += d; }); res.on('end', () => resolve({ status: res.statusCode, text: t })); });
        req.on('error', reject);
        req.end(body === undefined ? undefined : JSON.stringify(body));
    });
    const auth = { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' };
    try {
        assert.strictEqual((await call('GET', '/api/oversight')).status, 401);
        const ok = await call('GET', '/api/oversight', undefined, auth);
        assert.strictEqual(ok.status, 200, ok.text); assert.ok(JSON.parse(ok.text).inbox.entries.length === 1);
        assert.strictEqual((await call('POST', '/api/oversight', {}, auth)).status, 404);
        assert.strictEqual((await call('POST', '/api/inbox', { op: 'read', id: 'n1' }, auth)).status, 200);
        assert.strictEqual((await call('POST', '/api/inbox', { op: 'readall' }, auth)).status, 200);
        assert.strictEqual((await call('POST', '/api/inbox', { op: 'remove', id: 'gone' }, auth)).status, 400);
        assert.strictEqual((await call('POST', '/api/inbox', { op: 'clear' }, auth)).status, 400, 'clear needs confirm');
        assert.strictEqual((await call('POST', '/api/inbox', { op: 'clear', confirm: true }, auth)).status, 200);
        assert.strictEqual((await call('POST', '/api/inbox', { op: 'drop-table' }, auth)).status, 400);
        assert.strictEqual((await call('POST', '/api/inbox', { op: 'read', id: 'n1' }, { Authorization: auth.Authorization })).status, 403, 'not JSON: refused');
        assert.deepStrictEqual(calls, [['read', 'n1'], ['readall', undefined], ['remove', 'gone'], ['clear', undefined]]);
    } finally { await p.close(); }
});
