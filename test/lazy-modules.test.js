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
const { startModule, permissionFlags } = require('../src/module-host');
const { loadModules } = require('../src/web/modules');

const SUPPORTED = Boolean(permissionFlags());
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-lazy-'));
const hosts = [];
test.after(() => { hosts.forEach((h) => h.stop()); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

function makeModule(id, server) {
    const dir = fs.mkdtempSync(path.join(tmp, 'm-'));
    fs.writeFileSync(path.join(dir, 'server.js'), server);
    fs.writeFileSync(path.join(dir, 'view.js'), '//');
    fs.writeFileSync(path.join(dir, 'module.json'), JSON.stringify({ id, title: id, needs: [], sandbox: { read: [], write: [] } }));
    return dir;
}
const PLAIN = "'use strict';\nexports.create = () => ({ async handle() { return { pid: process.pid }; } });\n";
const WITH_TIMER = "'use strict';\nexports.create = () => { const t = setInterval(() => {}, 60000); t.unref(); return { async handle() { return { pid: process.pid }; } }; };\n";
const log = { info() {}, warn() {} };

function counting() {
    const real = require('node:child_process').spawn;
    const state = { spawns: 0 };
    state.fn = (...a) => { state.spawns++; return real(...a); };
    return state;
}

test('lazy: the process starts at the first request, not before', { skip: !SUPPORTED }, async () => {
    const dir = makeModule('lazy-a', PLAIN);
    const c = counting();
    const host = startModule({ id: 'lazy-a', dir, entryFile: 'server.js', lazy: true, spawnFn: c.fn, log, dataRoot: dir, grants: [], caps: {} });
    hosts.push(host);
    await new Promise((r) => setTimeout(r, 300));
    assert.strictEqual(c.spawns, 0, 'nothing started yet');
    assert.strictEqual(host.metrics(), null);
    const r = await host.handle({ method: 'GET', route: 'x', body: {} });
    assert.ok(Number.isInteger(r.pid));
    assert.strictEqual(c.spawns, 1);
});

test('not lazy (the default): the process starts at once', { skip: !SUPPORTED }, async () => {
    const dir = makeModule('eager-a', PLAIN);
    const c = counting();
    const host = startModule({ id: 'eager-a', dir, entryFile: 'server.js', spawnFn: c.fn, log, dataRoot: dir, grants: [], caps: {} });
    hosts.push(host);
    assert.strictEqual(c.spawns, 1);
});

test('lazy: after the idle time the process is ended without a crash report, and the next request starts a new one', { skip: !SUPPORTED }, async () => {
    const dir = makeModule('lazy-b', PLAIN);
    const c = counting();
    const warnings = [];
    const published = [];
    const host = startModule({ id: 'lazy-b', dir, entryFile: 'server.js', lazy: true, idleStopMs: 400, spawnFn: c.fn, log: { info() {}, warn: (m) => warnings.push(m) }, dataRoot: dir, grants: [], caps: {}, events: { publish: (n) => published.push(n) } });
    hosts.push(host);
    const first = await host.handle({ method: 'GET', route: 'x', body: {} });
    await new Promise((r) => setTimeout(r, 1800));
    assert.strictEqual(host.metrics(), null, 'ended after the idle time');
    const second = await host.handle({ method: 'GET', route: 'x', body: {} });
    assert.notStrictEqual(second.pid, first.pid, 'a new process');
    assert.strictEqual(c.spawns, 2);
    assert.deepStrictEqual(warnings.filter((w) => /stopped \(/.test(w)), [], 'an idle stop is not reported as a crash');
    assert.deepStrictEqual(published, [], 'no module.crashed event');
});

test('loadModules: a module with a timer of its own keeps running even when lazy start is on', { skip: !SUPPORTED }, async () => {
    const quiet = makeModule('quiet-m', PLAIN);
    const busy = makeModule('busy-m', WITH_TIMER);
    const { modules } = loadModules([{ path: quiet, options: {} }, { path: busy, options: {} }], { verify: false, log, lazy: true });
    try {
        assert.strictEqual(modules.length, 2);
        const by = Object.fromEntries(modules.map((m) => [m.id, m]));
        assert.ok(by['busy-m'], 'loaded');
        await new Promise((r) => setTimeout(r, 1200));
        const stats = (m) => (m.metrics ? m.metrics() : undefined);
        assert.ok(stats(by['busy-m']) !== null, 'the module with a timer runs from the start');
        assert.strictEqual(stats(by['quiet-m']), null, 'the quiet one waits for its first request');
    } finally { modules.forEach((m) => m.stop && m.stop()); }
});

test('config: "lazyModules" is off unless set and must be true or false', () => {
    const { validate } = require('../src/config');
    assert.strictEqual(validate({ accounts: [] }).lazyModules, false);
    assert.strictEqual(validate({ accounts: [], lazyModules: true }).lazyModules, true);
    assert.throws(() => validate({ accounts: [], lazyModules: 'yes' }), /lazyModules/);
});
