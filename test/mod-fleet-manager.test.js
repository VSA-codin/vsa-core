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
const { create } = require('../modules/fleet-manager/server');
const F = require('../modules/fleet-manager/fleet');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-fleet-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const T0 = Date.parse('2026-12-05T12:00:00Z');
function harness(dir = fs.mkdtempSync(path.join(tmp, 'd-'))) {
    const mod = create({ moduleData: dir, deps: { now: () => T0 } });
    return { mod, dir, post: (route, body) => mod.handle({ method: 'POST', route, body }), get: (route) => mod.handle({ method: 'GET', route }) };
}
const snap = (o = {}) => JSON.stringify(Object.assign({ version: '0.98.0', modules: [{ id: 'game-hub', enabled: true, version: '1.0.0' }, { id: 'badge-planner', enabled: false, version: '1.0.0' }], settings: { 'farm.maxGames': 20, theme: 'dark' } }, o));

test('a device needs a name, a role and a real version/date; names are unique; a secret-looking note is refused', async () => {
    const h = harness(); const r = await h.post('save', { name: 'VPS', role: 'vps', version: '0.97.1', lastSeen: '2026-12-05' });
    assert.strictEqual(r.device.version, '0.97.1'); assert.strictEqual(r.device.hasKey, false);
    for (const bad of [{ name: '', role: 'vps' }, { name: 'x', role: 'laptop' }, { name: 'x', role: 'vps', version: '1.2' }, { name: 'x', role: 'vps', lastSeen: '2026-02-31x' }, { name: 'x', role: 'vps', note: 'token a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4' }]) await assert.rejects(h.post('save', bad), (e) => e.status === 400, JSON.stringify(bad));
    await assert.rejects(h.post('save', { name: 'vps', role: 'desktop' }), (e) => e.status === 409);
    assert.strictEqual((await h.post('save', { id: r.device.id, version: null })).device.version, null);
});

test('a device key is shown once, only its hash is kept, replacing needs confirmation, revoking ends it', async () => {
    const h = harness(); const id = (await h.post('save', { name: 'PC', role: 'desktop' })).device.id;
    const { key } = await h.post('key/create', { id }); assert.match(key, /^[a-f0-9]{48}$/);
    assert.ok(!fs.readFileSync(path.join(h.dir, 'fleet.json'), 'utf8').includes(key)); assert.ok(!JSON.stringify(await h.get('state')).includes(key));
    assert.strictEqual((await h.post('key/check', { id, key })).ok, true); assert.strictEqual((await h.post('key/check', { id, key: 'x'.repeat(48) })).ok, false);
    await assert.rejects(h.post('key/create', { id }), (e) => e.status === 400); const k2 = (await h.post('key/create', { id, confirm: true })).key;
    assert.strictEqual((await h.post('key/check', { id, key })).ok, false, 'the old key is dead'); assert.strictEqual((await h.post('key/check', { id, key: k2 })).ok, true);
    await assert.rejects(h.post('revoke', { id }), (e) => e.status === 400); const rv = (await h.post('revoke', { id, confirm: true, reason: 'sold' })).device; assert.strictEqual(rv.revoked, true); assert.strictEqual(rv.hasKey, false);
    assert.deepStrictEqual(await h.post('key/check', { id, key: k2 }), { ok: false, reason: 'This device is revoked.' });
    await assert.rejects(h.post('save', { id, name: 'PC2' }), /revoked/); await assert.rejects(h.post('key/create', { id, confirm: true }), /revoked/); await assert.rejects(h.post('revoke', { id, confirm: true }), /Already/);
});

test('snapshots: secret-named settings are dropped, secret-looking values replaced, bad shapes refused; the device version follows the snapshot', async () => {
    const h = harness(); const id = (await h.post('save', { name: 'VPS', role: 'vps', version: '0.90.0' })).device.id;
    const tok = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4';
    const r = await h.post('snapshot/add', { id, text: snap({ settings: { theme: 'dark', apiToken: 'x', 'steam.path': 'C:\\x', note: tok, n: 3 } }), label: 'after deploy' });
    assert.strictEqual(r.droppedSettings, 2); assert.strictEqual(r.device.version, '0.98.0');
    const cmp = await h.post('compare', { first: { id }, second: { id } }); assert.deepStrictEqual(cmp.diff.settings, []);
    assert.ok(!JSON.stringify(fs.readFileSync(path.join(h.dir, 'fleet.json'), 'utf8')).includes(tok));
    for (const text of ['nope', '[]', snap({ modules: 'x' }), snap({ modules: [{ id: 'A b', enabled: true }] }), snap({ modules: [{ id: 'ab', enabled: 'yes' }] }), snap({ modules: [{ id: 'ab', enabled: true }, { id: 'ab', enabled: true }] }), snap({ version: '1' }), snap({ settings: { x: { a: 1 } } }), snap({ settings: { 'bad key': 1 } })]) await assert.rejects(h.post('snapshot/add', { id, text }), (e) => e.status === 400, text.slice(0, 40));
});

