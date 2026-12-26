/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createRep4rep, RepError, COOLDOWN_MS } = require('../src/rep4rep');
const { getVault } = require('../src/vault');

const STEAM_A = '76561190000000001';
const STEAM_B = '76561190000000002';
const KEY = 'REP4REP-KEY-SECRET-123';
const NOW = Date.parse('2026-11-30T12:00:00Z');

function fakeIdler(account, steamId, { cookies = ['sessionid=abc', 'steamLoginSecure=SECRET-COOKIE'], persona = null } = {}) {
    const idler = {
        account, personaName: persona, renewed: 0,
        webSessionInfo: () => ({ steamId, name: persona || account, cookies }),
        renewWebSession() { idler.renewed++; return true; }
    };
    return idler;
}

function fakeApi({ tasks = [], listing = [{ steamId: STEAM_A, dailyCommentLimit: 10, commentsToday: 0 }], failSubmit = false } = {}) {
    const calls = [];
    return {
        calls,
        async request(method, endpoint, body) {
            calls.push({ method, endpoint, body });
            if (method === 'GET' && endpoint === '/steam-profiles') return { ok: true, status: 200, body: { data: listing } };
            if (method === 'GET' && endpoint.includes('/tasks')) return { ok: true, status: 200, body: { data: calls.filter((c) => c.endpoint.includes('/tasks') && c.method === 'GET').length === 1 ? tasks : [] } };
            if (method === 'POST' && endpoint === '/tasks') return failSubmit ? { ok: false, status: 400, body: { message: 'no' } } : { ok: true, status: 200, body: {} };
            if (method === 'POST' && endpoint === '/steam-profiles') return { ok: true, status: 200, body: { data: {} } };
            return { ok: false, status: 404, body: {} };
        }
    };
}

function fakeCommunity({ loggedIn = true } = {}) {
    const posted = [];
    const factory = () => ({
        setCookies(c) { factory.cookies = c; },
        loggedIn(cb) { cb(null, loggedIn); },
        postUserComment(id, text, cb) { posted.push({ id, text }); cb(null); }
    });
    factory.posted = posted;
    return factory;
}

const task = (n, text = 'nice +rep') => ({ requestId: 'r' + n, ticket: 't' + n, target: { steamId: '7656119999999999' + n, name: 'T' + n }, comment: { id: 'c' + n, text } });

function setup({ idlers, api = fakeApi(), community = fakeCommunity(), reports = [], withKey = true } = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-r4r-'));
    const lines = [];
    const r = createRep4rep({
        dir, idlers: idlers || [fakeIdler('alpha', STEAM_A, { persona: 'Alpha Persona' })],
        log: { info: (m) => lines.push(m), warn: (m) => lines.push('WARN ' + m) },
        onReport: (rep) => { reports.push(rep); },
        deps: { api, createCommunity: community, pause: async () => {}, now: () => NOW }
    });
    if (withKey) r.setKey(KEY);
    return { r, dir, lines, api, community, reports };
}

test('key and state are sealed on disk; nothing readable remains', () => {
    const { r, dir } = setup();
    r.setEnabled(true);
    r.setAccount(0, true);
    for (const name of ['rep4rep-key', 'rep4rep.json']) {
        const text = fs.readFileSync(path.join(dir, name), 'utf8');
        assert.ok(getVault().isSealed(text.trim()), name + ' is sealed');
        assert.ok(!text.includes(KEY) && !text.includes(STEAM_A));
    }
});

test('the key is validated and can be cleared; the snapshot never contains it', () => {
    const { r } = setup({ withKey: false });
    assert.throws(() => r.setKey('short'), RepError);
    assert.throws(() => r.setKey('has space in it 123'), RepError);
    r.setKey(KEY);
    const snap = JSON.stringify(r.snapshot());
    assert.ok(!snap.includes(KEY));
    assert.strictEqual(r.snapshot().hasKey, true);
    assert.strictEqual(r.clearKey(), true);
    assert.strictEqual(r.snapshot().hasKey, false);
});

test('an account must be signed in before it can be switched on; the snapshot shows names, never logins or cookies', () => {
    const out = fakeIdler('signedout', null);
    const { r } = setup({ idlers: [fakeIdler('alpha-login', STEAM_A, { persona: 'Alpha Persona' }), out] });
    assert.throws(() => r.setAccount(1, true), /Sign the account in first/);
    assert.throws(() => r.setAccount(9, true), /Unknown account/);
    r.setAccount(0, true);
    const snap = r.snapshot();
    assert.strictEqual(snap.accounts[0].enabled, true);
    assert.strictEqual(snap.accounts[0].name, 'Alpha Persona');
    const text = JSON.stringify(snap);
    assert.ok(!/alpha-login|SECRET-COOKIE|sessionid/.test(text.replace('Alpha Persona', '')));
});

test('a pass posts the allowed comments with the cookies of the running account, submits them and stores only the time', async () => {
    const reports = [];
    const api = fakeApi({ tasks: [task(1), task(2, 'see http://bad.example'), task(3, 'good game')] });
    const { r, dir, community } = setup({ api, reports });
    r.setEnabled(true); r.setAccount(0, true);
    const report = await r.runPass();
    assert.deepStrictEqual(community.posted.map((p) => p.text), ['nice +rep', 'good game']);
    assert.deepStrictEqual(community.cookies, ['sessionid=abc', 'steamLoginSecure=SECRET-COOKIE']); // taken from the running account
    assert.strictEqual(report.accounts[0].posted, 2);
    assert.strictEqual(report.accounts[0].skipped.length, 1);
    assert.strictEqual(api.calls.filter((c) => c.method === 'POST' && c.endpoint === '/tasks').length, 2);
    assert.strictEqual(reports.length, 1);
    assert.ok(!JSON.stringify(reports).includes('alpha'), 'the report holds a masked label only');
    const state = getVault().readJsonFile(path.join(dir, 'rep4rep.json'), 'sessions', 'sessions|vsa/rep4rep.json', null);
    assert.strictEqual(state.accounts[STEAM_A].lastComment, NOW);
    assert.ok(!JSON.stringify(state).includes('SECRET-COOKIE'));
});

