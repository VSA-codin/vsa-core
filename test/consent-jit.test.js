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
const { createConsentLog } = require('../src/consent');
const { createJit } = require('../src/jit');
const { createModuleStore } = require('../src/module-store');
const { scanModule } = require('../src/module-scan');
const { permissionFlags } = require('../src/module-host');
const { loadModules } = require('../src/web/modules');
const { tmpDir, makeModule: makeFolder } = require('./helpers-modules');

const root = tmpDir('vsa-consent-');
test.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

const report = (over = {}) => Object.assign({ title: 'T', version: '1.0.0', hash: 'a'.repeat(64), files: 2, needs: ['farmRead'], network: [], verdict: 'clear', scanner: 1 }, over);

test('consent receipts: a chain that detects a changed or removed receipt', () => {
    const dir = fs.mkdtempSync(path.join(root, 'c-'));
    const log = createConsentLog({ dir, coreVersion: '9.9.9', user: () => 'denis' });
    const a = log.record({ id: 'one', report: report(), manifest: { author: 'Someone', privacy: { reads: ['farm list'], sends: [], stores: [], policy: 'none' } }, granted: ['farmRead'], kind: 'add' });
    log.record({ id: 'one', report: report({ hash: 'b'.repeat(64) }), granted: ['farmRead'], kind: 'approve' });
    log.record({ id: 'two', report: report(), granted: [], kind: 'add' });
    assert.strictEqual(a.approvedBy.osUser, 'denis');
    assert.strictEqual(a.declared.author, 'Someone');
    assert.strictEqual(a.signature, null, 'no signature is claimed');
    assert.deepStrictEqual(log.verify(), { ok: true, count: 3, problems: [] });
    assert.strictEqual(log.list('one').length, 2);

    const lines = fs.readFileSync(log.file, 'utf8').trim().split('\n');
    // a changed receipt
    fs.writeFileSync(log.file, [lines[0].replace('farmRead', 'sessions'), lines[1], lines[2]].join('\n') + '\n');
    assert.strictEqual(log.verify().ok, false);
    // a removed receipt in the middle
    fs.writeFileSync(log.file, [lines[0], lines[2]].join('\n') + '\n');
    assert.match(log.verify().problems.join(' '), /does not follow|number/);
    // a damaged line
    fs.writeFileSync(log.file, lines[0] + '\n{broken\n');
    assert.strictEqual(log.verify().ok, false);
});

test('consent receipts: what changed since the last approval', () => {
    const dir = fs.mkdtempSync(path.join(root, 'c-'));
    const log = createConsentLog({ dir });
    assert.deepStrictEqual(log.changes('x', report(), []), ['no receipt exists']);
    log.record({ id: 'x', report: report(), granted: ['farmRead'] });
    assert.deepStrictEqual(log.changes('x', report(), ['farmRead']), []);
    const c = log.changes('x', report({ hash: 'c'.repeat(64), network: ['example.org'] }), ['farmRead', 'statsRead']);
    assert.strictEqual(c.length, 3);
});

test('module store: installing writes a receipt; a wider grant than approved is refused until approved again', () => {
    const dir = fs.mkdtempSync(path.join(root, 's-'));
    const consent = createConsentLog({ dir, coreVersion: '1.0.0' });
    const store = createModuleStore({ dir, consent });
    const folder = makeFolder(root, 'widgety', { manifest: { needs: ['farmRead', 'statsRead'], author: 'Me' } });
    const done = store.install(folder, { grant: ['farmRead'] });
    assert.strictEqual(consent.list('widgety').length, 1);
    assert.deepStrictEqual(consent.latest('widgety').capabilities.granted, ['farmRead']);
    assert.strictEqual(consent.latest('widgety').declared.author, 'Me');
    assert.strictEqual(store.check('widgety', done.report, ['farmRead']), null);
    assert.strictEqual(store.check('widgety', done.report, []), null);
    assert.match(store.check('widgety', done.report, ['farmRead', 'statsRead']), /wider than the ones you approved/);
    // narrowing needs no new approval and keeps the approved files
    assert.deepStrictEqual(store.narrowGrant('widgety', []), []);
    assert.strictEqual(store.approval('widgety').hash, done.report.hash);
    assert.strictEqual(consent.latest('widgety').kind, 'revoke');
    assert.strictEqual(consent.verify().ok, true);
});

