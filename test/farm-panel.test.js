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
const EventEmitter = require('node:events');
const { updateFarmSettings } = require('../src/settings');
const { Idler } = require('../src/idler');
const { createWebServer } = require('../src/web/server');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-idle-farmpanel-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('updateFarmSettings merges, validates, keeps other keys and refuses unknown or bad values', () => {
    const file = path.join(tmp, 'config.json');
    fs.writeFileSync(file, JSON.stringify({ persona: 'away', idle: { batchSize: 8 }, farm: { enabled: false, simultaneous: 5 } }));

    const saved = updateFarmSettings(file, { enabled: true, recheckMinutes: 30 });
    assert.deepStrictEqual(saved, { enabled: true, simultaneous: 5, recheckMinutes: 30, mode: 'balanced', priority: [] });
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.strictEqual(raw.persona, 'away');
    assert.strictEqual(raw.idle.batchSize, 8);
    assert.strictEqual(raw.farm.simultaneous, 5);

    const before = fs.readFileSync(file, 'utf8');
    assert.throws(() => updateFarmSettings(file, { simultaneous: 33 }), /simultaneous/);
    assert.throws(() => updateFarmSettings(file, { recheckMinutes: 2 }), /recheckMinutes/);
    assert.throws(() => updateFarmSettings(file, { enabled: 'yes' }), /enabled/);
    assert.throws(() => updateFarmSettings(file, { web: {} }), /cannot be changed/);
    assert.throws(() => updateFarmSettings(file, null), /object/);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), before, 'nothing is written on a refusal');
});

const enums = { EPersonaState: { Offline: 0, Online: 1, Invisible: 7 }, EResult: {} };
const COOKIES = ['sessionid=abc', 'steamLoginSecure=SECRET'];
const drops = (list) => ({ badges: list.map(([appid, dropsRemaining, hours]) => ({ appid, dropsRemaining, hours })), pages: 1, rows: list.length });

function harness(enabled) {
    const client = new EventEmitter();
    client.calls = [];
    client.steamID = { getSteamID64: () => '76561190000000000' };
    client.picsCache = { apps: {} };
    [1, 2, 3].forEach((id) => { client.picsCache.apps[id] = { appinfo: { common: { type: 'game' } } }; });
    client.getOwnedApps = () => [1, 2, 3];
    client.gamesPlayed = (a) => client.calls.push(['gamesPlayed', a]);
    client.setPersona = () => {};
    client.logOn = () => {};
    client.logOff = () => {};
    client.webLogOn = () => client.calls.push(['webLogOn']);
    const fetchBadges = async () => drops([[1, 2, 5], [2, 0, 9], [3, 1, 12]]);
    const timers = { setTimeout: () => ({}), clearTimeout: () => {} };
    const idler = new Idler({
        account: 'vsampleaccount', client, enums,
        config: { persona: 'invisible', idle: { mode: 'all', selectedApps: [], batchSize: 2, rotateHours: 6, excludeApps: [] }, farm: { enabled, simultaneous: 3, recheckMinutes: 15 } },
        store: { getState: () => null, setState: () => {}, setToken: () => {} },
        getToken: () => 'REFRESH-TOKEN-SECRET',
        log: { info() {}, warn() {}, error() {} },
        fetchBadges, now: () => 1000000, timers
    });
    return { client, idler, flush: () => new Promise((resolve) => setImmediate(resolve)) };
}

const played = (h) => h.client.calls.filter((c) => c[0] === 'gamesPlayed').map((c) => c[1]);

