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
const EventEmitter = require('node:events');
const { Idler } = require('../src/idler');

const PUBLIC = path.join(__dirname, '..', 'src', 'web', 'public');
const read = (f) => fs.readFileSync(path.join(PUBLIC, f), 'utf8');

// The server sends "style-src 'self'; script-src 'self'": inline styles and scripts are blocked,
// so the page must not depend on them (it would look broken, as a CSP test in a browser shows).
test('panel files work under the strict Content-Security-Policy', () => {
    const html = read('index.html');
    const js = read('app.js');
    assert.ok(!/\sstyle\s*=/.test(html), 'no style attributes in the HTML');
    assert.ok(!/<style[\s>]/i.test(html), 'no <style> blocks');
    assert.ok(!/<script(?![^>]*\ssrc=)[^>]*>/i.test(html), 'no inline scripts');
    assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');
    assert.ok(!/setAttribute\(\s*['"]style['"]/.test(js), 'styles are set through the style object only');
    assert.ok(!/@import|url\(\s*['"]?https?:/i.test(read('style.css')), 'the stylesheet loads nothing else');
});

test('every id the script looks up exists in the page', () => {
    const html = read('index.html');
    const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
    const js = read('app.js');
    for (const m of js.matchAll(/\$\('([^']+)'\)/g)) assert.ok(ids.has(m[1]), 'missing #' + m[1]);
    for (const m of js.matchAll(/\$\('view-' \+/g)) void m;
    ['overview', 'games', 'farming', 'log'].forEach((v) => assert.ok(ids.has('view-' + v), 'missing view ' + v));
});

// ---- the rotation timestamp the panel counts down to ----

function harness() {
    const client = new EventEmitter();
    client.picsCache = { apps: { 1: { appinfo: { common: { type: 'game', name: 'A' } } }, 2: { appinfo: { common: { type: 'game', name: 'B' } } } } };
    client.getOwnedApps = () => [1, 2];
    client.gamesPlayed = () => {};
    client.setPersona = () => {};
    client.logOn = () => {};
    client.logOff = () => {};
    const states = {};
    const timers = { setTimeout: (fn, ms) => ({ fn, ms }), clearTimeout: () => {} };
    const idler = new Idler({
        account: 'acc', client, enums: { EPersonaState: { Invisible: 7 }, EResult: {} },
        config: { persona: 'invisible', idle: { mode: 'all', selectedApps: [], batchSize: 1, rotateHours: 6, excludeApps: [] }, farm: { enabled: false } },
        store: { getState: (a) => states[a] || null, setState: (a, s) => { states[a] = s; }, setToken() {} },
        getToken: () => 'T', log: { info() {}, warn() {}, error() {} }, now: () => 9000, timers
    });
    return { client, idler };
}

test('snapshot tells when the next rotation happens, and forgets it when paused', () => {
    const h = harness();
    assert.strictEqual(h.idler.snapshot().nextPlanAt, null);
    h.idler.start();
    h.client.emit('ownershipCached');
    assert.strictEqual(h.idler.snapshot().nextPlanAt, 9000 + 6 * 3600 * 1000);
    h.idler.pause();
    assert.strictEqual(h.idler.snapshot().nextPlanAt, null);
});

// ---- the tab icon ----

const http = require('node:http');
const os = require('node:os');
const { createWebServer } = require('../src/web/server');

async function iconRequest(iconDir, headers = {}) {
    const p = createWebServer({ controller: { snapshot: () => ({}), logs: () => [] }, token: 'c'.repeat(64), port: 0, iconDir, log: { warn() {} } });
    const addr = await p.listen();
    try {
        return await new Promise((resolve, reject) => {
            http.get({ host: '127.0.0.1', port: addr.port, path: '/icon', headers: Object.assign({ Host: '127.0.0.1:' + addr.port }, headers) }, (res) => {
                const chunks = [];
                res.on('data', (d) => chunks.push(d));
                res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], body: Buffer.concat(chunks) }));
            }).on('error', reject);
        });
    } finally { await p.close(); }
}

test('tab icon: built-in mark by default, your own image when one is in the data folder, junk is ignored', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-idle-icon-'));
    try {
        const plain = await iconRequest(dir);
        assert.strictEqual(plain.status, 200, 'no sign-in needed: the login page shows the icon too');
        assert.strictEqual(plain.type, 'image/svg+xml');

        const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
        fs.writeFileSync(path.join(dir, 'icon.png'), png);
        const own = await iconRequest(dir);
        assert.strictEqual(own.type, 'image/png');
        assert.deepStrictEqual(own.body, png);

        fs.writeFileSync(path.join(dir, 'icon.png'), 'this is not an image '.repeat(10));
        assert.strictEqual((await iconRequest(dir)).type, 'image/svg+xml', 'a text file named icon.png is not served');

        fs.writeFileSync(path.join(dir, 'icon.png'), Buffer.concat([png, Buffer.alloc(600 * 1024)]));
        assert.strictEqual((await iconRequest(dir)).type, 'image/svg+xml', 'a huge file is not served');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
