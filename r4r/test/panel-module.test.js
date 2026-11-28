/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDatabase } = require('../src/db');
const { create } = require('../panel-module/server');
const control = require('../src/panel-control');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'r4r-pm-'));
const SECRET_COOKIE = 'steamLoginSecure=TOPSECRETCOOKIE';
const NOW = Date.parse('2026-11-08T12:00:00');
let db;

test.before(async () => {
    db = await openDatabase(path.join(tmp, 'steamprofiles.db'));
    await db.run('INSERT INTO steamprofiles (username, steamId, cookies, token, last_comment) VALUES (?, ?, ?, ?, ?)',
        ['vsampleaccount', '76561198000000001', JSON.stringify([SECRET_COOKIE]), 'TOPSECRETTOKEN', '2026-11-07 10:00:00']);
    await db.run('INSERT INTO steamprofiles (username, steamId, cookies, token, last_comment) VALUES (?, ?, ?, ?, ?)',
        ['secondaccount', '76561198000000002', null, null, '2026-11-08 09:00:00']);
    await db.close();
});
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

function make(extra = {}) {
    const controlDir = path.join(tmp, 'ctl' + Math.random().toString(36).slice(2));
    return { controlDir, mod: create({ options: Object.assign({ dataDir: tmp, controlDir, now: () => NOW }, extra) }) };
}

test('state lists masked accounts and never contains cookies, tokens or full logins', async () => {
    const { mod } = make();
    const state = await mod.handle({ method: 'GET', route: 'state', body: {} });
    assert.strictEqual(state.accounts.length, 2);
    assert.strictEqual(state.paused, false);
    const text = JSON.stringify(state);
    assert.ok(!text.includes('TOPSECRET'));
    assert.ok(!text.includes('vsampleaccount'));
    assert.ok(!text.includes('secondaccount'));
    const first = state.accounts[0];
    assert.strictEqual(first.lastCommentHoursAgo, 26);
    assert.strictEqual(first.ready, true);
    assert.strictEqual(state.accounts[1].ready, false);
    assert.strictEqual(first.cooldownMinutesLeft, 0);
    assert.strictEqual(state.accounts[1].cooldownMinutesLeft, 21 * 60); // commented 3 h ago, 24 h cooldown
    assert.deepStrictEqual(Object.keys(first).sort(), ['authenticator', 'cooldownMinutesLeft', 'enabled', 'label', 'lastCommentHoursAgo', 'ready', 'steamId']);
});

test('pause, resume and per-account switches write the control files', async () => {
    const { mod, controlDir } = make();
    let s = await mod.handle({ method: 'POST', route: 'paused', body: { paused: true } });
    assert.strictEqual(s.paused, true);
    assert.strictEqual(control.readControl(controlDir).paused, true);

    s = await mod.handle({ method: 'POST', route: 'account', body: { steamId: '76561198000000002', enabled: false } });
    assert.strictEqual(s.accounts[1].enabled, false);
    assert.deepStrictEqual([...control.readControl(controlDir).disabled], ['76561198000000002']);

    s = await mod.handle({ method: 'POST', route: 'paused', body: { paused: false } });
    assert.strictEqual(s.paused, false);
});

test('bad requests are refused with a status', async () => {
    const { mod } = make();
    await assert.rejects(mod.handle({ method: 'POST', route: 'paused', body: { paused: 'yes' } }), (e) => e.status === 400);
    await assert.rejects(mod.handle({ method: 'POST', route: 'account', body: { steamId: '../x', enabled: true } }), (e) => e.status === 400);
    await assert.rejects(mod.handle({ method: 'POST', route: 'account', body: { steamId: '76561198999999999', enabled: false } }), (e) => e.status === 404);
    await assert.rejects(mod.handle({ method: 'GET', route: 'cookies', body: {} }), (e) => e.status === 404);
});

test('a missing database is reported as a problem, not a crash', async () => {
    const { mod } = make({ dataDir: path.join(tmp, 'nowhere') });
    const s = await mod.handle({ method: 'GET', route: 'state', body: {} });
    assert.strictEqual(s.accounts.length, 0);
    assert.match(s.problems[0], /database was not found/);
});

