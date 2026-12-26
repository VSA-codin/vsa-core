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
const { validate } = require('../src/config');
const { create } = require('../modules/rotation-presets/server');
const schema = require('../modules/rotation-presets/schema');
const builtins = require('../modules/rotation-presets/builtins');
const { loadModules } = require('../src/web/modules');
const { permissionFlags } = require('../src/module-host');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-rp-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const fresh = () => fs.mkdtempSync(path.join(tmp, 'd-'));
const call = (m, route, body, method = 'POST') => m.handle({ method, route, body });
const reject = (fn, status = 400) => assert.throws(fn, (e) => e.status === status, 'expected HTTP ' + status);

test('every built-in example passes the same validation as config.json', () => {
    assert.ok(builtins.length >= 6);
    for (const b of builtins) {
        const { id, ...body } = b;
        schema.validatePreset(Object.assign({ schemaVersion: 1 }, body));
        // the real validator of the core accepts the snippet merged into a config
        const cfg = JSON.parse(schema.snippetOf(b.settings));
        assert.doesNotThrow(() => validate(cfg), b.name);
    }
});

test('the ranges of the preset schema equal the ranges of src/config.js (at and beyond the edges)', () => {
    const edge = [
        [{ idle: { batchSize: 1 } }, true], [{ idle: { batchSize: 32 } }, true], [{ idle: { batchSize: 0 } }, false], [{ idle: { batchSize: 33 } }, false], [{ idle: { batchSize: 1.5 } }, false],
        [{ idle: { rotateHours: 0.5 } }, true], [{ idle: { rotateHours: 168 } }, true], [{ idle: { rotateHours: 0.4 } }, false], [{ idle: { rotateHours: 169 } }, false], [{ idle: { rotateHours: '6' } }, false],
        [{ farm: { simultaneous: 32 } }, true], [{ farm: { simultaneous: 33 } }, false], [{ farm: { recheckMinutes: 5 } }, true], [{ farm: { recheckMinutes: 4 } }, false], [{ farm: { recheckMinutes: 360 } }, true], [{ farm: { recheckMinutes: 361 } }, false],
        [{ idle: { activeHours: { from: '22:00', to: '07:00' } } }, true], [{ idle: { activeHours: { from: '22:00', to: '22:00' } } }, false], [{ idle: { activeHours: { from: '24:00', to: '07:00' } } }, false],
        [{ idle: { mode: 'selected' } }, false], [{ idle: { mode: 'selected', selectedApps: [1] } }, true], [{ idle: { mode: 'other' } }, false], [{ idle: { excludeApps: [0] } }, false], [{ idle: { excludeApps: [730] } }, true],
        [{ farm: { enabled: 'yes' } }, false], [{ farm: { enabled: true } }, true]
    ];
    for (const [settings, ok] of edge) {
        let mine = true; let core = true;
        try { schema.validateSettings(settings); } catch (e) { mine = false; }
        try { validate(JSON.parse(JSON.stringify(settings))); } catch (e) { core = false; }
        assert.strictEqual(mine, ok, 'schema ' + JSON.stringify(settings));
        assert.strictEqual(core, ok, 'core ' + JSON.stringify(settings));
    }
});

test('unknown fields and fields that could carry secrets or change other things are rejected', () => {
    const base = { name: 'x', settings: { idle: { batchSize: 4 } } };
    for (const extra of [{ accounts: ['a'] }, { accountSettings: {} }, { notify: {} }, { modules: [] }, { web: {} }, { backup: {} }, { twofa: {} }, { tokens: 'x' }]) {
        assert.throws(() => schema.validatePreset(Object.assign({}, base, { settings: Object.assign({}, base.settings, extra) })), schema.PresetError, JSON.stringify(extra));
    }
    assert.throws(() => schema.validatePreset(Object.assign({}, base, { path: '/etc/passwd' })), schema.PresetError);
    assert.throws(() => schema.validatePreset({ name: 'x', settings: { idle: { telegram: 1 } } }), schema.PresetError);
    assert.throws(() => schema.validatePreset({ name: 'x', settings: {} }), schema.PresetError);
    assert.throws(() => schema.validatePreset({ name: '', settings: { idle: { batchSize: 4 } } }), schema.PresetError);
    assert.throws(() => schema.validatePreset({ name: 'x'.repeat(61), settings: { idle: { batchSize: 4 } } }), schema.PresetError);
    assert.throws(() => schema.validatePreset({ schemaVersion: 2, name: 'x', settings: { idle: { batchSize: 4 } } }), schema.PresetError);
});

