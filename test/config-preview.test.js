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
const { spawnSync } = require('node:child_process');
const { validate } = require('../src/config');
const cp = require('../src/config-preview');
const shadow = require('../src/shadow');
const dt = require('../src/decision-trace');

const BIN = path.join(__dirname, '..', 'bin', 'vsa-idle.js');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-cp-'));
const validateRaw = (raw) => validate(raw);
const BASE = { idle: { activeHours: { from: '22:00', to: '07:00' } }, ui: { timeZone: 'Europe/Warsaw' }, accountSettings: { alicelogin: { farmEnabled: false } } };
const j = (o) => JSON.stringify(o, null, 2);

test('diff: shows what changed, never a secret, and masks a login inside accountSettings', () => {
    const d = cp.diff({ backup: { password: 'old-password-123456789' }, notify: { telegram: { botToken: 'vsa-enc1.abc' } }, accountSettings: { alicelogin: { note: 'x' } } },
        { backup: { password: 'new-password-123456789' }, notify: { telegram: { botToken: 'vsa-enc1.abc' } }, accountSettings: { alicelogin: { note: 'y' } } });
    const all = JSON.stringify(d);
    assert.ok(!all.includes('password-123456789') && !all.includes('alicelogin'), all);
    assert.deepStrictEqual(d.map((x) => x.path), ['accountSettings.al***n.note', 'backup.password']);
    assert.strictEqual(d[1].from, '(secret, set)');
    assert.strictEqual(cp.diff({ notify: { telegram: { botToken: 'vsa-enc1.abc' } } }, { notify: { telegram: {} } }).find((x) => x.path === 'notify.telegram.botToken').from, '(sealed secret)');
    assert.deepStrictEqual(cp.diff(BASE, BASE), []);
});

test('attention: new modules, widened grants, panel exposure, isolation off, strict offline off, backup to chat are critical', () => {
    const before = validate({ strictOffline: true, modules: [{ path: 'm1.js', grant: ['statsRead'] }] });
    const after = validate({ strictOffline: false, isolateModules: false, modules: [{ path: 'm1.js', grant: ['statsRead', 'farmRead'] }, { path: 'm2.js' }], web: { enabled: true, host: '0.0.0.0', behindTlsProxy: true }, notify: { telegram: { botToken: '123456789:AAabcdefghijklmnopqrstuvwxyz012345', chatId: '1', sendBackup: true } }, backup: { password: 'a-long-backup-passphrase-here' } });
    const text = cp.attention(before, after).filter((a) => a.level === 'critical').map((a) => a.text).join(' | ');
    for (const needle of ['0.0.0.0', 'isolateModules', 'Strict Offline', 'a module would be started: m2.js', 'grants of the module m1.js', 'SENT to the message bot']) assert.ok(text.includes(needle), needle + ' in ' + text);
    assert.deepStrictEqual(cp.attention(validate(BASE), validate(BASE)), []);
});

test('preview: an invalid proposal is reported and nothing is claimed; a valid one lists accounts and the schedule difference', () => {
    assert.strictEqual(cp.preview({ beforeRaw: BASE, proposedRaw: { idle: { batchSize: 'many' } }, validateRaw }).valid, false);
    const after = j(BASE).replace('22:00', '08:00').replace('07:00', '09:00');
    const p = cp.preview({ beforeRaw: BASE, proposedRaw: JSON.parse(after), validateRaw, accountNames: ['alicelogin', 'bob'], nowMs: Date.parse('2026-12-02T03:00:00Z') });
    assert.ok(p.valid && p.changes.length === 2);
    assert.deepStrictEqual(p.affected.map((a) => a.account).sort(), ['***', 'al***n']);
    assert.ok(p.schedule.length === 2 && p.schedule.every((s) => s.before === 'run' && s.after === 'pause'));
    assert.strictEqual(p.mass, false);
    const many = { accountSettings: Object.fromEntries(Array.from({ length: 6 }, (_, i) => ['user' + i + 'xx', { note: 'n' }])) };
    assert.strictEqual(cp.preview({ beforeRaw: {}, proposedRaw: { ...many, idle: { batchSize: 3 } }, validateRaw, accountNames: Object.keys(many.accountSettings) }).mass, true);
    assert.strictEqual(cp.preview({ beforeRaw: BASE, proposedRaw: BASE, validateRaw }).needsConfirm, false);
});

