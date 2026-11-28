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
const { validate } = require('../src/config');
const { updatePersona } = require('../src/settings');
const { Idler } = require('../src/idler');
const { createWebServer } = require('../src/web/server');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-idle-persona-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const STATES = { Offline: 0, Online: 1, Away: 3, Invisible: 7 };

test('config accepts the four Steam statuses and nothing else', () => {
    for (const p of ['online', 'away', 'invisible', 'offline']) assert.strictEqual(validate({ persona: p }).persona, p);
    assert.strictEqual(validate({}).persona, 'invisible');
    assert.throws(() => validate({ persona: 'busy' }), /persona/);
});

test('updatePersona changes only the status, keeps the other keys and refuses unknown values', () => {
    const file = path.join(tmp, 'config.json');
    fs.writeFileSync(file, JSON.stringify({ persona: 'invisible', farm: { enabled: true }, idle: { batchSize: 8 } }));
    assert.strictEqual(updatePersona(file, 'away'), 'away');
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.strictEqual(saved.persona, 'away');
    assert.deepStrictEqual(saved.farm, { enabled: true });
    assert.strictEqual(saved.idle.batchSize, 8);
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);

    const before = fs.readFileSync(file, 'utf8');
    assert.throws(() => updatePersona(file, 'busy'), /persona/);
    assert.throws(() => updatePersona(file, undefined), /persona/);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), before);
});

function harness(persona = 'invisible') {
    const client = new EventEmitter();
    client.sent = [];
    client.picsCache = { apps: {} };
    client.getOwnedApps = () => [];
    client.gamesPlayed = () => {};
    client.setPersona = (s) => client.sent.push(s);
    client.logOn = () => {};
    client.logOff = () => {};
    const idler = new Idler({
        account: 'acc', client, enums: { EPersonaState: STATES, EResult: {} },
        config: { persona, idle: { mode: 'all', selectedApps: [], batchSize: 2, rotateHours: 6, excludeApps: [] }, farm: { enabled: false } },
        store: { getState: () => null, setState() {}, setToken() {} }, getToken: () => 'T',
        log: { info() {}, warn() {}, error() {} }, now: () => 1000, timers: { setTimeout: () => ({}), clearTimeout() {} }
    });
    return { client, idler };
}

test('the status is set at login, and Away maps to the Steam "Away" state', () => {
    const h = harness('away');
    h.idler.start();
    h.client.emit('loggedOn');
    assert.deepStrictEqual(h.client.sent, [STATES.Away]);
});

test('changing the status while logged in applies at once; before login it waits for the login', () => {
    const h = harness();
    h.idler.start();
    h.idler.setPersona('online'); // not logged in yet: nothing is sent
    assert.deepStrictEqual(h.client.sent, []);
    h.client.emit('loggedOn');
    assert.deepStrictEqual(h.client.sent, [STATES.Online]);

    h.idler.setPersona('offline');
    assert.deepStrictEqual(h.client.sent, [STATES.Online, STATES.Offline]);

    h.client.emit('disconnected', 0, 'x');
    h.idler.setPersona('away'); // connection dropped: stored, applied when Steam logs in again
    assert.strictEqual(h.client.sent.length, 2);
    h.client.emit('loggedOn');
    assert.strictEqual(h.client.sent[2], STATES.Away);
});

test('an unknown status is refused and changes nothing', () => {
    const h = harness();
    h.idler.start();
    h.client.emit('loggedOn');
    assert.throws(() => h.idler.setPersona('busy'), /Unknown status/);
    assert.deepStrictEqual(h.client.sent, [STATES.Invisible]);
});

async function panel(controller) {
    const p = createWebServer({ controller, token: 'c'.repeat(64), port: 0, log: { warn() {} } });
    const addr = await p.listen();
    const post = (route, body, auth = true, type = 'application/json') => new Promise((resolve, reject) => {
        const headers = { Host: '127.0.0.1:' + addr.port, 'Content-Type': type };
        if (auth) headers.Authorization = 'Bearer ' + 'c'.repeat(64);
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

test('web: POST /api/persona sets the status; bad values are a readable 400; it needs a sign-in and JSON', async () => {
    const seen = [];
    const { p, post } = await panel({
        snapshot: () => ({}), logs: () => [],
        setPersona: (v) => {
            if (!['online', 'away', 'invisible', 'offline'].includes(v)) throw new Error('Invalid config: "persona" must be one of online, away, invisible, offline.');
            seen.push(v);
            return v;
        }
    });
    try {
        const ok = await post('/api/persona', { persona: 'away' });
        assert.strictEqual(ok.status, 200);
        assert.strictEqual(ok.json().persona, 'away');

        const bad = await post('/api/persona', { persona: 'busy' });
        assert.strictEqual(bad.status, 400);
        assert.match(bad.json().error, /persona/);
        assert.ok(!bad.json().error.startsWith('Invalid config'));

        assert.strictEqual((await post('/api/persona', { persona: 'online' }, false)).status, 401);
        assert.strictEqual((await post('/api/persona', { persona: 'online' }, true, 'text/plain')).status, 403);
        assert.deepStrictEqual(seen, ['away']);
    } finally { await p.close(); }
});
