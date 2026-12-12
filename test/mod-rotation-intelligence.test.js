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
const { create } = require('../modules/rotation-intelligence/server');
const intel = require('../modules/rotation-intelligence/intel');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-rotint-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const fresh = () => fs.mkdtempSync(path.join(tmp, 'd-'));

const preset = (name, idle = {}, farm) => ({ schemaVersion: 1, name, settings: Object.assign({ idle }, farm ? { farm } : {}) });
const GB = 1073741824;
const farmItem = (o) => Object.assign({ accountId: '0123456789abcdef', label: 'acct', enabled: true, error: null, dropsLeft: 3 }, o);
function harness({ farm = [farmItem()], rss = 400 * 1048576, total = 4 * GB, container = null } = {}) {
    const dir = fresh();
    const mod = create({
        moduleData: dir,
        farmRead: { list: async () => farm },
        resourceRead: { profile: async () => ({ totalMemoryBytes: total, container: container || { present: false, memoryLimitBytes: null } }), snapshot: async () => ({ process: { rssBytes: rss } }) },
        deps: { now: () => Date.parse('2026-12-05T12:00:00Z') }
    });
    return { mod, dir, post: (route, body) => mod.handle({ method: 'POST', route, body }), get: (route) => mod.handle({ method: 'GET', route }) };
}

test('schedule: stored, validated, overlap with different values is a conflict, same target only', async () => {
    const h = harness();
    const a = { name: 'Night', days: [0, 1, 2, 3, 4], from: '22:00', to: '07:00', target: 'group:farm', preset: preset('Night', { batchSize: 4 }) };
    await h.post('schedule', { schedule: a });
    const r = await h.post('schedule', { schedule: { name: 'Early', days: [1], from: '06:00', to: '09:00', target: 'group:farm', preset: preset('Early', { batchSize: 8 }) } });
    assert.strictEqual(r.conflicts.length, 1);
    assert.strictEqual(r.conflicts[0].kind, 'overlap-different');
    assert.deepStrictEqual(r.conflicts[0].keys, ['batchSize']);
    const other = await h.post('schedule', { schedule: { name: 'Other', days: [1], from: '06:00', to: '09:00', target: 'group:else', preset: preset('Other', { batchSize: 2 }) } });
    assert.strictEqual(other.conflicts.length, 1, 'another target does not conflict');
    const st = await h.get('state');
    assert.strictEqual(st.schedules.length, 3);
    assert.ok(st.coverage.find((c) => c.target === 'group:farm').hoursPerWeek > 40);
});

test('a window across midnight runs into the next day; activeAt names the one in force', async () => {
    const h = harness();
    await h.post('schedule', { schedule: { name: 'Night', days: [4], from: '22:00', to: '07:00', preset: preset('Night', { batchSize: 4 }) } });
    const sat = await h.post('schedules/at', { day: 5, time: '03:00' });
    assert.deepStrictEqual(sat.inForce['group:all'], { schedule: 'Night', preset: 'Night' });
    assert.deepStrictEqual((await h.post('schedules/at', { day: 5, time: '08:00' })).inForce, {});
    await assert.rejects(h.post('schedules/at', { day: 9, time: '03:00' }), (e) => e.status === 400);
});

test('bad schedules and rules are refused with a plain 400; unknown fields are not accepted', async () => {
    const h = harness();
    const ok = { name: 'x', days: [1], from: '01:00', to: '02:00', preset: preset('p') };
    for (const bad of [{ days: [] }, { days: [7] }, { from: '25:00' }, { to: '01:00' }, { target: 'account:xyz' }, { name: '' }, { extra: 1 }, { preset: { name: 'p', accounts: ['x'] } }, { preset: { name: 'p', settings: { telegram: {} } } }]) {
        await assert.rejects(h.post('schedule', { schedule: Object.assign({}, ok, bad) }), (e) => e.status === 400, JSON.stringify(bad).slice(0, 40));
    }
    for (const bad of [{ appids: [] }, { appids: [0] }, { appids: ['a'] }, { name: '' }, { more: 1 }]) await assert.rejects(h.post('exclusion', { rule: Object.assign({ name: 'r', appids: [1] }, bad) }), (e) => e.status === 400);
    await assert.rejects(h.post('schedule', { id: 'nope', schedule: ok }), (e) => e.status === 404);
});

test('exclusion rules: a preset that selects an excluded game, or does not list the rule in excludeApps', async () => {
    const h = harness();
    await h.post('exclusion', { rule: { name: 'Never', appids: [10, 20, 30], reason: 'no' } });
    const sel = await h.post('exclusions/check', { preset: preset('Sel', { mode: 'selected', selectedApps: [10, 99] }) });
    assert.strictEqual(sel.findings[0].kind, 'would-play-excluded'); assert.strictEqual(sel.findings[0].count, 1);
    const all = await h.post('exclusions/check', { preset: preset('All', { mode: 'all', excludeApps: [10] }) });
    assert.strictEqual(all.findings[0].kind, 'not-in-excludeApps'); assert.strictEqual(all.findings[0].count, 2);
    assert.deepStrictEqual((await h.post('exclusions/check', { preset: preset('Ok', { mode: 'all', excludeApps: [10, 20, 30] }) })).findings, []);
});