test('the module never writes to the database (opened read-only)', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'panel-module', 'server.js'), 'utf8');
    assert.match(src, /OPEN_READONLY/);
    assert.ok(!/\b(INSERT|UPDATE|DELETE)\b/.test(src.replace(/\/\/.*$/gm, '')));
    assert.ok(!/SELECT[^']*(cookies|token)/i.test(src));
});

test('history: counts per run with masked names, newest window only, no Steam IDs or cookies', async () => {
    const dbFile = path.join(tmp, 'steamprofiles.db');
    const handle = await openDatabase(dbFile);
    await handle.run('INSERT INTO comment_history (ts, steamId, posted, skipped, failed) VALUES (?, ?, ?, ?, ?)', [NOW - 3600000, '76561198000000001', 3, 1, 0]);
    await handle.run('INSERT INTO comment_history (ts, steamId, posted, skipped, failed) VALUES (?, ?, ?, ?, ?)', [NOW - 40 * 86400000, '76561198000000001', 9, 0, 0]);
    await handle.close();

    const { mod } = make();
    const h = await mod.handle({ method: 'GET', route: 'history', body: {} });
    assert.strictEqual(h.rows.length, 1, 'the 40-day-old row is outside the 30-day window');
    assert.deepStrictEqual(Object.keys(h.rows[0]).sort(), ['failed', 'label', 'posted', 'skipped', 'ts']);
    assert.strictEqual(h.rows[0].posted, 3);
    const text = JSON.stringify(h);
    assert.ok(!text.includes('vsampleaccount') && !text.includes('7656119') && !text.includes('TOPSECRET'));
});

test('history: a missing database or table gives an empty list', async () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'r4r-pm-empty-'));
    const none = create({ options: { dataDir: empty, controlDir: path.join(empty, 'c'), now: () => NOW } });
    assert.deepStrictEqual((await none.handle({ method: 'GET', route: 'history', body: {} })).rows, []);

    const sqlite3 = require('sqlite3');
    await new Promise((ok) => { const raw = new sqlite3.Database(path.join(empty, 'steamprofiles.db'), () => raw.run('CREATE TABLE steamprofiles (id integer, username text, steamId text, cookies text, token text, last_comment text)', () => raw.close(ok))); });
    assert.deepStrictEqual((await none.handle({ method: 'GET', route: 'history', body: {} })).rows, []);
    fs.rmSync(empty, { recursive: true, force: true });
});

test('profile names: the page shows the saved public name instead of the masked login, in the list and in the history', async () => {
    const dbFile = path.join(tmp, 'steamprofiles.db');
    const handle = await openDatabase(dbFile);
    await handle.run('INSERT INTO profile_names (steamId, name, ts) VALUES (?, ?, ?)', ['76561198000000001', 'Alex', NOW]);
    await handle.close();

    const { mod } = make();
    const state = await mod.handle({ method: 'GET', route: 'state', body: {} });
    assert.strictEqual(state.accounts[0].label, 'Alex');
    assert.match(state.accounts[1].label, /^Steam profile \d{4}$/, 'no saved name: a neutral label, never the login');
    assert.ok(!JSON.stringify(state).includes('se***t'));
    assert.ok(!JSON.stringify(state).includes('vsampleaccount'));
    const h = await mod.handle({ method: 'GET', route: 'history', body: {} });
    assert.strictEqual(h.rows[0].label, 'Alex');
});

test('profile names: a database without the names table still works (neutral labels, no login)', async () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'r4r-pm-old-'));
    const sqlite3 = require('sqlite3');
    await new Promise((ok) => { const raw = new sqlite3.Database(path.join(empty, 'steamprofiles.db'), () => raw.run('CREATE TABLE steamprofiles (id integer, username text, steamId text, cookies text, token text, last_comment text)', () => raw.run("INSERT INTO steamprofiles VALUES (1, 'vsampleaccount', '76561198000000001', null, null, null)", () => raw.close(ok)))); });
    const mod = create({ options: { dataDir: empty, controlDir: path.join(empty, 'c'), now: () => NOW } });
    assert.strictEqual((await mod.handle({ method: 'GET', route: 'state', body: {} })).accounts[0].label, 'Steam profile 0001');
    fs.rmSync(empty, { recursive: true, force: true });
});