test('import: hostile and broken files change nothing; good entries are taken and bad ones reported', () => {
    const m = create({ moduleData: fresh() });
    const before = call(m, 'state', {}, 'GET').presets.length;
    reject(() => call(m, 'import', { text: '{not json' }));
    reject(() => call(m, 'import', { text: 'x'.repeat(300 * 1024) }));
    reject(() => call(m, 'import', { text: 42 }));
    // prototype pollution attempts are plain unknown keys
    const proto = call(m, 'import', { text: '{"name":"p","settings":{"__proto__":{"polluted":1},"idle":{"batchSize":4}}}' });
    assert.strictEqual(proto.imported, 0);
    assert.strictEqual({}.polluted, undefined);
    const many = JSON.stringify({ schemaVersion: 1, presets: Array.from({ length: 51 }, (_, i) => ({ name: 'n' + i, settings: { idle: { batchSize: 2 } } })) });
    reject(() => call(m, 'import', { text: many }));
    const mixed = call(m, 'import', { text: JSON.stringify({ schemaVersion: 1, presets: [{ name: 'good', settings: { idle: { batchSize: 4 } } }, { name: 'bad', settings: { idle: { batchSize: 99 } } }, { name: 'evil', settings: { accounts: ['x'] } }] }) });
    assert.strictEqual(mixed.imported, 1);
    assert.strictEqual(mixed.rejected.length, 2);
    assert.strictEqual(call(m, 'state', {}, 'GET').presets.length, before + 1);
    // too many AppIDs
    const apps = Array.from({ length: schema.MAX_APPS + 1 }, (_, i) => i + 1);
    assert.throws(() => schema.validateSettings({ idle: { selectedApps: apps } }), schema.PresetError);
});

test('presets survive a restart; a damaged file is set aside and the library starts empty', () => {
    const dir = fresh();
    let m = create({ moduleData: dir });
    const made = call(m, 'preset', { preset: { name: 'Mine', description: 'd', category: 'light', tags: ['a', 'a', 'b'], settings: { idle: { batchSize: 4, rotateHours: 12 } } } });
    assert.deepStrictEqual(made.tags, ['a', 'b']);
    m.stop();
    m = create({ moduleData: dir });
    const state = call(m, 'state', {}, 'GET');
    assert.strictEqual(state.presets.length, 1);
    assert.strictEqual(state.presets[0].name, 'Mine');
    assert.strictEqual(state.damaged, false);
    m.stop();

    fs.writeFileSync(path.join(dir, 'presets.json'), '{"presets": [ {"id": ');
    m = create({ moduleData: dir });
    const broken = call(m, 'state', {}, 'GET');
    assert.strictEqual(broken.presets.length, 0);
    assert.strictEqual(broken.damaged, true);
    assert.ok(fs.existsSync(path.join(dir, 'presets.json.damaged')));
    // a single bad entry inside a good file is dropped, the others stay
    fs.writeFileSync(path.join(dir, 'presets.json'), JSON.stringify({ presets: [
        { id: 'p-aaaaaaaaaaaa', name: 'ok', settings: { idle: { batchSize: 3 } }, category: 'custom', tags: [], author: '', description: '' },
        { id: 'p-bbbbbbbbbbbb', name: 'bad', settings: { idle: { batchSize: 300 } } }] }));
    const m2 = create({ moduleData: dir });
    assert.deepStrictEqual(call(m2, 'state', {}, 'GET').presets.map((p) => p.name), ['ok']);
});

