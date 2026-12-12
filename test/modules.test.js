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
const { loadModules } = require('../src/web/modules');
const { createWebServer } = require('../src/web/server');
const { validate } = require('../src/config');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-idle-modules-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

function makeModule(name, manifest, server) {
    const dir = path.join(tmp, name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'module.json'), JSON.stringify(manifest));
    fs.writeFileSync(path.join(dir, 'server.js'), server || `exports.create = ({ options }) => ({
        async handle({ method, route, body }) {
            if (route === 'boom') { const e = new Error('Nope.'); e.status = 409; throw e; }
            if (route === 'crash') throw new Error('x'.repeat(500));
            return { method, route, body, hello: options.hello || null };
        }
    });`);
    fs.writeFileSync(path.join(dir, 'view.js'), 'window.vsaCore.registerModule({ id: "demo", render(c) { c.textContent = "hi"; } });');
    return dir;
}

const quiet = { info() {}, warn() {} };

test('a good module loads; bad ones are skipped with a plain reason and never stop the others', () => {
    const good = makeModule('good', { id: 'demo', title: 'Demo', version: '1.0.0' });
    const noManifest = path.join(tmp, 'empty'); fs.mkdirSync(noManifest);
    const badId = makeModule('badid', { id: 'Bad Id', title: 'x' });
    const dup = makeModule('dup', { id: 'demo', title: 'Again' });
    const evil = makeModule('evil', { id: 'evil', title: 'x', entry: '../server.js' });
    const noCreate = makeModule('nocreate', { id: 'nocreate', title: 'x' }, 'exports.nothing = 1;');

    const { modules, problems } = loadModules([
        { path: good, options: { hello: 'there' } },
        { path: noManifest }, { path: 'relative/path' }, { path: badId }, { path: dup }, { path: evil }, { path: noCreate },
        { path: path.join(tmp, 'missing') }
    ], { verify: false, unsafeInProcessForTests: true, log: quiet, dataDir: tmp });

    assert.deepStrictEqual(modules.map((m) => m.id), ['demo']);
    assert.strictEqual(problems.length, 7);
    assert.ok(problems.some((p) => /absolute/.test(p)));
    assert.ok(problems.some((p) => /"id"/.test(p)));
    assert.ok(problems.some((p) => /already uses/.test(p)));
    assert.ok(problems.some((p) => /plain \.js file names/.test(p)));
    assert.ok(problems.some((p) => /export create/.test(p)));
});

test('config: "modules" must be a short list of objects with a path', () => {
    assert.deepStrictEqual(validate({}).modules, []);
    assert.deepStrictEqual(validate({ modules: [{ path: '/x/y' }] }).modules, [{ path: '/x/y', options: {} }]);
    for (const bad of ['a', [1], [{}], [{ path: '' }], new Array(require('../src/module-limits').MAX_MODULES + 1).fill({ path: '/x' })]) assert.throws(() => validate({ modules: bad }), /modules/);
});

async function panel(mods) {
    const TOKEN = 'c'.repeat(64);
    const p = createWebServer({ controller: { snapshot: () => ({ accounts: [] }), logs: () => [] }, token: TOKEN, modules: mods, port: 0, log: { warn() {} } });
    const addr = await p.listen();
    const call = (method, route, body, { auth = true, type = 'application/json' } = {}) => new Promise((resolve, reject) => {
        const headers = { Host: '127.0.0.1:' + addr.port, 'Content-Type': type };
        if (auth) headers.Authorization = 'Bearer ' + TOKEN;
        const req = http.request({ host: '127.0.0.1', port: addr.port, method, path: route, headers }, (res) => {
            let text = '';
            res.on('data', (d) => { text += d; });
            res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], text, json: () => JSON.parse(text) }));
        });
        req.on('error', reject);
        req.end(body === undefined ? undefined : JSON.stringify(body));
    });
    return { p, call };
}

test('web: module routes need a sign-in, POST needs JSON, errors are readable, the view script is served', async () => {
    const dir = makeModule('served', { id: 'demo', title: 'Demo', version: '1.0.0' });
    const { modules } = loadModules([{ path: dir, options: { hello: 'there' } }], { verify: false, unsafeInProcessForTests: true, log: quiet, dataDir: tmp });
    const { p, call } = await panel(modules);
    try {
        const list = await call('GET', '/api/modules');
        assert.deepStrictEqual(list.json().modules, [{ id: 'demo', title: 'Demo', version: '1.0.0', builtin: false }]);
        assert.strictEqual((await call('GET', '/api/modules', undefined, { auth: false })).status, 401);
        const NONCE = 'AbCdEfGhIjKlMnOpQrStUv';
        assert.strictEqual((await call('GET', '/modules/demo/frame?n=' + NONCE, undefined, { auth: false })).status, 401);
        // the old script route is gone: a module's script is never served to the panel page any more
        assert.strictEqual((await call('GET', '/modules/demo/view.js')).status, 404);

        const frame = await call('GET', '/modules/demo/frame?n=' + NONCE);
        assert.strictEqual(frame.status, 200);
        assert.match(frame.type, /text\/html/);
        assert.match(frame.text, /registerModule/);
        assert.strictEqual((await call('GET', '/modules/demo/frame')).status, 400);
        assert.strictEqual((await call('GET', '/modules/demo/frame?n=short')).status, 400);
        assert.strictEqual((await call('GET', '/modules/other/frame?n=' + NONCE)).status, 404);
        assert.strictEqual((await call('GET', '/modules/demo/server.js')).status, 404);

        const get = await call('GET', '/api/modules/demo/state');
        assert.deepStrictEqual(get.json(), { method: 'GET', route: 'state', body: {}, hello: 'there' });
        const post = await call('POST', '/api/modules/demo/set', { a: 1 });
        assert.strictEqual(post.json().body.a, 1);
        assert.strictEqual((await call('POST', '/api/modules/demo/set', { a: 1 }, { type: 'text/plain' })).status, 403);
        assert.strictEqual((await call('POST', '/api/modules/demo/set', undefined, { auth: false })).status, 401);
        assert.strictEqual((await call('PUT', '/api/modules/demo/set', {})).status, 405);
        assert.strictEqual((await call('GET', '/api/modules/nope/state')).status, 404);

        const boom = await call('GET', '/api/modules/demo/boom');
        assert.strictEqual(boom.status, 409);
        assert.strictEqual(boom.json().error, 'Nope.');
        const crash = await call('GET', '/api/modules/demo/crash');
        assert.strictEqual(crash.status, 500);
        assert.ok(crash.json().error.length <= 300);
    } finally { await p.close(); }
});