test('the 24 hour cooldown, the daily limit and a switched-off account are respected', async () => {
    const api = fakeApi({ tasks: [task(1)] });
    const { r, community } = setup({ api });
    r.setEnabled(true); r.setAccount(0, true);
    await r.runPass();
    assert.strictEqual(community.posted.length, 1);
    await r.runPass(); // the cooldown has not passed (fixed clock)
    assert.strictEqual(community.posted.length, 1);

    const limited = setup({ api: fakeApi({ tasks: [task(1)], listing: [{ steamId: STEAM_A, dailyCommentLimit: 5, commentsToday: 5 }] }) });
    limited.r.setAccount(0, true);
    const rep = await limited.r.runPass();
    assert.strictEqual(rep.accounts[0].limitReached, true);
    assert.strictEqual(limited.community.posted.length, 0);

    const off = setup({ api: fakeApi({ tasks: [task(1)] }) });
    const rep2 = await off.r.runPass();
    assert.strictEqual(rep2.accounts.length, 0);
});

test('no key, a rejected key and a pass already running end or refuse the pass with clear messages', async () => {
    const none = setup({ withKey: false });
    await assert.rejects(none.r.runPass(), /No Rep4Rep API key/);
    const bad = setup({ api: { async request() { return { ok: false, status: 401, body: {} }; } } });
    await assert.rejects(bad.r.runPass(), /rejected the API key/);
    assert.strictEqual(bad.r.snapshot().running, false);
    const slow = setup({ api: { async request() { await new Promise((res) => setTimeout(res, 30)); return { ok: true, status: 200, body: { data: [] } }; } } });
    const first = slow.r.runPass();
    await assert.rejects(slow.r.runPass(), /already running/);
    await first;
});

test('a missing or rejected web session skips the account, asks the account for a new one and posts nothing', async () => {
    const noCookies = fakeIdler('alpha', STEAM_A, { cookies: null });
    const a = setup({ idlers: [noCookies], api: fakeApi({ tasks: [task(1)] }) });
    a.r.setAccount(0, true);
    const rep = await a.r.runPass();
    assert.strictEqual(rep.accounts[0].sessionLost, true);
    assert.strictEqual(noCookies.renewed, 1);
    assert.strictEqual(a.community.posted.length, 0);

    const rejected = fakeIdler('alpha', STEAM_A);
    const b = setup({ idlers: [rejected], api: fakeApi({ tasks: [task(1)] }), community: fakeCommunity({ loggedIn: false }) });
    b.r.setAccount(0, true);
    const rep2 = await b.r.runPass();
    assert.strictEqual(rep2.accounts[0].sessionLost, true);
    assert.strictEqual(rejected.renewed, 1);
});

test('an unregistered account is registered on Rep4Rep first; a dry run changes nothing', async () => {
    const api = fakeApi({ tasks: [task(1)], listing: [] });
    const { r, community } = setup({ api });
    r.setAccount(0, true);
    await r.runPass({ dryRun: true });
    assert.strictEqual(api.calls.filter((c) => c.method === 'POST').length, 0);
    assert.strictEqual(community.posted.length, 0);
    const rep = await r.runPass();
    assert.strictEqual(rep.accounts[0].registered, true);
    assert.ok(api.calls.some((c) => c.method === 'POST' && c.endpoint === '/steam-profiles' && c.body.profile === STEAM_A));
});

test('the cooldown constant is 24 hours', () => assert.strictEqual(COOLDOWN_MS, 24 * 3600000));

test('no password, cookie or database is written by this module', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'rep4rep.js'), 'utf8');
    assert.ok(!/sqlite|steam-passwords|steam-2fa|autoRelogin|writeFileSync\([^)]*cookie/i.test(src.replace(/\/\/.*$/gm, '')));
});

test('backup: the sealed key and state go in as plain text and come back sealed with the keys of the target machine', () => {
    const backup = require('../src/backup');
    const { r, dir } = setup();
    r.setEnabled(true); r.setAccount(0, true);
    const found = backup.collect({ vsa: dir });
    assert.deepStrictEqual(found.map((f) => f.path).sort(), ['vsa/rep4rep-key', 'vsa/rep4rep.json']);
    const file = backup.seal(found.map((f) => ({ path: f.path, data: backup.readEntry(f) })), 'backup password 1');
    const opened = backup.open(file, 'backup password 1');
    assert.match(opened.files.find((f) => f.path === 'vsa/rep4rep-key').data.toString('utf8'), /REP4REP-KEY-SECRET/);
    const target = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-r4r-restore-'));
    backup.apply(opened.files, backup.plan(opened.files, { vsa: target }));
    for (const name of ['rep4rep-key', 'rep4rep.json']) assert.ok(getVault().isSealed(fs.readFileSync(path.join(target, name), 'utf8').trim()), name + ' sealed again');
    const again = createRep4rep({ dir: target, idlers: [], deps: {} });
    assert.strictEqual(again.hasKey(), true);
    assert.strictEqual(again.snapshot().enabled, true);
});