test('comparison shows differing, missing and added modules and settings; update plan lists who is behind and what to do by hand', async () => {
    const h = harness();
    const a = (await h.post('save', { name: 'A', role: 'vps', version: '0.97.1' })).device.id; const b = (await h.post('save', { name: 'B', role: 'docker', version: '0.99.0' })).device.id; const c = (await h.post('save', { name: 'C', role: 'desktop' })).device.id; const d = (await h.post('save', { name: 'D', role: 'vps', version: '0.80.0' })).device.id;
    await h.post('snapshot/add', { id: a, text: snap({ version: '0.97.1' }) });
    await h.post('snapshot/add', { id: b, text: snap({ version: '0.99.0', modules: [{ id: 'game-hub', enabled: false, version: '1.1.0' }, { id: 'review-pulse', enabled: true }], settings: { 'farm.maxGames': 30, extra: true } }) });
    const diff = (await h.post('compare', { first: { id: a }, second: { id: b } })).diff;
    assert.deepStrictEqual(diff.version, ['0.97.1', '0.99.0']); assert.deepStrictEqual(diff.modules.map((m) => [m.id, m.change]), [['badge-planner', 'only-in-first'], ['game-hub', 'differs'], ['review-pulse', 'only-in-second']]);
    assert.deepStrictEqual(diff.settings.map((s) => [s.key, s.change]), [['extra', 'only-in-second'], ['farm.maxGames', 'differs'], ['theme', 'only-in-first']]);
    await h.post('revoke', { id: d, confirm: true });
    const plan = (await h.post('plan', { target: '0.99.0' })).plan; const by = Object.fromEntries(plan.map((p) => [p.name, p]));
    assert.deepStrictEqual([by.A.state, by.B.state, by.C.state, by.D.state], ['behind', 'current', 'unknown-version', 'revoked']); assert.strictEqual(by.A.steps.length, 4); assert.match(by.A.steps[2], /deploy script/); assert.deepStrictEqual(by.D.steps, []);
    assert.strictEqual((await h.post('plan', { target: '0.97.0' })).plan.find((p) => p.name === 'A').state, 'newer');
    await assert.rejects(h.post('plan', { target: 'latest' }), (e) => e.status === 400); await assert.rejects(h.post('compare', { first: { id: a }, second: { id: c } }), (e) => e.status === 404);
    assert.strictEqual(F.cmpVersion('0.98.0', '0.100.0'), -1); assert.strictEqual((await h.get('state')).remoteAvailable, false);
});

test('persistence, export (no key hash), deletion and limits', async () => {
    const h = harness(); const id = (await h.post('save', { name: '=BAD', role: 'other' })).device.id; await h.post('key/create', { id }); await h.post('snapshot/add', { id, text: snap() });
    const again = harness(h.dir); assert.strictEqual((await again.get('state')).devices[0].hasKey, true); assert.strictEqual((await again.get('state')).devices[0].snapshots.length, 1);
    const csv = (await again.post('export', {})).text; assert.ok(csv.includes("'=BAD")); assert.ok(!/[a-f0-9]{64}/.test(csv));
    for (let i = 0; i < 12; i++) await again.post('snapshot/add', { id, text: snap() }); assert.strictEqual((await again.get('state')).devices[0].snapshots.length, F.MAX_SNAPSHOTS);
    await assert.rejects(again.post('delete', { id }), (e) => e.status === 400); await again.post('delete', { id, confirm: true }); assert.strictEqual((await again.get('state')).devices.length, 0);
    await assert.rejects(again.post('nope', {}), (e) => e.status === 404);
});
