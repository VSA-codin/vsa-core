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
const { permissionFor, can, filterState, sees } = require('../src/web/roles');
const users = require('../src/web/users');
const { hashPassword } = require('../src/web/auth');
const { createAudit } = require('../src/web/audit');
const { createWebServer } = require('../src/web/server');
const { tmpDir } = require('./helpers-modules');

const root = tmpDir('vsa-roles-');
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

test('permissions: a route that is not listed is owner only; roles get only what they need', () => {
    assert.strictEqual(permissionFor('GET', '/api/state'), 'read');
    assert.strictEqual(permissionFor('POST', '/api/accounts/3/pause'), 'operate');
    assert.strictEqual(permissionFor('GET', '/api/logs'), 'audit');
    assert.strictEqual(permissionFor('POST', '/api/settings'), 'admin');
    assert.strictEqual(permissionFor('GET', '/api/tokens'), 'owner');
    assert.strictEqual(permissionFor('POST', '/api/accounts/forget'), 'owner');
    assert.strictEqual(permissionFor('POST', '/api/modules/twofa/code'), 'owner');
    assert.strictEqual(permissionFor('GET', '/api/something-new'), 'owner');
    assert.ok(can('owner', 'owner') && !can('administrator', 'owner'));
    assert.ok(can('administrator', 'admin') && !can('operator', 'admin'));
    assert.ok(can('operator', 'operate') && !can('viewer', 'operate'));
    assert.ok(can('auditor', 'audit') && !can('auditor', 'read') && !can('viewer', 'audit'));
    assert.ok(!can('nobody', 'any'));
});

test('state is cut to the accounts of the person; an auditor sees none', () => {
    const snap = { version: '1', accounts: [{ id: 0, account: 'al***' }, { id: 1, account: 'bo***' }] };
    assert.strictEqual(filterState(snap, { role: 'viewer', accounts: ['bo***'] }).accounts.length, 1);
    assert.strictEqual(filterState(snap, { role: 'viewer', accounts: [] }).accounts.length, 0);
    assert.strictEqual(filterState(snap, { role: 'operator', accounts: ['*'] }).accounts.length, 2);
    assert.strictEqual(filterState(snap, { role: 'administrator', accounts: [] }).accounts.length, 2);
    assert.strictEqual(filterState(snap, { role: 'auditor', accounts: ['*'] }).accounts.length, 0);
    assert.ok(sees({ role: 'viewer', accounts: ['al***'] }, 'al***') && !sees({ role: 'viewer', accounts: ['al***'] }, 'bo***'));
});

test('users: add, duplicate, owner name, role check, weak password, update, remove', () => {
    let list = users.add([], { username: 'anna', password: 'a long enough password', role: 'viewer', accounts: ['al***'], ownerName: 'boss' });
    assert.strictEqual(list[0].role, 'viewer');
    assert.ok(!JSON.stringify(list).includes('a long enough password'));
    assert.throws(() => users.add(list, { username: 'ANNA', password: 'another long password', role: 'viewer', ownerName: 'boss' }), /already exists/);
    assert.throws(() => users.add(list, { username: 'Boss', password: 'another long password', role: 'viewer', ownerName: 'boss' }), /owner/);
    assert.throws(() => users.add(list, { username: 'carl', password: 'another long password', role: 'owner', ownerName: 'boss' }), /role must be/);
    assert.throws(() => users.add(list, { username: 'carl', password: 'password123', role: 'viewer', ownerName: 'boss' }), /too easy/);
    assert.throws(() => users.update(list, 'anna', { accounts: ['*', 'x'] }), /cannot be mixed/);
    const before = users.fingerprint(list[0]);
    list = users.update(list, 'anna', { role: 'operator' });
    assert.notStrictEqual(users.fingerprint(list[0]), before);
    assert.deepStrictEqual(users.remove(list, 'Anna'), []);
    assert.throws(() => users.remove(list, 'nobody'), /No user/);
});

