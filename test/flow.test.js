/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { classify, check, CLASSES, POLICY, SINKS, FLOW_EXEMPT } = require('../src/flow');
const { createRedactor } = require('../src/redact');
const { createBroker } = require('../src/network-broker');
const { permissionFlags } = require('../src/module-host');
const { loadModules } = require('../src/web/modules');
const fs = require('node:fs');
const path = require('node:path');
const { tmpDir } = require('./helpers-modules');

const root = tmpDir('vsa-flow-');
test.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

test('classes and policy: every class has a rule for each stage; secrets never leave', () => {
    assert.deepStrictEqual([...CLASSES], ['Public', 'Internal', 'Private', 'Sensitive', 'Secret']);
    for (const c of CLASSES) assert.deepStrictEqual(Object.keys(POLICY[c]).sort(), ['export', 'log', 'process', 'read', 'retention', 'transmit']);
    assert.strictEqual(SINKS.broker, 'Public');
    assert.ok(FLOW_EXEMPT.every((g) => ['sessions', 'twofa', 'profileNames'].includes(g)));
});

test('classify: public text stays public; ids, addresses, tokens and learned names are found', () => {
    const r = createRedactor();
    r.learn('mylogin42', 'account');
    r.learn('Pretty Name', 'name');
    assert.strictEqual(classify({ appid: 440, term: 'portal 2' }, r).class, 'Public');
    assert.strictEqual(classify('76561198000000001', r).class, 'Sensitive');
    assert.strictEqual(classify({ x: ['connect from 203.0.113.9'] }, r).class, 'Sensitive');
    assert.strictEqual(classify('search mylogin42 please', r).class, 'Sensitive');
    assert.strictEqual(classify('about Pretty Name', r).class, 'Private');
    assert.strictEqual(classify('Authorization: Bearer abcdefgh123456', r).class, 'Secret');
    assert.strictEqual(classify({ steamLoginSecure: 'x'.repeat(10) }, r).class, 'Public', 'a key name alone is not data');
    assert.strictEqual(classify({ a: 'steamLoginSecure=abc' }, r).class, 'Secret');
    assert.strictEqual(classify('a'.repeat(40), r).class, 'Secret', 'a long unbroken token');
    assert.strictEqual(classify('127.0.0.1', r).class, 'Public');
    assert.ok(!JSON.stringify(classify('76561198000000001', r)).includes('7656119'), 'the reasons never contain the data');
    assert.strictEqual(check('api', 'about Pretty Name', { redactor: r }).ok, true);
    assert.strictEqual(check('api', '76561198000000001', { redactor: r }).ok, false);
    assert.strictEqual(check('broker', 'about Pretty Name', { redactor: r }).ok, false);
    assert.throws(() => check('nowhere', 'x'), /Unknown sink/);
});

test('broker: a catalog parameter that carries account data is refused before any request', async () => {
    const calls = [];
    const broker = createBroker({ transport: async () => { calls.push(1); return { status: 200, headers: { 'content-type': 'application/json' }, body: '{"items":[]}' }; }, lookup: async () => [{ address: '93.184.216.34', family: 4 }] });
    const ask = (term) => broker.request({ moduleId: 'm', endpoint: 'store.search', params: { term, cc: 'us', l: 'english' }, allowed: ['store.search'] });
    await assert.rejects(ask('76561198000000001'), (e) => e.code === 'FLOW_BLOCKED' && e.status === 403);
    await assert.rejects(ask('Bearer abcdefgh123456'), (e) => e.code === 'FLOW_BLOCKED');
    assert.strictEqual(calls.length, 0);
    assert.strictEqual((await ask('portal 2')).status, 200);
    assert.strictEqual(calls.length, 1);
});

test('host: a capability answer that carries a real id is withheld from a module without the sessions capability', { skip: !permissionFlags() }, async () => {
    const dir = path.join(root, 'leaky');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'server.js'), `'use strict';\nexports.create = ({ farmRead }) => ({ async handle() { return farmRead.list(); } });\n`);
    fs.writeFileSync(path.join(dir, 'view.js'), '//');
    fs.writeFileSync(path.join(dir, 'module.json'), JSON.stringify({ id: 'leaky', title: 'Leaky', needs: ['farmRead'], sandbox: { read: [], write: [] } }));
    let answer = [{ label: 'al***', games: 3 }];
    const caps = () => ({ farmRead: { list: () => answer } });
    const warnings = [];
    const { modules } = loadModules([{ path: dir, options: {}, grant: ['farmRead'] }], { verify: false, log: { info() {}, warn: (m) => warnings.push(m) }, caps });
    const mod = modules[0];
    try {
        assert.deepStrictEqual(await mod.handle({ method: 'GET', route: 'x' }), [{ label: 'al***', games: 3 }]);
        answer = [{ label: 'al***', steamid: '76561198000000001' }];
        await assert.rejects(mod.handle({ method: 'GET', route: 'x' }), /withheld by the data-flow policy/);
        assert.ok(warnings.some((w) => /Sensitive/.test(w)) && !warnings.some((w) => /7656119/.test(w)), 'the log names the class, not the data');
    } finally { mod.stop(); }
});