test('edit, duplicate, delete, the library limit, and export contains only allowed fields', () => {
    const m = create({ moduleData: fresh() });
    const a = call(m, 'preset', { preset: { name: 'A', settings: { farm: { enabled: true } } } });
    const edited = call(m, 'preset', { id: a.id, preset: { name: 'A2', settings: { farm: { enabled: false } } } });
    assert.strictEqual(edited.name, 'A2');
    reject(() => call(m, 'preset', { id: 'p-000000000000', preset: { name: 'x', settings: { farm: { enabled: true } } } }), 404);
    const dup = call(m, 'preset/duplicate', { id: 'builtin-low-resource' });
    assert.strictEqual(dup.name, 'Low Resource copy');
    const exported = JSON.parse(call(m, 'export', { id: a.id }).text);
    assert.deepStrictEqual(Object.keys(exported).sort(), ['author', 'category', 'description', 'name', 'schemaVersion', 'settings', 'tags']);
    const all = JSON.parse(call(m, 'export', {}).text);
    assert.strictEqual(all.presets.length, 2);
    call(m, 'preset/delete', { id: a.id });
    reject(() => call(m, 'preset/delete', { id: a.id }), 404);
    for (let i = 0; i < 99; i++) call(m, 'preset', { preset: { name: 'n' + i, settings: { idle: { batchSize: 2 } } } });
    reject(() => call(m, 'preset', { preset: { name: 'one more', settings: { idle: { batchSize: 2 } } } }), 409);
});

test('snippet and differences against the starting settings; nothing writes config.json', () => {
    const dir = fresh();
    const m = create({ moduleData: dir });
    call(m, 'base', { settings: { idle: { batchSize: 32, rotateHours: 6 }, farm: { enabled: false } } });
    const out = call(m, 'snippet', { id: 'builtin-light-vps' });
    assert.deepStrictEqual(JSON.parse(out.text), { idle: { batchSize: 8, rotateHours: 12 }, farm: { simultaneous: 8 } });
    assert.deepStrictEqual(out.rows.map((r) => r.path + ':' + JSON.stringify(r.from) + '>' + JSON.stringify(r.to)), ['idle.batchSize:32>8', 'idle.rotateHours:6>12', 'farm.simultaneous:null>8']);
    reject(() => call(m, 'base', { settings: { accounts: [] } }));
    assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['presets.json']);
});

test('the module has no network, process or config access in its code', () => {
    for (const f of ['server.js', 'schema.js', 'builtins.js']) {
        const text = fs.readFileSync(path.join(__dirname, '..', 'modules', 'rotation-presets', f), 'utf8');
        for (const word of ['require(\'http', 'require(\'https', 'require(\'net', 'child_process', 'worker_threads', 'config.json\'', 'process.env', 'fetch(']) assert.ok(!text.includes(word), f + ' contains ' + word);
    }
    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'modules', 'rotation-presets', 'module.json'), 'utf8'));
    assert.deepStrictEqual(manifest.needs, []);
});

test('isolated: runs in the sandbox, keeps presets in its own data folder, cannot touch the data folder next to it', { skip: !permissionFlags() }, async () => {
    const dataRoot = fresh();
    fs.writeFileSync(path.join(dataRoot, 'tokens.json'), 'SECRET');
    const { modules, problems } = loadModules([{ path: path.join(__dirname, '..', 'modules', 'rotation-presets') }], { log: { info() {}, warn() {} }, dataDir: dataRoot, caps: () => ({}) });
    assert.deepStrictEqual(problems, []);
    const mod = modules[0];
    try {
        const made = await mod.handle({ method: 'POST', route: 'preset', body: { preset: { name: 'Sandboxed', settings: { idle: { batchSize: 5 } } } } });
        assert.ok(made.id);
        assert.ok(fs.existsSync(path.join(dataRoot, 'modules', 'rotation-presets', 'presets.json')));
        assert.strictEqual(fs.readFileSync(path.join(dataRoot, 'tokens.json'), 'utf8'), 'SECRET');
        const state = await mod.handle({ method: 'GET', route: 'state', body: {} });
        assert.strictEqual(state.presets.length, 1);
    } finally { mod.stop(); }
});

