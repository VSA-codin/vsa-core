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
const kit = require('../src/module-kit');

const ROOT = path.join(__dirname, '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-kitt-'));

test('the fictional core answers the three read-only capabilities with invented accounts and no real data', async () => {
    const c = kit.fictionalCore();
    const s = await c.capabilities.accountStatusRead.list();
    assert.strictEqual(s.length, 3); assert.ok(s.every((a) => /^[a-c]{16}$/.test(a.accountId) && /^Account \d$/.test(a.label)));
    assert.ok(!JSON.stringify(c).match(/7656119|token|cookie|password/i));
    assert.strictEqual((await c.capabilities.farmRead.list())[0].games[0].appid, 440);
    assert.strictEqual((await c.capabilities.statsRead.summary({ days: 7 })).days.length, 7);
    await assert.rejects(c.capabilities.statsRead.summary({ days: 0 }), (e) => e.status === 400);
    await assert.rejects(c.capabilities.network.request('news.app'), (e) => e.status === 503);
    assert.deepStrictEqual(await kit.fictionalCore({ fixtures: { 'news.app': { appnews: {} } } }).capabilities.network.request('news.app'), { appnews: {} });
});
test('scaffold writes a module that passes the checks and the run, and refuses bad ids and used folders', async () => {
    const d = path.join(tmp(), 'my-mod');
    assert.deepStrictEqual(kit.scaffold(d, 'my-mod'), ['module.json', 'server.js', 'view.js']);
    assert.throws(() => kit.scaffold(d, 'my-mod'), /not empty/);
    for (const id of ['A', 'x', '1abc', 'has space', '../x', 'a'.repeat(30)]) assert.throws(() => kit.scaffold(path.join(tmp(), 'z'), id), /id must be/);
    const dry = await kit.check(d, { shippedDir: path.join(ROOT, 'modules') });
    assert.strictEqual(dry.ok, true); assert.strictEqual(dry.steps.find((s) => /fictional core/.test(s.name)).status, 'NOT RUN');
    const ran = await kit.check(d, { run: true, shippedDir: path.join(ROOT, 'modules') });
    assert.strictEqual(ran.ok, true, JSON.stringify(ran.steps));
    assert.strictEqual(ran.steps.find((s) => /fictional core/.test(s.name)).status, 'PASS');
    assert.strictEqual(ran.steps[ran.steps.length - 1].status, 'NOT RUN'); assert.match(ran.steps[ran.steps.length - 1].name, /escape/);
    assert.deepStrictEqual(fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('vsa-kit-')), [], 'the kit leaves no temporary data folder');
});
test('a module that asks for something forbidden fails the scan and is never run', async () => {
    const d = path.join(tmp(), 'bad-mod'); kit.scaffold(d, 'bad-mod');
    const m = JSON.parse(fs.readFileSync(path.join(d, 'module.json'), 'utf8')); m.needs = ['tokens']; fs.writeFileSync(path.join(d, 'module.json'), JSON.stringify(m));
    fs.writeFileSync(path.join(d, 'server.js'), "require('fs').writeFileSync(require('os').tmpdir() + '/vsa-kit-ran-marker', 'x');\nmodule.exports = { create() { return { handle() {} }; } };\n");
    const r = await kit.check(d, { run: true });
    assert.strictEqual(r.ok, false); assert.strictEqual(r.steps.find((s) => /scan/.test(s.name)).status, 'FAIL');
    assert.strictEqual(r.steps.find((s) => /fictional core/.test(s.name)).status, 'NOT RUN');
    assert.ok(!fs.existsSync(path.join(os.tmpdir(), 'vsa-kit-ran-marker')), 'the blocked module must not be executed');
});
test('a broken or slow module fails the run with a short message; a non-JSON answer fails too; a shipped id clash is a conflict', async () => {
    const mk = (src, edit) => { const d = path.join(tmp(), 'x-mod'); kit.scaffold(d, 'x-mod'); fs.writeFileSync(path.join(d, 'server.js'), src); if (edit) { const m = JSON.parse(fs.readFileSync(path.join(d, 'module.json'), 'utf8')); edit(m); fs.writeFileSync(path.join(d, 'module.json'), JSON.stringify(m)); } return d; };
    const st = async (d, o) => (await kit.check(d, Object.assign({ run: true, timeoutMs: 300 }, o))).steps.find((s) => /fictional core/.test(s.name));
    assert.match((await st(mk("module.exports = { create() { throw new Error('boom'); } };"))).detail, /boom/);
    assert.match((await st(mk('module.exports = {};'))).detail, /export create/);
    assert.match((await st(mk("module.exports = { create() { return { handle: () => new Promise(() => {}) }; } };"))).detail, /no answer within/);
    const cyc = await st(mk("module.exports = { create() { return { handle: async () => ({ a: 1, fn: 1, n: NaN }) }; } };"));
    assert.strictEqual(cyc.status, 'FAIL');
    const clash = await kit.check(mk('module.exports = { create() { return { handle: async () => ({}) }; } };', (m) => { m.id = 'account-diary'; }), { shippedDir: path.join(ROOT, 'modules') });
    const c = clash.steps.find((s) => /conflicts/.test(s.name));
    assert.strictEqual(c.status, 'FAIL'); assert.match(c.detail, /duplicate-id/);
    const self = await kit.check(path.join(ROOT, 'modules', 'account-diary'), { shippedDir: path.join(ROOT, 'modules') });
    assert.strictEqual(self.steps.find((s) => /conflicts/.test(s.name)).status, 'PASS', 'a shipped module is not compared with itself');
});