test('JIT: single use, bound to module, operation and account, expires, cancelled by revocation', () => {
    let t = 1000;
    const jit = createJit({ now: () => t, ttlMs: 5000 });
    assert.strictEqual(jit.issue({ module: 'twofa', op: 'twofa.nothing', account: 'a' }), null, 'only known operations');
    assert.strictEqual(jit.issue({ module: 'Bad Name', op: 'twofa.code', account: 'a' }), null);
    const g = jit.issue({ module: 'twofa', op: 'twofa.code', account: 'a1' });
    assert.ok(g && g.id.length === 24);
    assert.strictEqual(jit.consume({ module: 'twofa', op: 'twofa.code', account: 'other' }), false);
    assert.strictEqual(jit.consume({ module: 'other', op: 'twofa.code', account: 'a1' }), false);
    assert.strictEqual(jit.consume({ module: 'twofa', op: 'twofa.begin', account: 'a1' }), false);
    assert.strictEqual(jit.consume({ module: 'twofa', op: 'twofa.code', account: 'a1' }), true);
    assert.strictEqual(jit.consume({ module: 'twofa', op: 'twofa.code', account: 'a1' }), false, 'used up');
    jit.issue({ module: 'twofa', op: 'twofa.code', account: 'a1' });
    t += 6000;
    assert.strictEqual(jit.consume({ module: 'twofa', op: 'twofa.code', account: 'a1' }), false, 'expired');
    jit.issue({ module: 'twofa', op: 'twofa.begin', account: 'a1' });
    assert.strictEqual(jit.revokeModule('twofa'), 1);
    assert.strictEqual(jit.active(), 0);
});

const SERVER = `'use strict';
exports.create = ({ twofa }) => ({ async handle({ route, body }) { if (route === 'code') return twofa.code(body.id); return { route }; } });
`;

test('host: a sensitive operation without the panel user\'s consent is refused; one consent works once', { skip: !permissionFlags() }, async () => {
    const dir = path.join(root, 'probe');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'server.js'), SERVER);
    fs.writeFileSync(path.join(dir, 'view.js'), '//');
    fs.writeFileSync(path.join(dir, 'module.json'), JSON.stringify({ id: 'probe', title: 'Probe', needs: ['twofa'], sandbox: { read: [], write: [] } }));
    const jit = createJit();
    let calls = 0;
    const caps = () => ({ twofa: { code: (id) => { calls++; return { code: 'XXXXX', id }; } } });
    const { modules } = loadModules([{ path: dir, options: {}, grant: ['twofa'] }], { verify: false, log: { info() {}, warn() {} }, caps, jit });
    const mod = modules[0];
    try {
        await assert.rejects(mod.handle({ method: 'POST', route: 'code', body: { id: 'h1' } }), /needs your confirmation/);
        assert.strictEqual(calls, 0, 'the operation did not run');
        jit.issue({ module: 'probe', op: 'twofa.code', account: 'h1' });
        assert.strictEqual((await mod.handle({ method: 'POST', route: 'code', body: { id: 'h1' } })).code, 'XXXXX');
        await assert.rejects(mod.handle({ method: 'POST', route: 'code', body: { id: 'h1' } }), /needs your confirmation/);
        assert.strictEqual(calls, 1);

        // instant revocation: staged report, later calls refused, process ended
        jit.issue({ module: 'probe', op: 'twofa.code', account: 'h1' });
        const r = await mod.revoke({ stop: true });
        assert.deepStrictEqual(r.withdrawn, ['twofa']);
        assert.strictEqual(r.nextCallsBlocked, true);
        assert.strictEqual(r.consentsCancelled, 1);
        assert.strictEqual(r.processEnded, true);
        assert.strictEqual(r.noActiveAccess, true);
        await assert.rejects(mod.handle({ method: 'POST', route: 'code', body: { id: 'h1' } }), /stopped|not reachable/);
        assert.strictEqual(calls, 1);
    } finally { mod.stop(); }
});