test('23.4: assignments, simulation and group document; group document is accepted by the core importer', () => {
    const assign = require('../modules/rotation-presets/assign');
    const groups = require('../src/groups');
    const m = create({ moduleData: fresh() });
    const light = builtins.find((b) => b.settings.idle && b.settings.idle.batchSize);
    assert.ok(light);
    const acc = 'account:' + 'a'.repeat(16);
    reject(() => call(m, 'assign', { target: 'account:xyz', presetId: light.id }));
    reject(() => call(m, 'assign', { target: 'group:__proto__', presetId: light.id }));
    reject(() => call(m, 'assign', { target: 'group:Main', presetId: 'p-000000000000' }), 404);
    call(m, 'assign', { target: 'group:Main', presetId: light.id });
    call(m, 'assign', { target: 'group:Main', presetId: light.id });     // same target: replaced, not doubled
    const r = call(m, 'assign', { target: acc, presetId: light.id });
    assert.strictEqual(r.assignments.length, 2);
    reject(() => call(m, 'unassign', { target: 'group:Nope' }), 404);
    // the document is exactly what `groups import` reads
    const doc = call(m, 'group-document', { id: light.id, name: 'Main' });
    const parsed = groups.importGroups(doc.text);
    assert.ok(parsed.Main && parsed.Main.settings);
    reject(() => call(m, 'group-document', { id: light.id, name: '' }));
    // simulation is arithmetic on the preset and says so
    const sim = call(m, 'simulate', { id: light.id, games: 100 });
    assert.strictEqual(sim.batches, Math.ceil(100 / sim.batchSize));
    assert.match(sim.note, /not measured/);
    reject(() => call(m, 'simulate', { id: light.id, games: 0 }));
    reject(() => call(m, 'simulate', { id: light.id, games: 1.5 }));
    // an account and a group that set the same key differently are reported
    const a = assign.conflicts([{ target: acc, presetId: 'x' }, { target: 'group:G', presetId: 'y' }], (id) => ({ x: { name: 'X', settings: { idle: { batchSize: 2 } } }, y: { name: 'Y', settings: { idle: { batchSize: 9 } } } })[id]);
    assert.strictEqual(a[0].kind, 'override-if-member');
    assert.deepStrictEqual(a[0].keys, ['batchSize']);
    assert.strictEqual(assign.conflicts([{ target: 'group:G', presetId: 'gone' }], () => undefined)[0].kind, 'dangling');
    // deleting a preset removes its assignments; assignments survive a reload; a damaged assignment is dropped
    const dir = fresh();
    const m2 = create({ moduleData: dir });
    const mine = call(m2, 'preset', { preset: { name: 'Mine', settings: { idle: { batchSize: 3 } } } });
    call(m2, 'assign', { target: 'group:G', presetId: mine.id });
    assert.strictEqual(call(create({ moduleData: dir }), 'assignments', {}).assignments.length, 1);
    call(m2, 'preset/delete', { id: mine.id });
    assert.strictEqual(call(m2, 'assignments', {}).assignments.length, 0);
    fs.writeFileSync(path.join(dir, 'presets.json'), JSON.stringify({ version: 1, presets: [], base: {}, assignments: [{ target: 'group:constructor', presetId: 'x' }, { target: 7 }] }));
    assert.strictEqual(call(create({ moduleData: dir }), 'assignments', {}).assignments.length, 0);
});

