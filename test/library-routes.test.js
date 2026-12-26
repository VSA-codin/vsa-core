/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { createWebServer } = require('../src/web/server');
const { createControlApi } = require('../src/control-plane');
const { permissionFor, can } = require('../src/web/roles');
const LM = require('../src/library-meta');

function engine() {
    const meta = LM.createLibraryMeta();
    const games = [{ appid: 10, name: 'Alpha' }, { appid: 20, name: 'Beta' }];
    const as400 = (fn) => (...a) => { try { return fn(...a); } catch (e) { if (e instanceof RangeError) e.status = 400; throw e; } };
    const raw = {
        snapshot: () => ({ accounts: [{ id: 0, label: 'al***ce', status: 'online' }] }),
        libraryMeta: () => meta.get(),
        libraryMetaOp: as400((b) => ({ result: b.op === 'favorite' ? meta.setFavorite(b.appids, b.on === true) : meta.addTag(b.appids, b.tag), meta: meta.get() })),
        libraryView: as400((id, f) => (id === 0 ? { total: 2, games: LM.applyFilter(games, f || {}, { favorites: meta.get().favorites, tags: meta.get().tags }) } : null)),
        libraryExport: as400((id, fmt) => (id === 0 ? LM.exportGames(games, fmt) : null)),
        copySelection: as400((a, b) => { if (a === b) throw new RangeError('choose two different accounts'); return { copied: 1, skipped: 0 }; })
    };
    return raw;
}

test('roles: reading is allowed to a reader, changes need operate', () => {
    assert.strictEqual(permissionFor('GET', '/api/library-meta'), 'read');
    assert.strictEqual(permissionFor('GET', '/api/accounts/0/library-export/csv'), 'read');
    assert.strictEqual(permissionFor('POST', '/api/library-meta'), 'operate');
    assert.strictEqual(permissionFor('POST', '/api/library-view'), 'operate');
    assert.strictEqual(permissionFor('POST', '/api/accounts/copy-selection'), 'operate');
    assert.strictEqual(permissionFor('GET', '/api/accounts/0/library-export/xml'), 'owner');
    assert.strictEqual(can('viewer', 'operate'), false);
});

test('panel routes: favorites, tags, filtered view, export download, copy selection, bad input is a 400', async () => {
    const TOKEN = 'c'.repeat(32);
    const p = createWebServer({ controller: createControlApi(engine()), token: TOKEN, port: 0, log: { info() {}, warn() {} } });
    const addr = await p.listen();
    const call = (method, route, headers = {}, body) => new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port: addr.port, method, path: route, headers: Object.assign({ Host: '127.0.0.1:' + addr.port }, headers) }, (res) => { let t = ''; res.on('data', (d) => { t += d; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: t })); });
        req.on('error', reject); req.end(body === undefined ? undefined : JSON.stringify(body));
    });
    try {
        assert.strictEqual((await call('GET', '/api/library-meta')).status, 401);
        const json = { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:' + addr.port };
        const login = await call('POST', '/api/login', json, { token: TOKEN });
        const h = Object.assign({ Cookie: login.headers['set-cookie'][0].split(';')[0] }, json);
        const r1 = await call('POST', '/api/library-meta', h, { op: 'favorite', appids: [10], on: true }); assert.strictEqual(r1.status, 200, r1.text);
        assert.deepStrictEqual(JSON.parse((await call('GET', '/api/library-meta', h)).text).favorites, [10]);
        assert.strictEqual((await call('POST', '/api/library-meta', h, { op: 'addTag', appids: [10], tag: 'Chill' })).status, 200);
        assert.strictEqual((await call('POST', '/api/library-meta', h, { op: 'addTag', appids: [10], tag: '<x>' })).status, 400);
        const v = JSON.parse((await call('POST', '/api/library-view', h, { id: 0, filter: { favorite: true } })).text);
        assert.deepStrictEqual(v.games.map((g) => g.appid), [10]);
        assert.strictEqual((await call('POST', '/api/library-view', h, { id: 5 })).status, 404);
        const exp = await call('GET', '/api/accounts/0/library-export/csv', h);
        assert.strictEqual(exp.status, 200); assert.match(exp.headers['content-disposition'], /games\.csv/); assert.match(exp.text, /^appid,name\n10,Alpha/);
        assert.strictEqual((await call('GET', '/api/accounts/9/library-export/csv', h)).status, 404);
        assert.strictEqual((await call('POST', '/api/accounts/copy-selection', h, { from: 0, to: 0 })).status, 400);
        assert.strictEqual((await call('POST', '/api/library-meta', { Cookie: h.Cookie }, { op: 'favorite', appids: [1], on: true })).status, 403);
    } finally { await p.close(); }
});
