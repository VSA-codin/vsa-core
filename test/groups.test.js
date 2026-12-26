/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const G = require('../src/groups');
const { validate } = require('../src/config');
const settings = require('../src/settings');
const { effective } = require('../src/account-settings');

const base = (extra = {}) => validate({ accounts: ['alice'], ...extra });

test('config accepts groups, rejects unknown kinds, keys and secrets', () => {
    const ok = base({ groups: { Farm: { kind: 'farming', settings: { farmEnabled: true, batchSize: 8 } } } });
    assert.deepStrictEqual(ok.groups, { Farm: { kind: 'farming', settings: { farmEnabled: true, batchSize: 8 } } });
    assert.deepStrictEqual(base().groups, {});
    assert.throws(() => base({ groups: { A: { kind: 'vip', settings: {} } } }), /kind/);
    assert.throws(() => base({ groups: { A: { kind: 'main', settings: { goals: {} } } } }), /cannot hold/);
    assert.throws(() => base({ groups: { A: { kind: 'main', settings: { botToken: 'x' } } } }), /cannot hold/);
    assert.throws(() => base({ groups: { A: { kind: 'main', password: 'x' } } }), /unknown settings/);
    assert.throws(() => base({ groups: { A: { kind: 'main', settings: { batchSize: 99 } } } }), /batchSize/);
    assert.throws(() => base({ groups: { A: { kind: 'main', settings: { mode: 'selected' } } } }), /selectedApps/);
    assert.throws(() => base({ groups: { ['x'.repeat(25)]: { kind: 'main' } } }), /group name/);
    assert.throws(() => base({ groups: [] }), /object/);
});

test('precedence: global < group < the account\'s own settings; an undefined group changes nothing', () => {
    const groups = { Low: { kind: 'secondary', settings: { batchSize: 4, rotateHours: 3 } } };
    const cfg = base();
    const own = G.overrideFor(groups, { group: 'Low', batchSize: 10 });
    assert.deepStrictEqual([own.batchSize, own.rotateHours], [10, 3]);
    const eff = effective(cfg, own, []);
    assert.deepStrictEqual([eff.idle.batchSize, eff.idle.rotateHours], [10, 3]);
    assert.strictEqual(effective(cfg, G.overrideFor(groups, { group: 'Ghost' }), []).idle.batchSize, 32);
    assert.strictEqual(G.overrideFor(groups, undefined), undefined);
});

test('presets: plan shows the difference; manual selection needs games; bad names and ids refused', () => {
    const p = G.planPreset({}, 'Alts', 'low-ram');
    assert.strictEqual(p.created, true);
    assert.deepStrictEqual(p.diff.map((d) => d.key), ['rotateHours', 'batchSize']);
    const again = G.planPreset(p.groups, 'Alts', 'normal-rotation');
    assert.strictEqual(again.created, false);
    assert.strictEqual(again.groups.Alts.kind, 'secondary');
    assert.ok(again.diff.some((d) => d.key === 'batchSize' && d.from === '4' && d.to === '32'));
    assert.throws(() => G.planPreset({}, 'M', 'manual-selection'), /needs selectedApps/);
    assert.throws(() => G.planPreset({}, 'M', 'manual-selection', { selectedApps: ['x'] }), /selectedApps/);
    assert.strictEqual(G.planPreset({}, 'M', 'manual-selection', { selectedApps: [730] }).groups.M.settings.mode, 'selected');
    assert.throws(() => G.planPreset({}, 'A', 'nope'), /Unknown preset/);
    assert.throws(() => G.planPreset({}, '', 'low-ram'), /group name/);
    for (const [id, pr] of Object.entries(G.PRESETS)) { if (!pr.needs) assert.doesNotThrow(() => G.planPreset({}, 'T', id), id); }
});

test('export holds only kinds and settings; import round-trips and refuses foreign or tampered files', () => {
    const groups = base({ groups: { A: { kind: 'main', settings: { batchSize: 5 } }, B: { kind: 'test', settings: {} } } }).groups;
    const text = G.exportGroups(groups);
    assert.ok(!/token|password|login|chatId/i.test(text));
    assert.deepStrictEqual(G.importGroups(text), groups);
    const doc = JSON.parse(text);
    assert.throws(() => G.importGroups(JSON.stringify({ ...doc, format: 'other' })), /not a vsa-core-groups/);
    assert.throws(() => G.importGroups(JSON.stringify({ ...doc, formatVersion: 2 })), /version 1/);
    assert.throws(() => G.importGroups(JSON.stringify({ ...doc, extra: 1 })), /unknown fields/);
    assert.throws(() => G.importGroups('{'), /not valid JSON/);
    assert.throws(() => G.importGroups('x'.repeat(300000)), /larger/);
    doc.groups.A.settings.botToken = 'x';
    assert.throws(() => G.importGroups(JSON.stringify(doc)), /cannot hold/);
});

test('members lists masked labels, never logins', () => {
    const m = G.members({ alice_secret_login: { group: 'Main' }, bob_login: { group: 'Main' }, carol: { note: 'x' } });
    assert.strictEqual(m.Main.length, 2);
    assert.ok(!JSON.stringify(m).includes('alice_secret_login'));
});

test('updateGroups writes validated groups, keeps other keys and a copy of the old file; invalid input writes nothing', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grp-'));
    const file = path.join(dir, 'config.json');
    fs.writeFileSync(file, JSON.stringify({ accounts: ['alice'], idle: { batchSize: 7 } }));
    const g = { Main: { kind: 'main', settings: { batchSize: 3 } } };
    settings.updateGroups(file, g);
    const now = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepStrictEqual(now.groups, g); assert.strictEqual(now.idle.batchSize, 7);
    assert.strictEqual(JSON.parse(fs.readFileSync(file + '.before-groups', 'utf8')).groups, undefined);
    const before = fs.readFileSync(file, 'utf8');
    assert.throws(() => settings.updateGroups(file, { Bad: { kind: 'nope' } }), /kind/);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), before);
});