test('21.11: packs are data: size, format, schema, hash, compatibility, explicit choice, no auto-apply', () => {
    const pack = require('../modules/rotation-presets/pack');
    const m = create({ moduleData: fresh() });
    const mine = call(m, 'preset', { preset: { name: 'Quiet', settings: { idle: { batchSize: 4, rotateHours: 2 }, farm: { enabled: false } } } });
    const meta = { name: 'Starter pack', version: '1.0.0', author: 'someone', description: 'two presets', coreCompat: { min: '0.90.0' }, changelog: [{ version: '1.0.0', notes: 'first' }] };
    const out = call(m, 'pack/export', { ids: [mine.id], meta });
    const file = JSON.parse(out.text);
    assert.match(file.sha256, /^[0-9a-f]{64}$/);
    reject(() => call(m, 'pack/export', { ids: [mine.id], meta: Object.assign({}, meta, { version: 'x' }) }));
    reject(() => call(m, 'pack/export', { ids: ['p-nope'], meta }), 404);
    const look = call(m, 'pack/inspect', { text: out.text, coreVersion: '0.93.0' });
    assert.strictEqual(look.hashMatches, true); assert.strictEqual(look.signature, 'none'); assert.strictEqual(look.compat.ok, true);
    assert.deepStrictEqual(look.items[0].modifies.sort(), ['farm.enabled', 'idle.batchSize', 'idle.rotateHours']);
    assert.match(look.note, /no signature/);
    assert.strictEqual(call(m, 'pack/inspect', { text: out.text, coreVersion: '0.50.0' }).compat.ok, false);
    // an edited file is caught
    const edited = JSON.parse(out.text); edited.presets[0].settings.idle.batchSize = 30;
    assert.strictEqual(call(m, 'pack/inspect', { text: JSON.stringify(edited) }).hashMatches, false);
    reject(() => call(m, 'pack/import', { text: JSON.stringify(edited), accept: [0] }));
    // hostile files
    reject(() => call(m, 'pack/inspect', { text: 'x'.repeat(pack.MAX_BYTES + 1) }));
    reject(() => call(m, 'pack/inspect', { text: '{"format":"other"}' }));
    reject(() => call(m, 'pack/inspect', { text: JSON.stringify(Object.assign({}, file, { script: 'x' })) }));
    const withPath = JSON.parse(out.text); withPath.presets[0].settings.paths = ['/etc/passwd'];
    assert.strictEqual(call(m, 'pack/inspect', { text: JSON.stringify(withPath) }).items[0].ok, false, 'a preset with an unknown field is refused, not imported');
    const huge = JSON.parse(out.text); huge.presets = Array(51).fill(huge.presets[0]);
    reject(() => call(m, 'pack/inspect', { text: JSON.stringify(huge) }));
    // import needs an explicit choice and tags the origin; nothing is applied anywhere
    reject(() => call(m, 'pack/import', { text: out.text }));
    reject(() => call(m, 'pack/import', { text: out.text, accept: [7] }));
    const imp = call(m, 'pack/import', { text: out.text, accept: [0] });
    assert.strictEqual(imp.imported, 1);
    const st = call(m, 'state', {}, 'GET');
    assert.ok(st.presets.some((p) => p.tags.includes('pack:Starter pack'.slice(0, 24))));
});

// ---- time windows (spec 23.4) ----
const sched = require('../modules/rotation-presets/schedule');
const BUILTIN = builtins[0].id; const OTHER = builtins[1].id;
const at = (iso) => Date.parse(iso);

test('schedule: a window that runs past midnight belongs to the day it starts; the zone decides the local time', () => {
    const w = Object.assign({ id: 'w-00000001' }, sched.cleanWindow({ presetId: BUILTIN, target: 'group:night', days: [5], from: '22:00', to: '06:00' })); // Friday night
    const r = (iso, tz) => sched.resolve([w], at(iso), tz).byTarget['group:night'];
    assert.ok(r('2026-12-04T23:00:00Z', 'UTC'), 'Friday 23:00');
    assert.ok(r('2026-12-05T05:59:00Z', 'UTC'), 'Saturday 05:59 still belongs to Friday night');
    assert.ok(!r('2026-12-05T06:00:00Z', 'UTC'), 'Saturday 06:00 is over');
    assert.ok(!r('2026-12-05T23:00:00Z', 'UTC'), 'Saturday night is not in the plan');
    assert.ok(r('2026-12-04T22:30:00Z', 'UTC') && !r('2026-12-04T21:59:00Z', 'UTC'));
    assert.ok(r('2026-12-04T21:30:00Z', 'Europe/Warsaw'), 'Warsaw is UTC+1: 22:30 local on Friday');
});

