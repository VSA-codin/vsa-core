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
const os = require('node:os');
const path = require('node:path');
const EventEmitter = require('node:events');
const { validate } = require('../src/config');
const { selectGames, makeBatches } = require('../src/rotation');
const { updateIdleSettings } = require('../src/settings');
const { Idler } = require('../src/idler');
const { createWebServer } = require('../src/web/server');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-idle-lib-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const pics = (types) => {
    const apps = {};
    Object.entries(types).forEach(([id, [type, name]]) => { apps[id] = { appinfo: { common: { type, name } } }; });
    return apps;
};

// ---- selection ----

test('selectGames "all" keeps real games only, sorted, minus exclusions (as before)', () => {
    const apps = pics({ 5: ['game', 'E'], 1: ['game', 'A'], 3: ['DLC', 'C'], 2: ['game', 'B'] });
    assert.deepStrictEqual(selectGames([5, 1, 3, 2], apps, [2]), [1, 5]);
    assert.deepStrictEqual(selectGames([5, 1, 3, 2], apps, [], { mode: 'all' }), [1, 2, 5]);
});

test('selectGames "selected" keeps the chosen order, drops unowned, excluded and duplicate games', () => {
    const apps = pics({ 1: ['game', 'A'], 2: ['game', 'B'], 3: ['game', 'C'], 9: ['tool', 'T'] });
    const sel = { mode: 'selected', selectedApps: [3, 9, 1, 3, 77, 2] };
    assert.deepStrictEqual(selectGames([1, 2, 3, 9], apps, [2], sel), [3, 9, 1]);
    assert.deepStrictEqual(selectGames([], apps, [], sel), []);
    assert.deepStrictEqual(makeBatches([3, 9, 1], 2), [[3, 9], [1]]);
});

// ---- config ----

test('idle config: whole library by default; "selected" needs at least one game', () => {
    const idle = validate({}).idle;
    assert.strictEqual(idle.mode, 'all');
    assert.deepStrictEqual(idle.selectedApps, []);
    assert.deepStrictEqual(validate({ idle: { mode: 'selected', selectedApps: [10, 20, 10] } }).idle.selectedApps, [10, 20]);
    assert.throws(() => validate({ idle: { mode: 'selected' } }), /selectedApps/);
    assert.throws(() => validate({ idle: { mode: 'some' } }), /idle\.mode/);
    assert.throws(() => validate({ idle: { selectedApps: ['x'] } }), /selectedApps/);
    assert.throws(() => validate({ idle: { selectedApps: [0] } }), /selectedApps/);
    assert.throws(() => validate({ idle: { selectedApps: Array.from({ length: 5001 }, (_, i) => i + 1) } }), /selectedApps/);
});

// ---- saving settings ----

test('updateIdleSettings merges into config.json, keeps other keys, writes a private file', () => {
    const file = path.join(tmp, 'a', 'config.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ persona: 'offline', farm: { enabled: true }, idle: { batchSize: 8, excludeApps: [5] } }));

    const idle = updateIdleSettings(file, { mode: 'selected', selectedApps: [10, 20], rotateHours: 1.5 });
    assert.deepStrictEqual(idle, { mode: 'selected', selectedApps: [10, 20], batchSize: 8, rotateHours: 1.5, excludeApps: [5], activeHours: null });

    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.strictEqual(saved.persona, 'offline');
    assert.deepStrictEqual(saved.farm, { enabled: true });
    assert.strictEqual(saved.idle.batchSize, 8);
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);
    assert.deepStrictEqual(fs.readdirSync(path.dirname(file)), ['config.json'], 'no temp file left behind');
});

test('updateIdleSettings creates the file when it does not exist', () => {
    const file = path.join(tmp, 'b', 'config.json');
    updateIdleSettings(file, { rotateHours: 2 });
    assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).idle.rotateHours, 2);
});

