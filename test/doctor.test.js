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
const { runChecks, format } = require('../src/doctor');
const { loadConfig } = require('../src/config');
const { createStore } = require('../src/store');
const { SOURCES } = require('../src/artwork');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-idle-doctor-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const jpeg = () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(1000, 7)]);

function jwt(expSeconds) {
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    return b64({ alg: 'none' }) + '.' + b64({ exp: expSeconds }) + '.sig';
}

function fetchFor(handler) {
    return async (url) => {
        const r = handler(url);
        if (r instanceof Error) throw r;
        const body = r.body || Buffer.alloc(0);
        return { status: r.status, arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) };
    };
}

async function check(dir, opts = {}) {
    const store = createStore(dir);
    return runChecks({ store, loadConfig, configFile: path.join(dir, 'config.json'), ...opts });
}

const byName = (list, name) => list.filter((r) => r.name === name);

test('a fresh install passes, warns that there is no login, and prints no secrets', async () => {
    const dir = path.join(tmp, 'fresh');
    const list = await check(dir, { offline: true });
    assert.ok(list.every((r) => r.status !== 'fail'));
    assert.strictEqual(byName(list, 'Logins')[0].status, 'warn');
    assert.strictEqual(byName(list, 'Network')[0].status, 'warn');
    assert.match(format(list), /^\[ OK \] Node\.js/);
});

test('an old Node and a broken config are reported as problems', async () => {
    const dir = path.join(tmp, 'broken');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ idle: { rotateHours: 0.1 } }));
    const list = await check(dir, { offline: true, nodeVersion: '18.19.0' });
    assert.strictEqual(byName(list, 'Node.js')[0].status, 'fail');
    const cfg = byName(list, 'config.json')[0];
    assert.strictEqual(cfg.status, 'fail');
    assert.match(cfg.detail, /rotateHours/);
});

test('logins: valid, soon to expire and expired are told apart and shown masked', async () => {
    const dir = path.join(tmp, 'logins');
    const store = createStore(dir);
    const now = 1_700_000_000_000;
    store.setToken('validaccount', jwt(now / 1000 + 100 * 86400));
    store.setToken('soonaccount', jwt(now / 1000 + 5 * 86400));
    store.setToken('oldaccount', jwt(now / 1000 - 86400));
    const list = await runChecks({ store, loadConfig, configFile: path.join(dir, 'config.json'), offline: true, now: () => now });
    const text = format(list);
    assert.ok(!/validaccount|soonaccount|oldaccount/.test(text), 'login names are masked');
    const logins = list.filter((r) => r.name.startsWith('Login '));
    assert.deepStrictEqual(logins.map((r) => r.status).sort(), ['fail', 'ok', 'warn']);
    assert.ok(!text.includes('.sig'), 'no token text is printed');
});

test('network: working servers pass, a failing picture server is reported by name, nothing working is a warning not a failure', async () => {
    const dir = path.join(tmp, 'net');
    const ok = await check(dir, {
        fetchFn: fetchFor((url) => (url.includes('steamcommunity') ? { status: 200 } : url === SOURCES[0](730) ? { status: 200, body: jpeg() } : { status: 404 }))
    });
    assert.strictEqual(byName(ok, 'steamcommunity.com')[0].status, 'ok');
    const pics = byName(ok, 'Game pictures');
    assert.strictEqual(pics[0].status, 'ok');
    assert.match(pics[0].detail, /shared\.fastly\.steamstatic\.com gave a JPEG/);
    assert.ok(pics.some((p) => p.status === 'warn' && /cdn\.cloudflare\.steamstatic\.com: HTTP 404/.test(p.detail)));

    const down = await check(dir, { fetchFn: fetchFor(() => new Error('offline')) });
    assert.strictEqual(byName(down, 'steamcommunity.com')[0].status, 'fail');
    assert.strictEqual(byName(down, 'Game pictures')[0].status, 'warn');

    const html = await check(dir, { fetchFn: fetchFor((url) => (url.includes('steamcommunity') ? { status: 200 } : { status: 200, body: Buffer.from('<html>login</html>'.repeat(30)) })) });
    assert.match(byName(html, 'Game pictures')[0].detail, /not a JPEG/);
});

test('picture checks are skipped when artwork is switched off', async () => {
    const dir = path.join(tmp, 'noart');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ web: { artwork: false } }));
    const calls = [];
    const list = await check(dir, { fetchFn: fetchFor((url) => { calls.push(url); return { status: 200 }; }) });
    assert.deepStrictEqual(calls, ['https://steamcommunity.com/']);
    assert.match(byName(list, 'Game pictures')[0].detail, /off/);
});
