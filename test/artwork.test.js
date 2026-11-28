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
const { createArtwork, isJpeg, validAppId, SOURCES } = require('../src/artwork');
const { createWebServer } = require('../src/web/server');
const { createStore } = require('../src/store');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-idle-art-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const jpeg = (n = 1000) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(n, 7)]);

function fakeFetch(handler, calls = []) {
    return async (url, options) => {
        calls.push({ url, options });
        const r = handler(url, calls.length);
        if (r instanceof Error) throw r;
        const body = r.body || Buffer.alloc(0);
        return {
            status: r.status,
            headers: { get: (k) => (r.headers || {})[k.toLowerCase()] || null },
            arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength)
        };
    };
}

test('app IDs are checked before anything is fetched', async () => {
    const calls = [];
    const art = createArtwork({ dir: path.join(tmp, 'a'), fetchFn: fakeFetch(() => ({ status: 200, body: jpeg() }), calls) });
    for (const bad of [0, -5, 1.5, NaN, '730', null, 2147483648, Infinity]) assert.strictEqual(await art.get(bad), null);
    assert.strictEqual(calls.length, 0);
    assert.ok(validAppId(730) && !validAppId(0));
});

test('downloads once, keeps the image in a private folder and serves it from the cache after that', async () => {
    const dir = path.join(tmp, 'b');
    const calls = [];
    const art = createArtwork({ dir, fetchFn: fakeFetch(() => ({ status: 200, body: jpeg(), headers: { 'content-length': '1004' } }), calls) });

    const first = await art.get(730);
    assert.ok(isJpeg(first));
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].url, SOURCES[0](730));
    assert.ok(/^https:\/\/(shared\.fastly|cdn\.cloudflare)\.steamstatic\.com\//.test(calls[0].url));

    const again = await createArtwork({ dir, fetchFn: fakeFetch(() => { throw new Error('must not fetch'); }) }).get(730);
    assert.deepStrictEqual(again, first);

    if (process.platform !== 'win32') {
        assert.strictEqual(fs.statSync(dir).mode & 0o777, 0o700);
        assert.strictEqual(fs.statSync(path.join(dir, '730.jpg')).mode & 0o777, 0o600);
    }
    assert.deepStrictEqual(fs.readdirSync(dir), ['730.jpg'], 'no temp files left');
});

test('requests carry no cookies, tokens or referrer and do not follow redirects', async () => {
    const calls = [];
    const art = createArtwork({ dir: path.join(tmp, 'c'), fetchFn: fakeFetch(() => ({ status: 200, body: jpeg() }), calls) });
    await art.get(10);
    const { options } = calls[0];
    assert.strictEqual(options.redirect, 'manual');
    const names = Object.keys(options.headers).map((h) => h.toLowerCase());
    assert.deepStrictEqual(names.sort(), ['accept', 'user-agent']);
});

test('tries the second address when the first has no image', async () => {
    const calls = [];
    const art = createArtwork({ dir: path.join(tmp, 'd'), fetchFn: fakeFetch((url) => (url === SOURCES[0](5) ? { status: 404 } : { status: 200, body: jpeg() }), calls) });
    assert.ok(isJpeg(await art.get(5)));
    assert.deepStrictEqual(calls.map((c) => c.url), [SOURCES[0](5), SOURCES[1](5)]);
});

test('rejects redirects, non-images, oversized files and network errors, and remembers the miss for a while', async () => {
    let t = 1000;
    const calls = [];
    const responses = [
        { status: 302, headers: { location: 'https://evil.example/x.jpg' } },
        { status: 200, body: Buffer.from('<html>not an image</html>'.repeat(20)) },
        { status: 200, body: jpeg(), headers: { 'content-length': '999999' } },
        new Error('offline'),
        { status: 200, body: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(500 * 1024)]) }
    ];
    let i = 0;
    const art = createArtwork({ dir: path.join(tmp, 'e'), now: () => t, fetchFn: fakeFetch(() => responses[Math.min(i++, responses.length - 1)], calls) });

    assert.strictEqual(await art.get(77), null);
    const asked = calls.length;
    assert.strictEqual(await art.get(77), null);
    assert.strictEqual(calls.length, asked, 'a recent miss is not retried');

    t += 7 * 3600 * 1000;
    assert.strictEqual(await art.get(77), null);
    assert.ok(calls.length > asked, 'retried after the miss expired');
    assert.ok(!fs.existsSync(path.join(tmp, 'e', '77.jpg')));
});

test('a broken cache file is ignored and replaced', async () => {
    const dir = path.join(tmp, 'f');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '9.jpg'), 'junk');
    const art = createArtwork({ dir, fetchFn: fakeFetch(() => ({ status: 200, body: jpeg() })) });
    assert.ok(isJpeg(await art.get(9)));
    assert.ok(isJpeg(fs.readFileSync(path.join(dir, '9.jpg'))));
});

test('at most four downloads run at once and the same game is fetched only once', async () => {
    let running = 0;
    let peak = 0;
    const calls = [];
    const fetchFn = async (url) => {
        calls.push(url);
        running++; peak = Math.max(peak, running);
        await new Promise((r) => setTimeout(r, 15));
        running--;
        const body = jpeg();
        return { status: 200, headers: { get: () => null }, arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) };
    };
    const art = createArtwork({ dir: path.join(tmp, 'g'), fetchFn });
    const ids = Array.from({ length: 12 }, (_, i) => 100 + i);
    await Promise.all([...ids, ...ids].map((id) => art.get(id)));
    assert.ok(peak <= 4, 'peak was ' + peak);
    assert.strictEqual(calls.length, 12);
});

test('purge removes the cached images too', () => {
    const dir = path.join(tmp, 'store');
    const store = createStore(dir);
    fs.mkdirSync(path.join(dir, 'artwork'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'artwork', '1.jpg'), jpeg());
    store.purge();
    assert.ok(!fs.existsSync(path.join(dir, 'artwork')));
});

// ---- the route ----

async function panel(controller) {
    const p = createWebServer({ controller, token: 'e'.repeat(64), port: 0, log: { warn() {} } });
    const addr = await p.listen();
    const get = (route, auth = true) => new Promise((resolve, reject) => {
        const headers = { Host: '127.0.0.1:' + addr.port };
        if (auth) headers.Authorization = 'Bearer ' + 'e'.repeat(64);
        http.get({ host: '127.0.0.1', port: addr.port, path: route, headers }, (res) => {
            const chunks = [];
            res.on('data', (d) => chunks.push(d));
            res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], cache: res.headers['cache-control'], body: Buffer.concat(chunks) }));
        }).on('error', reject);
    });
    return { p, get };
}

test('web: /api/art serves the image to a signed-in panel only, and 404s when there is none or art is off', async () => {
    const image = jpeg();
    const { p, get } = await panel({ snapshot: () => ({}), logs: () => [], art: async (id) => (id === 730 ? image : null) });
    try {
        const ok = await get('/api/art/730');
        assert.strictEqual(ok.status, 200);
        assert.strictEqual(ok.type, 'image/jpeg');
        assert.match(ok.cache, /private/);
        assert.deepStrictEqual(ok.body, image);
        assert.strictEqual((await get('/api/art/731')).status, 404);
        assert.strictEqual((await get('/api/art/730', false)).status, 401);
        assert.strictEqual((await get('/api/art/abc')).status, 404);
        assert.strictEqual((await get('/api/art/99999999999')).status, 404);
    } finally { await p.close(); }

    const off = await panel({ snapshot: () => ({}), logs: () => [], art: null });
    try { assert.strictEqual((await off.get('/api/art/730')).status, 404); } finally { await off.p.close(); }
});