const OWNER = { username: 'boss', hash: hashPassword('boss has a long password') };
async function boot() {
    let list = users.add([], { username: 'vera', password: 'viewer long password', role: 'viewer', accounts: ['bo***'], ownerName: 'boss' });
    list = users.add(list, { username: 'olga', password: 'operator long password', role: 'operator', accounts: ['al***'], ownerName: 'boss' });
    list = users.add(list, { username: 'adam', password: 'admin long password here', role: 'administrator', accounts: [], ownerName: 'boss' });
    list = users.add(list, { username: 'aude', password: 'auditor long password', role: 'auditor', accounts: [], ownerName: 'boss' });
    const state = { list, paused: [] };
    const controller = {
        snapshot: () => ({ version: '1', accounts: [{ id: 0, account: 'al***' }, { id: 1, account: 'bo***' }] }),
        logs: () => ['line'],
        pause: (i) => { state.paused.push(i); return true; },
        resume: () => true,
        stats: () => ({ days: [] })
    };
    const audit = createAudit({ dir: require('node:path').join(root, 'a' + Math.random().toString(36).slice(2, 6)) });
    let t = 1e6;
    const p = createWebServer({ controller, token: 'e'.repeat(64), auth: OWNER, readAuth: () => OWNER, readUsers: () => state.list, audit, port: 0, log: { info() {}, warn() {} }, now: () => (t += 4000) });
    const addr = await p.listen();
    const call = (method, route, body, cookie) => new Promise((resolve, reject) => {
        const data = body ? JSON.stringify(body) : null;
        const req = http.request({ host: '127.0.0.1', port: addr.port, method, path: route, headers: Object.assign({ Host: '127.0.0.1:' + addr.port }, data ? { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:' + addr.port } : {}, cookie ? { Cookie: cookie } : {}) }, (res) => {
            let text = ''; res.on('data', (d) => { text += d; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, json: () => { try { return JSON.parse(text); } catch (e) { return null; } } }));
        });
        req.on('error', reject);
        req.end(data);
    });
    const signIn = async (username, password) => { const r = await call('POST', '/api/login', { username, password }); assert.strictEqual(r.status, 200, username); return String(r.headers['set-cookie'][0]).split(';')[0]; };
    return { p, call, signIn, state, audit };
}

test('panel: every role sees and does only what it should; the audit trail records changes and refusals', async () => {
    const { p, call, signIn, state, audit } = await boot();
    try {
        const owner = await signIn('boss', 'boss has a long password');
        const vera = await signIn('vera', 'viewer long password');
        const olga = await signIn('olga', 'operator long password');
        const adam = await signIn('adam', 'admin long password here');
        const aude = await signIn('aude', 'auditor long password');
        assert.strictEqual((await call('POST', '/api/login', { username: 'vera', password: 'wrong wrong wrong' })).status, 401);

        const me = await call('GET', '/api/me', null, vera);
        assert.deepStrictEqual([me.json().name, me.json().role, me.json().allAccounts], ['vera', 'viewer', false]);
        assert.strictEqual((await call('GET', '/api/me', null, owner)).json().role, 'owner');

        // what each person sees
        assert.deepStrictEqual((await call('GET', '/api/state', null, vera)).json().accounts.map((a) => a.account), ['bo***']);
        assert.deepStrictEqual((await call('GET', '/api/state', null, olga)).json().accounts.map((a) => a.account), ['al***']);
        assert.strictEqual((await call('GET', '/api/state', null, adam)).json().accounts.length, 2);
        assert.strictEqual((await call('GET', '/api/state', null, owner)).json().accounts.length, 2);
        assert.strictEqual((await call('GET', '/api/state', null, aude)).status, 403);

        // viewer: read only, no logs, no statistics of everyone
        assert.strictEqual((await call('POST', '/api/accounts/1/pause', {}, vera)).status, 403);
        assert.strictEqual((await call('GET', '/api/logs', null, vera)).status, 403);
        assert.strictEqual((await call('GET', '/api/stats', null, vera)).status, 403);
        assert.strictEqual((await call('GET', '/api/accounts/0/avatar', null, vera)).status, 404, 'an account outside the scope looks absent');

        // operator: only its own account
        assert.strictEqual((await call('POST', '/api/accounts/0/pause', {}, olga)).status, 200);
        assert.strictEqual((await call('POST', '/api/accounts/1/pause', {}, olga)).status, 404);
        assert.deepStrictEqual(state.paused, [0]);
        assert.strictEqual((await call('POST', '/api/settings', {}, olga)).status, 403);

        // administrator: runs the program, no secrets
        assert.strictEqual((await call('GET', '/api/logs', null, adam)).status, 200);
        assert.strictEqual((await call('GET', '/api/tokens', null, adam)).status, 403);
        assert.strictEqual((await call('POST', '/api/accounts/forget', {}, adam)).status, 403);
        assert.strictEqual((await call('POST', '/api/modules/twofa/code', { id: 'x' }, adam)).status, 403);

        // auditor: logs and the audit trail only
        assert.strictEqual((await call('GET', '/api/logs', null, aude)).status, 200);
        assert.strictEqual((await call('GET', '/api/audit', null, aude)).status, 200);
        assert.strictEqual((await call('GET', '/api/state', null, aude)).status, 403);

        const entries = (await call('GET', '/api/audit', null, owner)).json().entries;
        assert.ok(entries.some((e) => e.user === 'olga' && e.m === 'POST' && e.r === '/api/accounts/0/pause' && e.s === 200));
        assert.ok(entries.some((e) => e.user === 'vera' && e.s === 403));
        assert.ok(entries.some((e) => e.user === 'boss' && e.r === '/api/login'));
        assert.ok(!JSON.stringify(entries).includes('long password'), 'no password or body in the trail');
    } finally { await p.close(); }
});

test('panel: changing a person\'s role, or removing them, ends their session within seconds; the others stay', async () => {
    const { p, call, signIn, state } = await boot();
    try {
        const vera = await signIn('vera', 'viewer long password');
        const olga = await signIn('olga', 'operator long password');
        assert.strictEqual((await call('GET', '/api/state', null, vera)).status, 200);
        state.list = users.update(state.list, 'vera', { accounts: ['al***'] });
        assert.strictEqual((await call('GET', '/api/state', null, vera)).status, 401);
        assert.strictEqual((await call('GET', '/api/state', null, olga)).status, 200);
        state.list = users.remove(state.list, 'olga');
        assert.strictEqual((await call('GET', '/api/state', null, olga)).status, 401);
        assert.strictEqual((await call('POST', '/api/login', { username: 'olga', password: 'operator long password' })).status, 401);
    } finally { await p.close(); }
});