test('revocation of one capability keeps the module but reports that access remains', { skip: !permissionFlags() }, async () => {
    const dir = path.join(root, 'two-caps');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'server.js'), `'use strict';\nexports.create = ({ farmRead, statsRead }) => ({ async handle({ route }) { return route === 'farm' ? farmRead.list() : statsRead.summary(); } });\n`);
    fs.writeFileSync(path.join(dir, 'view.js'), '//');
    fs.writeFileSync(path.join(dir, 'module.json'), JSON.stringify({ id: 'twocaps', title: 'Two', needs: ['farmRead', 'statsRead'], sandbox: { read: [], write: [] } }));
    const caps = () => ({ farmRead: { list: () => [1] }, statsRead: { summary: () => ({ n: 2 }) } });
    const { modules } = loadModules([{ path: dir, options: {}, grant: ['farmRead', 'statsRead'] }], { verify: false, log: { info() {}, warn() {} }, caps });
    const mod = modules[0];
    try {
        assert.deepStrictEqual(await mod.handle({ method: 'GET', route: 'farm' }), [1]);
        const r = await mod.revoke({ capabilities: ['farmRead'] });
        assert.deepStrictEqual(r.remainingGrants, ['statsRead']);
        assert.strictEqual(r.noActiveAccess, false, 'one capability is still granted: no "all clear"');
        assert.strictEqual(r.processEnded, false);
        await assert.rejects(mod.handle({ method: 'GET', route: 'farm' }), /not granted|farmRead/);
        assert.deepStrictEqual(await mod.handle({ method: 'GET', route: 'stats' }), { n: 2 });
    } finally { mod.stop(); }
});

test('panel server: a click on a sensitive route issues one consent for that account; revoke route reports the stages', async () => {
    const http = require('node:http');
    const { createWebServer } = require('../src/web/server');
    const jit = createJit();
    const seen = [];
    const mod = {
        id: 'twofa', title: 'Two FA', version: '1', viewPath: '/dev/null', stop() {},
        async handle({ route, body }) { seen.push([route, jit.consume({ module: 'twofa', op: 'twofa.' + route, account: body.id }), jit.consume({ module: 'twofa', op: 'twofa.' + route, account: body.id })]); return { ok: true }; },
        async revoke(o) { return { withdrawn: ['twofa'], nextCallsBlocked: true, consentsCancelled: 0, processEnded: true, noActiveAccess: true, asked: o }; }
    };
    const TOKEN = 'f'.repeat(64);
    const p = createWebServer({ controller: { snapshot: () => ({ accounts: [] }), logs: () => [] }, token: TOKEN, port: 0, modules: [mod], jit, log: { info() {}, warn() {} } });
    const addr = await p.listen();
    const call = (method, route, body) => new Promise((resolve, reject) => {
        const data = body ? JSON.stringify(body) : null;
        const req = http.request({ host: '127.0.0.1', port: addr.port, method, path: route, headers: Object.assign({ Host: '127.0.0.1:' + addr.port, Authorization: 'Bearer ' + TOKEN }, data ? { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:' + addr.port } : {}) }, (res) => {
            let text = ''; res.on('data', (d) => { text += d; }); res.on('end', () => resolve({ status: res.statusCode, json: () => JSON.parse(text) }));
        });
        req.on('error', reject);
        req.end(data);
    });
    try {
        assert.strictEqual((await call('POST', '/api/modules/twofa/code', { id: 'h1' })).status, 200);
        assert.deepStrictEqual(seen[0], ['code', true, false], 'one consent, used once');
        await call('POST', '/api/modules/twofa/state', { id: 'h1' });
        assert.deepStrictEqual(seen[1].slice(1), [false, false], 'a route that is not sensitive issues nothing');
        assert.strictEqual(jit.active(), 0, 'nothing is left over after the request');
        const r = await call('POST', '/api/modules/twofa/revoke', { stop: true });
        assert.strictEqual(r.status, 200);
        assert.strictEqual(r.json().noActiveAccess, true);
        assert.strictEqual(r.json().asked.stop, true);
    } finally { await p.close(); }
});