test('updateIdleSettings refuses bad values and unknown keys, and leaves the file untouched', () => {
    const file = path.join(tmp, 'c', 'config.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const original = JSON.stringify({ idle: { rotateHours: 6 } });
    fs.writeFileSync(file, original);

    assert.throws(() => updateIdleSettings(file, { rotateHours: 0.1 }), /rotateHours/);
    assert.throws(() => updateIdleSettings(file, { mode: 'selected', selectedApps: [] }), /selectedApps/);
    assert.throws(() => updateIdleSettings(file, { batchSize: 33 }), /batchSize/);
    assert.throws(() => updateIdleSettings(file, { persona: 'online' }), /cannot be changed/);
    assert.throws(() => updateIdleSettings(file, { '__proto__': 1, web: {} }), /cannot be changed/);
    assert.throws(() => updateIdleSettings(file, [1]), /object/);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), original);

    fs.writeFileSync(file, '{ broken');
    assert.throws(() => updateIdleSettings(file, { rotateHours: 2 }), /not valid JSON/);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), '{ broken');
});

// ---- the idler ----

function idlerHarness({ idle = {}, owned = [1, 2, 3, 4, 5] } = {}) {
    const client = new EventEmitter();
    client.calls = [];
    client.picsCache = { apps: pics({ 1: ['game', 'Alpha'], 2: ['game', 'Beta'], 3: ['game', 'Gamma'], 4: ['DLC', 'Dlc'], 5: ['game', 'Epsilon'] }) };
    client.getOwnedApps = () => owned;
    client.gamesPlayed = (a) => client.calls.push(a);
    client.setPersona = () => {};
    client.logOn = () => {};
    client.logOff = () => {};
    const states = {};
    const timers = { list: [], setTimeout: (fn, ms) => { const t = { fn, ms }; timers.list.push(t); return t; }, clearTimeout: () => {} };
    const idler = new Idler({
        account: 'acc', client, enums: { EPersonaState: { Invisible: 7 }, EResult: {} },
        config: { persona: 'invisible', idle: { mode: 'all', selectedApps: [], batchSize: 2, rotateHours: 6, excludeApps: [], ...idle }, farm: { enabled: false } },
        store: { getState: (a) => states[a] || null, setState: (a, s) => { states[a] = s; }, setToken() {} },
        getToken: () => 'T', log: { info() {}, warn() {}, error() {} }, now: () => 9000, timers
    });
    return { client, idler, states, timers };
}

test('idler: library() lists the real games with names, sorted by app ID', () => {
    const h = idlerHarness();
    assert.deepStrictEqual(h.idler.library(), [
        { appid: 1, name: 'Alpha' }, { appid: 2, name: 'Beta' }, { appid: 3, name: 'Gamma' }, { appid: 5, name: 'Epsilon' }
    ]);
});

test('idler: selected mode plays only the chosen games, in the chosen order', () => {
    const h = idlerHarness({ idle: { mode: 'selected', selectedApps: [5, 2, 99], batchSize: 5 } });
    h.idler.start();
    h.client.emit('ownershipCached');
    assert.deepStrictEqual(h.client.calls, [[5, 2]]);
});

test('idler: applySettings switches the games and restarts the rotation at the first batch', () => {
    const h = idlerHarness();
    h.idler.start();
    h.client.emit('ownershipCached');
    h.timers.list[0].fn(); // rotation moves on to the second batch
    assert.deepStrictEqual(h.client.calls, [[1, 2], [3, 5]]);
    assert.strictEqual(h.states.acc.batchIndex, 1);

    h.idler.applySettings({ mode: 'selected', selectedApps: [3, 1, 5], batchSize: 1, rotateHours: 0.5, excludeApps: [] });
    assert.deepStrictEqual(h.client.calls.pop(), [3]);
    assert.strictEqual(h.states.acc.batchIndex, 0);
    assert.strictEqual(h.timers.list[h.timers.list.length - 1].ms, 0.5 * 3600 * 1000);
    assert.deepStrictEqual(h.idler.snapshot().batch, { index: 1, total: 3 });
});

test('idler: with fewer games than the batch size everything plays together', () => {
    const h = idlerHarness({ idle: { mode: 'selected', selectedApps: [1, 2, 3], batchSize: 32 } });
    h.idler.start();
    h.client.emit('ownershipCached');
    assert.deepStrictEqual(h.client.calls, [[1, 2, 3]]);
    assert.deepStrictEqual(h.idler.snapshot().batch, { index: 1, total: 1 });
});