test('farming switched on from the panel starts at once; the snapshot lists games with drops, most hours first; switching off returns to rotation', async () => {
    const h = harness(false);
    h.idler.start();
    h.client.emit('loggedOn');
    h.client.emit('webSession', 'sid', COOKIES);
    h.client.emit('ownershipCached');
    await h.flush();
    assert.deepStrictEqual(played(h), [[1, 2]], 'farming is off: normal rotation, first batch of 2');
    assert.strictEqual(h.idler.snapshot().farm.enabled, false);
    assert.deepStrictEqual(h.idler.snapshot().farm.games, []);

    h.idler.applyFarm({ enabled: true, simultaneous: 3, recheckMinutes: 15 });
    await h.flush();
    assert.deepStrictEqual(played(h)[1], [3, 1]);
    const snap = h.idler.snapshot();
    assert.strictEqual(snap.mode, 'farming');
    assert.strictEqual(snap.farm.enabled, true);
    assert.strictEqual(snap.farm.checkedAt, 1000000);
    assert.deepStrictEqual(snap.farm.games, [
        { appid: 3, dropsRemaining: 1, hours: 12, playing: true },
        { appid: 1, dropsRemaining: 2, hours: 5, playing: true }
    ]);
    assert.ok(!JSON.stringify(snap).includes('SECRET'), 'no cookies in the snapshot');

    h.idler.applyFarm({ enabled: false, simultaneous: 3, recheckMinutes: 15 });
    await h.flush();
    assert.strictEqual(h.idler.snapshot().mode, 'idling');
    assert.deepStrictEqual(h.idler.snapshot().farm.games, []);
    assert.deepStrictEqual(played(h)[2], [1, 2]);
});

test('turning farming on without a web session asks Steam for one; fewer games at once is applied', async () => {
    const h = harness(false);
    h.idler.start();
    h.client.emit('loggedOn');
    h.client.emit('ownershipCached');
    await h.flush();
    h.idler.applyFarm({ enabled: true, simultaneous: 1, recheckMinutes: 15 });
    await h.flush();
    assert.ok(h.client.calls.some((c) => c[0] === 'webLogOn'));
    h.client.emit('webSession', 'sid', COOKIES);
    await h.flush();
    assert.deepStrictEqual(played(h).pop(), [3]);
});

async function panel(controller) {
    const p = createWebServer({ controller, token: 'd'.repeat(64), port: 0, log: { warn() {} } });
    const addr = await p.listen();
    const post = (route, body, auth = true, type = 'application/json') => new Promise((resolve, reject) => {
        const headers = { Host: '127.0.0.1:' + addr.port, 'Content-Type': type };
        if (auth) headers.Authorization = 'Bearer ' + 'd'.repeat(64);
        const req = http.request({ host: '127.0.0.1', port: addr.port, method: 'POST', path: route, headers }, (res) => {
            let text = '';
            res.on('data', (d) => { text += d; });
            res.on('end', () => resolve({ status: res.statusCode, json: () => JSON.parse(text) }));
        });
        req.on('error', reject);
        req.end(JSON.stringify(body));
    });
    return { p, post };
}

test('web: POST /api/farm saves, gives readable 400s, and needs a sign-in and JSON', async () => {
    const seen = [];
    const { p, post } = await panel({
        snapshot: () => ({}), logs: () => [],
        updateFarm: (patch) => {
            if (patch.simultaneous > 32) throw new Error('Invalid config: "farm.simultaneous" must be a whole number from 1 to 32.');
            seen.push(patch);
            return Object.assign({ enabled: false, simultaneous: 5, recheckMinutes: 15 }, patch);
        }
    });
    try {
        const ok = await post('/api/farm', { enabled: true });
        assert.strictEqual(ok.status, 200);
        assert.strictEqual(ok.json().farm.enabled, true);

        const bad = await post('/api/farm', { simultaneous: 99 });
        assert.strictEqual(bad.status, 400);
        assert.match(bad.json().error, /simultaneous/);
        assert.ok(!bad.json().error.startsWith('Invalid config'));

        assert.strictEqual((await post('/api/farm', { enabled: true }, false)).status, 401);
        assert.strictEqual((await post('/api/farm', { enabled: true }, true, 'text/plain')).status, 403);
        assert.deepStrictEqual(seen, [{ enabled: true }]);
    } finally { await p.close(); }
});