test('schedule: nextChange finds the start and the end, overlaps and conflicts are reported', () => {
    const a = Object.assign({ id: 'w-00000001' }, sched.cleanWindow({ presetId: BUILTIN, target: 'group:g', days: [1, 2, 3, 4, 5], from: '09:00', to: '17:00' }));
    const b = Object.assign({ id: 'w-00000002' }, sched.cleanWindow({ presetId: OTHER, target: 'group:g', days: [3], from: '12:00', to: '13:00' }));
    const n = sched.nextChange([a], 'group:g', at('2026-12-07T08:00:00Z'), 'UTC'); // Monday 08:00
    assert.deepStrictEqual([n.at, n.from, n.to], [at('2026-12-07T09:00:00Z'), null, BUILTIN]);
    assert.strictEqual(sched.nextChange([a], 'group:g', at('2026-12-07T10:00:00Z'), 'UTC').at, at('2026-12-07T17:00:00Z'));
    assert.deepStrictEqual(sched.overlaps([a, b]), [['w-00000001', 'w-00000002']]);
    assert.deepStrictEqual(sched.resolve([a, b], at('2026-12-09T12:30:00Z'), 'UTC').byTarget['group:g'].conflict, ['w-00000002']);
    assert.strictEqual(sched.nextChange([], 'group:g', at('2026-12-07T08:00:00Z'), 'UTC'), null);
});

test('schedule: validation, storage, deleting a preset removes its windows, and nothing is applied', () => {
    const dir = fresh(); const m = create({ moduleData: dir, deps: { now: () => at('2026-12-07T10:00:00Z') } });
    const win = { presetId: BUILTIN, target: 'group:work', days: [1, 2], from: '09:00', to: '17:00', label: 'office' };
    for (const badInput of [Object.assign({}, win, { presetId: 'nope' }), Object.assign({}, win, { target: 'x' }), Object.assign({}, win, { days: [] }), Object.assign({}, win, { days: [9] }), Object.assign({}, win, { from: '9:00' }), Object.assign({}, win, { to: '09:00' })]) reject(() => call(m, 'schedule/save', { window: badInput }), badInput.presetId === 'nope' ? 404 : 400);
    const saved = call(m, 'schedule/save', { window: win });
    assert.strictEqual(saved.windows.length, 1);
    assert.strictEqual(saved.now.byTarget['group:work'].presetId, BUILTIN, 'Monday 10:00 UTC is inside');
    assert.match(saved.note, /Nothing is applied/);
    reject(() => call(m, 'schedule/zone', { timeZone: 'Mars/Base' }));
    assert.strictEqual(call(m, 'schedule/zone', { timeZone: 'Europe/Warsaw' }).timeZone, 'Europe/Warsaw');
    const again = create({ moduleData: dir, deps: { now: () => at('2026-12-07T10:00:00Z') } });
    assert.strictEqual(call(again, 'schedule', {}).windows.length, 1, 'survives a restart');
    assert.strictEqual(call(again, 'schedule/at', { at: at('2026-12-07T03:00:00Z') }).byTarget['group:work'], undefined);
    const mine = call(again, 'preset', { preset: { schemaVersion: 1, name: 'mine', description: '', category: 'general', tags: [], author: '', settings: { idle: { mode: 'all' } } } });
    call(again, 'schedule/save', { window: Object.assign({}, win, { presetId: mine.id }) });
    call(again, 'preset/delete', { id: mine.id });
    assert.ok(call(again, 'schedule', {}).windows.every((w) => w.presetId !== mine.id));
    assert.strictEqual(call(again, 'schedule/delete', { id: saved.windows[0].id }).windows.length, 0);
});