test('apply: validates first (a bad file never touches config.json), copies the old file, writes, reads back', () => {
    const dir = tmp(); const file = path.join(dir, 'config.json');
    fs.writeFileSync(file, j(BASE));
    const bad = cp.apply({ file, dir, proposedText: '{"idle": {"batchSize": "x"}}', validateRaw });
    assert.strictEqual(bad.ok, false);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), j(BASE));
    assert.strictEqual(cp.apply({ file, dir, proposedText: 'not json', validateRaw }).ok, false);
    assert.strictEqual(cp.apply({ file, dir, proposedText: '[1]', validateRaw }).ok, false);
    assert.deepStrictEqual(cp.history(dir), []);
    const next = j({ ...BASE, idle: { batchSize: 4 } });
    const r = cp.apply({ file, dir, proposedText: next, validateRaw });
    assert.ok(r.ok && r.backupId);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), next);
    assert.strictEqual(fs.readFileSync(path.join(dir, cp.DIR, r.backupId + '.json'), 'utf8'), j(BASE));
    assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);
    assert.deepStrictEqual(fs.readdirSync(dir).filter((n) => n.includes('.tmp-')), []);
});

test('apply: a read-back that fails puts the old content back; sealing runs before the write', () => {
    const dir = tmp(); const file = path.join(dir, 'config.json');
    fs.writeFileSync(file, j(BASE));
    let calls = 0;
    const flaky = (raw) => { calls += 1; if (calls === 2) throw new Error('disk gave back something else'); return validate(raw); };
    const r = cp.apply({ file, dir, proposedText: j({ ...BASE, idle: { batchSize: 4 } }), validateRaw: flaky });
    assert.ok(!r.ok && r.rolledBack === true && /put back/.test(r.error));
    assert.strictEqual(fs.readFileSync(file, 'utf8'), j(BASE));
    const sealed = cp.apply({ file, dir, proposedText: j({ ...BASE, backup: { password: 'plain-passphrase-of-24-chars' } }), validateRaw, seal: (raw) => ({ raw: { ...raw, backup: { password: 'vsa-enc1.SEALED' } }, changed: ['backup.password'] }) });
    assert.ok(sealed.ok && sealed.sealed[0] === 'backup.password');
    assert.ok(!fs.readFileSync(file, 'utf8').includes('plain-passphrase'));
});

test('rollback: puts back the newest copy (or a chosen one), saves what it replaces, refuses a bad copy and an unknown id; only 10 copies are kept', () => {
    const dir = tmp(); const file = path.join(dir, 'config.json');
    assert.ok(!cp.rollback({ file, dir, validateRaw }).ok);
    fs.writeFileSync(file, j(BASE));
    let t = Date.parse('2026-12-01T10:00:00Z');
    const now = () => new Date(t += 1000);
    for (let i = 1; i <= 12; i++) assert.ok(cp.apply({ file, dir, proposedText: j({ ...BASE, idle: { batchSize: i } }), validateRaw, now }).ok);
    assert.strictEqual(cp.history(dir).length, cp.KEEP);
    const r = cp.rollback({ file, dir, validateRaw, now });
    assert.ok(r.ok);
    assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).idle.batchSize, 11);
    assert.ok(r.replacedSavedAs);
    assert.ok(!cp.rollback({ file, dir, id: 'config-19990101T000000Z', validateRaw, now }).ok);
    const damaged = cp.history(dir)[0].id;
    fs.writeFileSync(path.join(dir, cp.DIR, damaged + '.json'), '{"idle":{"batchSize":"x"}}');
    const before = fs.readFileSync(file, 'utf8');
    const bad = cp.rollback({ file, dir, id: damaged, validateRaw, now });
    assert.ok(!bad.ok && /does not pass/.test(bad.error));
    assert.strictEqual(fs.readFileSync(file, 'utf8'), before);
});

test('shadow: own window beats the global one, windows cross midnight, everything is marked as a simulation, logins are masked', () => {
    const c = validate({ idle: { activeHours: { from: '22:00', to: '07:00' } }, ui: { timeZone: 'UTC' }, accountSettings: { owner1login: { activeHours: { from: '10:00', to: '11:00' } } } });
    const at = (iso) => shadow.simulateAt(c, ['owner1login', 'otherlogin'], Date.parse(iso));
    let r = at('2026-12-02T23:30:00Z');
    assert.deepStrictEqual(r.rows.map((x) => x.decision), ['pause', 'run']);
    r = at('2026-12-02T10:30:00Z');
    assert.deepStrictEqual(r.rows.map((x) => x.decision), ['run', 'pause']);
    assert.ok(r.simulated && r.rows.every((x) => x.simulated === true && /simulation/.test(x.result)));
    assert.ok(!JSON.stringify(r).includes('owner1login') && r.notSimulated.length >= 4);
    const range = shadow.simulateRange(c, ['otherlogin'], Date.parse('2026-12-02T00:00:00Z'), { hours: 24 });
    assert.deepStrictEqual(range.accounts[0].changes.map((x) => x.to), ['pause', 'run']);
    assert.strictEqual(shadow.simulateRange(c, ['otherlogin'], 0, { hours: 9999 }).hours, 168);
    assert.deepStrictEqual(shadow.compareAt(c, validate({ ui: { timeZone: 'UTC' } }), ['otherlogin'], Date.parse('2026-12-02T12:00:00Z')).map((x) => [x.before, x.after]), [['pause', 'run']]);
});