test('idler: applySettings while paused stays paused', () => {
    const h = idlerHarness();
    h.idler.start();
    h.client.emit('ownershipCached');
    h.idler.pause();
    const before = h.client.calls.length;
    h.idler.applySettings({ mode: 'all', selectedApps: [], batchSize: 1, rotateHours: 1, excludeApps: [] });
    assert.strictEqual(h.client.calls.length, before);
});

// ---- the web routes ----

async function panel(controller) {
    const p = createWebServer({ controller, token: 'f'.repeat(64), port: 0, log: { warn() {} } });
    const addr = await p.listen();
    const request = (method, route, body) => new Promise((resolve, reject) => {
        const headers = { Host: '127.0.0.1:' + addr.port, Authorization: 'Bearer ' + 'f'.repeat(64) };
        const data = body === undefined ? null : JSON.stringify(body);
        if (data !== null) headers['Content-Type'] = 'application/json';
        const req = http.request({ host: '127.0.0.1', port: addr.port, method, path: route, headers }, (res) => {
            let text = '';
            res.on('data', (d) => { text += d; });
            res.on('end', () => resolve({ status: res.statusCode, json: () => JSON.parse(text) }));
        });
        req.on('error', reject);
        if (data !== null) req.write(data);
        req.end();
    });
    return { p, request };
}

test('web: settings can be read and saved; bad values come back as readable 400s', async () => {
    const saved = [];
    const controller = {
        snapshot: () => ({}), logs: () => [], pause: () => true, resume: () => true,
        settings: () => ({ idle: { mode: 'all', selectedApps: [], batchSize: 32, rotateHours: 6, excludeApps: [] } }),
        library: (id) => (id === 0 ? [{ appid: 1, name: 'Alpha' }] : null),
        updateSettings: (patch) => {
            const file = path.join(tmp, 'web', 'config.json');
            const idle = updateIdleSettings(file, patch);
            saved.push(idle);
            return idle;
        }
    };
    const { p, request } = await panel(controller);
    try {
        assert.strictEqual((await request('GET', '/api/settings')).json().idle.mode, 'all');
        assert.deepStrictEqual((await request('GET', '/api/accounts/0/library')).json().games, [{ appid: 1, name: 'Alpha' }]);
        assert.strictEqual((await request('GET', '/api/accounts/4/library')).status, 404);

        const ok = await request('POST', '/api/settings', { mode: 'selected', selectedApps: [1], rotateHours: 2 });
        assert.strictEqual(ok.status, 200);
        assert.deepStrictEqual(ok.json().settings.selectedApps, [1]);

        const bad = await request('POST', '/api/settings', { rotateHours: 0.1 });
        assert.strictEqual(bad.status, 400);
        assert.match(bad.json().error, /rotateHours/);
        assert.ok(!bad.json().error.startsWith('Invalid config'));

        const unknown = await request('POST', '/api/settings', { web: { host: '0.0.0.0' } });
        assert.strictEqual(unknown.status, 400);
        assert.strictEqual(saved.length, 1);
    } finally { await p.close(); }
});

test('web: saving settings needs a session or bearer token and JSON', async () => {
    const controller = { snapshot: () => ({}), logs: () => [], settings: () => ({}), library: () => [], updateSettings: () => { throw new Error('must not run'); } };
    const { p } = await panel(controller);
    const addr = p.server.address();
    const raw = (headers, body) => new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port: addr.port, method: 'POST', path: '/api/settings', headers: { Host: '127.0.0.1:' + addr.port, ...headers } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
        req.on('error', reject);
        req.end(body);
    });
    try {
        assert.strictEqual(await raw({ 'Content-Type': 'application/json' }, '{}'), 401);
        assert.strictEqual(await raw({ Authorization: 'Bearer ' + 'f'.repeat(64), 'Content-Type': 'text/plain' }, '{}'), 403);
    } finally { await p.close(); }
});