test('compare lists setting differences and the arithmetic of both', async () => {
    const h = harness();
    const r = await h.post('compare', { a: preset('A', { batchSize: 10, rotateHours: 6 }), b: preset('B', { batchSize: 20, rotateHours: 6 }), games: 100 });
    assert.ok(r.differences.some((d) => d.path === 'idle.batchSize'));
    assert.strictEqual(r.a_sim.batches, 10); assert.strictEqual(r.b_sim.batches, 5);
    assert.strictEqual(r.delta.batches, -5); assert.strictEqual(r.delta.cycleHours, -30);
    await assert.rejects(h.post('compare', { a: preset('A'), b: preset('B'), games: 0 }), (e) => e.status === 400);
});

test('memory estimate scales linearly from the current batch and says so; verdict from the smallest limit', async () => {
    const h = harness({ rss: 500 * 1048576, total: 4 * GB, container: { present: true, memoryLimitBytes: 1 * GB } });
    const r = await h.post('load', { preset: preset('Big', { batchSize: 32 }), currentBatch: 8 });
    assert.strictEqual(r.load.estimateBytes, 500 * 1048576 * 4);
    assert.strictEqual(r.load.limit.source, 'container limit');
    assert.strictEqual(r.load.verdict, 'over');
    assert.ok(r.load.assumptions.some((a) => /not exactly|in proportion/.test(a)));
    const small = await h.post('load', { preset: preset('Small', { batchSize: 8 }), currentBatch: 8 });
    assert.strictEqual(small.load.verdict, 'fits');
    const none = await h.post('load', { preset: preset('NoBase', { batchSize: 8 }) });
    assert.strictEqual(none.load.estimateBytes, null);
    assert.strictEqual(none.load.verdict, 'unknown');
});

test('recommendations name their data, are never orders, and use the read-only readings', async () => {
    const h = harness({ farm: [farmItem({ error: 'read failed' }), farmItem({ accountId: 'fedcba9876543210', label: 'b', dropsLeft: 0 })], rss: 900 * 1048576, total: 1 * GB });
    await h.post('exclusion', { rule: { name: 'Never', appids: [10] } });
    const long = await h.post('recommend', { preset: preset('L', { mode: 'all', batchSize: 1, rotateHours: 12 }), games: 400 });
    assert.ok(long.recommendations.some((x) => x.id === 'long-cycle'));
    const r = await h.post('recommend', { preset: preset('R', { mode: 'selected', selectedApps: [10], batchSize: 32, rotateHours: 12 }, { enabled: true }), games: 400, currentBatch: 16 });
    const ids = r.recommendations.map((x) => x.id);
    for (const id of ['farm-errors', 'farm-ignores-selection', 'memory-over', 'exclusion-would-play-excluded']) assert.ok(ids.includes(id), id);
    assert.ok(r.recommendations.every((x) => x.isOrder === false && x.because.length > 0));
    assert.match(r.optimal, /No claim/);
    assert.strictEqual(r.farmReadAvailable, true);
});

test('without the capabilities the module still answers and says what was not available', async () => {
    const dir = fresh();
    const mod = create({ moduleData: dir, farmRead: { list: async () => { throw Object.assign(new Error('no'), { status: 403 }); } }, resourceRead: null });
    const r = await mod.handle({ method: 'POST', route: 'recommend', body: { preset: preset('R', { batchSize: 4 }), games: 50 } });
    assert.strictEqual(r.farmReadAvailable, false); assert.strictEqual(r.resourceReadAvailable, false);
    const l = await mod.handle({ method: 'POST', route: 'load', body: { preset: preset('R', { batchSize: 4 }) } });
    assert.strictEqual(l.load, null);
});

test('export is a proposal with a hash; it applies nothing and the group document comes only when asked', async () => {
    const h = harness();
    await h.post('schedule', { schedule: { name: 'Night', days: [1], from: '22:00', to: '07:00', target: 'group:night', preset: preset('Night', { batchSize: 4, rotateHours: 3 }) } });
    const r = await h.post('export', { preset: preset('Night', { batchSize: 4, rotateHours: 3 }), group: 'night' });
    const doc = JSON.parse(r.text);
    assert.strictEqual(doc.format, 'vsa-core-rotation-proposal');
    assert.strictEqual(doc.schedules.length, 1);
    assert.strictEqual(r.status, 'proposal: not applied');
    assert.match(r.sha256, /^[0-9a-f]{64}$/);
    assert.strictEqual(JSON.parse(r.groupDocument).format, 'vsa-core-groups');
    assert.ok(!('groupDocument' in await h.post('export', { preset: preset('Night', { batchSize: 4 }) })));
    assert.ok(!/token|cookie|password/i.test(r.text));
});

test('state survives a restart; a damaged file is set aside and the module starts empty', async () => {
    const h = harness();
    await h.post('exclusion', { rule: { name: 'Never', appids: [1] } });
    const again = create({ moduleData: h.dir });
    assert.strictEqual((await again.handle({ method: 'GET', route: 'state' })).exclusions.length, 1);
    fs.writeFileSync(path.join(h.dir, 'rotation-intel.json'), '{broken');
    const broken = create({ moduleData: h.dir });
    const st = await broken.handle({ method: 'GET', route: 'state' });
    assert.strictEqual(st.damaged, true); assert.strictEqual(st.schedules.length, 0);
});

test('manifest asks only for farmRead and resourceRead, reads only shared and presets code, no network', () => {
    const m = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'modules', 'rotation-intelligence', 'module.json'), 'utf8'));
    assert.deepStrictEqual(m.needs, ['farmRead', 'resourceRead']);
    assert.deepStrictEqual(m.sandbox.write, []);
    assert.ok(!m.network);
    assert.strictEqual(intel.TIGHT_FROM < intel.OVER_FROM, true);
});