test('decision trace: stores short cleaned lines, flags simulations, rejects unknown decisions, keeps the file private and bounded', () => {
    const dir = tmp(); let n = 0;
    const tr = dt.createTrace({ dir, now: () => new Date(Date.parse('2026-12-01T10:00:00Z') + (n++) * 1000), maxLines: 6, keepLines: 3 });
    const e = tr.record({ event: 'minute-tick', subject: 'al***n', rule: 'token eyJhbGciOiJIUzI1NiJ9.abcdefghijkl.zzz outside active hours', permission: 'own settings', decision: 'pause', result: 'paused' });
    assert.ok(e.rule === '[removed]' || !e.rule.includes('eyJhbGci'));
    assert.throws(() => tr.record({ event: 'x', decision: 'maybe' }), /unknown decision/);
    assert.throws(() => tr.record({ event: '', decision: 'allow' }), /event name/);
    tr.record({ event: 'schedule-tick', decision: 'run', simulated: true, result: 'not executed (simulation)' });
    assert.strictEqual(fs.statSync(tr.file).mode & 0o777, 0o600);
    assert.ok(dt.explain(tr.recent().entries[1]).startsWith('[SIMULATION] '));
    assert.ok(!dt.explain(tr.recent().entries[0]).startsWith('[SIMULATION]'));
    assert.strictEqual(tr.recent({ simulated: true }).entries.length, 1);
    for (let i = 0; i < 8; i++) tr.record({ event: 'e' + i, decision: 'none' });
    assert.ok(tr.recent({ limit: 100 }).total <= 6);
    assert.strictEqual(tr.recent().entries.at(-1).ev, 'e7');
    fs.appendFileSync(tr.file, 'garbage line\n');
    assert.strictEqual(tr.recent().damaged, 1);
});

test('CLI end to end: preview writes nothing, apply needs --yes (and --confirm-critical), rollback undoes, trace and shadow work, no secret reaches any file', () => {
    const dir = tmp();
    const run = (...a) => spawnSync(process.execPath, [BIN, ...a], { encoding: 'utf8', timeout: 60000, env: { ...process.env, VSA_IDLE_DIR: dir, VSA_KEY_DIR: path.join(dir, 'keys') } });
    fs.writeFileSync(path.join(dir, 'config.json'), j(BASE));
    const proposed = path.join(dir, 'new.json');
    const secret = 'my-very-secret-backup-passphrase';
    fs.writeFileSync(proposed, j({ ...BASE, idle: { batchSize: 4, activeHours: { from: '08:00', to: '09:00' } }, backup: { password: secret } }));
    let r = run('config', 'preview', proposed);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(r.stdout.includes('Nothing was written') && !r.stdout.includes(secret) && r.stdout.includes('al***n'));
    assert.strictEqual(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'), j(BASE));
    r = run('config', 'apply', proposed);
    assert.notStrictEqual(r.status, 0);
    assert.strictEqual(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'), j(BASE));
    r = run('config', 'apply', proposed, '--yes');
    assert.strictEqual(r.status, 0, r.stderr + r.stdout);
    assert.ok(!fs.readFileSync(path.join(dir, 'config.json'), 'utf8').includes(secret), 'the secret is sealed in the file');
    assert.ok(run('config', 'history').stdout.includes('config-'));
    r = run('trace');
    assert.ok(r.stdout.includes('config-apply') && r.stdout.includes('ALLOW'));
    for (const f of fs.readdirSync(dir, { recursive: true })) { const p = path.join(dir, f); if (fs.statSync(p).isFile() && !p.includes('keys')) assert.ok(!fs.readFileSync(p, 'utf8').includes(secret) || p.endsWith('new.json'), p); }
    r = run('config', 'rollback', '--yes');
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'), j(BASE));
    r = run('shadow', 'schedule', '--at', '2026-12-02T03:00:00Z', '--json');
    const out = JSON.parse(r.stdout);
    assert.ok(out.simulated === true && out.range.accounts.length === 1);
    assert.strictEqual(run('shadow', 'schedule', '--at', 'nonsense').status, 2);
    assert.strictEqual(run('shadow', 'schedule', '--record', '--at', '2026-12-02T03:00:00Z').status, 0);
    assert.ok(run('trace', '--sim').stdout.includes('[SIMULATION]'));
    assert.strictEqual(run('config', 'preview', path.join(dir, 'missing.json')).status, 2);
});
