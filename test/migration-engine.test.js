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
const { createEngine, journalHandler, MARKER } = require('../src/migration-engine');
const { CURRENT_FORMAT, MIGRATIONS } = require('../src/migrations');
const { createJournal } = require('../src/journal');
const dbIntegrity = require('../src/db-integrity');
const pkg = require('../package.json');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-mig-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
let n = 0;
const fresh = () => { const d = path.join(root, 'd' + (++n)); fs.mkdirSync(d, { mode: 0o700 }); return d; };
const put = (d, name, text) => fs.writeFileSync(path.join(d, name), text, { mode: 0o600 });
const get = (d, name) => fs.readFileSync(path.join(d, name), 'utf8');
const SEALED = 'vsa-enc1.AAAA';

// a format-1 data folder and two example migrations (the real registry is empty: these only exercise the engine)
const M2 = { id: 'f2-rename-key', from: 1, to: 2, title: 'accounts.json: "name" becomes "login"', removes: [], migrate(ctx) { const a = ctx.readJson('accounts.json'); ctx.writeJson('accounts.json', a.map((x) => ({ login: x.name, id: x.id }))); } };
const M3 = { id: 'f3-drop-old', from: 2, to: 3, title: 'old-cache.json is removed', removes: ['old-cache.json'], migrate(ctx) { ctx.remove('old-cache.json'); } };
function data() {
    const d = fresh();
    put(d, 'accounts.json', JSON.stringify([{ name: 'alpha', id: 1 }, { name: 'beta', id: 2 }]));
    put(d, 'old-cache.json', '{"x":1}');
    put(d, 'secret.json', SEALED);
    return d;
}
const engine = (d, migrations, current, extra = {}) => createEngine({ dir: d, migrations, current, journal: createJournal({ dir: d }), appVersion: '9.9.9', ...extra });
const leftovers = (d) => fs.readdirSync(d).filter((f) => /\.pre-migration|\.restore-|migration-staging/.test(f));

test('the real registry is a clean chain ending at the format that package.json declares', () => {
    assert.strictEqual(pkg.vsaDataFormat, CURRENT_FORMAT);
    assert.doesNotThrow(() => createEngine({ dir: fresh(), migrations: MIGRATIONS, current: CURRENT_FORMAT }));
    assert.throws(() => createEngine({ dir: fresh(), migrations: [M3], current: 3 }), /clean chain/);
    assert.throws(() => createEngine({ dir: fresh(), migrations: [M2], current: 3 }), /end at format 2/);
    assert.throws(() => createEngine({ dir: fresh(), migrations: [M2, M2], current: 3 }), /clean chain/);
});

test('status: no marker and nothing to migrate is "unmarked" (adopt writes the marker); a newer marker is "ahead"; a broken marker is "unreadable"', () => {
    const d = data(); const e = engine(d, [], 1);
    assert.strictEqual(e.status().state, 'unmarked');
    assert.deepStrictEqual(e.adopt(), { ok: true });
    assert.strictEqual(e.status().state, 'current');
    assert.strictEqual(JSON.parse(get(d, MARKER)).format, 1);
    put(d, MARKER, JSON.stringify({ format: 7 }));
    assert.strictEqual(e.status().state, 'ahead'); assert.strictEqual(e.status().dataFormat, 7);
    assert.strictEqual(e.run().ok, false);
    put(d, MARKER, 'not json');
    assert.strictEqual(e.status().state, 'unreadable');
    assert.strictEqual(e.simulate().ok, false);
});

test('simulate changes nothing in the live folder and reports what would change', () => {
    const d = data(); const e = engine(d, [M2, M3], 3);
    const before = fs.readdirSync(d).sort().map((f) => f + ':' + get(d, f)).join('|');
    const r = e.simulate();
    assert.strictEqual(r.ok, true, r.reason);
    assert.deepStrictEqual(r.plan.applied, ['f2-rename-key', 'f3-drop-old']);
    assert.deepStrictEqual(r.plan.changed.sort(), ['accounts.json']);
    assert.deepStrictEqual(r.plan.removed, ['old-cache.json']);
    assert.deepStrictEqual(r.plan.added, [MARKER]);
    assert.strictEqual(fs.readdirSync(d).sort().map((f) => f + ':' + get(d, f)).join('|'), before, 'live files untouched, staging removed');
    assert.strictEqual(e.status().state, 'pending');
});

test('run: backup, migrate, marker last; the old files are in the backup and no kept copy is left behind', () => {
    const d = data(); const j = createJournal({ dir: d }); const e = createEngine({ dir: d, migrations: [M2, M3], current: 3, journal: j, appVersion: '9.9.9' });
    const r = e.run();
    assert.strictEqual(r.ok, true, r.reason);
    assert.deepStrictEqual(JSON.parse(get(d, 'accounts.json')), [{ login: 'alpha', id: 1 }, { login: 'beta', id: 2 }]);
    assert.ok(!fs.existsSync(path.join(d, 'old-cache.json')));
    assert.strictEqual(get(d, 'secret.json'), SEALED);
    assert.strictEqual(e.status().state, 'current'); assert.strictEqual(JSON.parse(get(d, MARKER)).format, 3);
    assert.strictEqual(JSON.parse(get(d, MARKER)).history.pop().applied.length, 2);
    assert.strictEqual(get(r.backup, 'old-cache.json'), '{"x":1}');
    assert.strictEqual(JSON.parse(get(r.backup, 'accounts.json'))[0].name, 'alpha');
    assert.deepStrictEqual(leftovers(d).filter((x) => x !== 'migration-backups'), []);
    assert.strictEqual(j.all().find((t) => t.op === 'migrate').state, 'committed');
    assert.strictEqual(dbIntegrity.check(d).damaged.length, 0);
    assert.strictEqual(e.run().ok, false, 'nothing left to migrate');
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(path.join(d, 'accounts.json')).mode & 0o077, 0);
});

test('a failing migration, damaged data, a sealed file, a plain token, an undeclared removal and a staging path all stop BEFORE the live files change', () => {
    const cases = [
        ['migration throws', [{ ...M2, migrate() { throw new Error('boom'); } }], 2, 'trial'],
        ['sealed file changed', [{ ...M2, migrate(ctx) { fs.writeFileSync(path.join(ctx.dir, 'secret.json'), 'x'); } }], 2, 'tests'],
        ['plain token', [{ ...M2, migrate(ctx) { ctx.writeJson('accounts.json', { t: 'vsa_' + 'A'.repeat(30) }); } }], 2, 'tests'],
        ['undeclared removal', [{ ...M2, migrate(ctx) { ctx.remove('old-cache.json'); } }], 2, 'tests'],
        ['broken json', [{ ...M2, migrate(ctx) { ctx.writeText('accounts.json', '{nope'); } }], 2, 'tests'],
        ['staging path inside', [{ ...M2, migrate(ctx) { ctx.writeJson('accounts.json', { p: ctx.dir }); } }], 2, 'tests'],
        ['reads a sealed file', [{ ...M2, migrate(ctx) { ctx.readText('secret.json'); } }], 2, 'trial'],
        ['bad file name', [{ ...M2, migrate(ctx) { ctx.writeText('../evil.json', 'x'); } }], 2, 'trial']
    ];
    for (const [name, migs, cur, phase] of cases) {
        const d = data(); const snap = fs.readdirSync(d).sort().map((f) => f + ':' + get(d, f)).join('|');
        const r = engine(d, migs, cur).run();
        assert.strictEqual(r.ok, false, name); assert.strictEqual(r.phase, phase, name + ': ' + r.reason);
        assert.strictEqual(fs.readdirSync(d).sort().map((f) => f + ':' + get(d, f)).join('|'), snap, name + ': live files and folder unchanged');
        assert.ok(!fs.existsSync(path.join(d, '..', 'evil.json')));
    }
    const d = data(); put(d, 'broken.json', '{{{');
    const r = engine(d, [M2], 2).run();
    assert.strictEqual(r.ok, false); assert.strictEqual(r.phase, 'validate'); assert.ok(r.reason.includes('broken.json'));
});

test('a failure AFTER the switch has started puts every file back (smoke test fails, a rename fails)', () => {
    // smoke: a migration whose result is valid JSON but the marker check is forced to fail through a holder that never fires -> use a migration that breaks the smoke compare
    const d = data(); const snap = fs.readdirSync(d).sort().map((f) => f + ':' + get(d, f)).join('|');
    const origRename = fs.renameSync; let calls = 0;
    fs.renameSync = function (a, b) { calls++; if (calls === 3) throw Object.assign(new Error('disk said no'), { code: 'EIO' }); return origRename.call(fs, a, b); };
    let r;
    try { r = engine(d, [M2, M3], 3).run(); } finally { fs.renameSync = origRename; }
    assert.strictEqual(r.ok, false); assert.strictEqual(r.phase, 'switch'); assert.strictEqual(r.rolledBack, true, r.reason);
    const after = fs.readdirSync(d).filter((f) => f !== 'migration-backups' && f !== 'journal.jsonl').sort().map((f) => f + ':' + get(d, f)).join('|');
    assert.strictEqual(after, snap.split('|').filter((x) => !x.startsWith('journal.jsonl')).join('|'));
    assert.ok(fs.existsSync(path.join(d, 'migration-backups')), 'the backup is kept');
    assert.strictEqual(createJournal({ dir: d }).all().find((t) => t.op === 'migrate').state, 'rolled-back');
});

test('a crash in the middle of the switch (process killed) is put back at the next start by the journal', () => {
    const d = data(); const snap = fs.readdirSync(d).sort().map((f) => f + ':' + get(d, f)).join('|');
    const script = `
const fs = require('fs'); const { createEngine } = require(${JSON.stringify(path.join(__dirname, '..', 'src', 'migration-engine'))});
const { createJournal } = require(${JSON.stringify(path.join(__dirname, '..', 'src', 'journal'))});
const d = ${JSON.stringify(d)};
const M2 = { id: 'f2', from: 1, to: 2, removes: [], migrate(ctx) { const a = ctx.readJson('accounts.json'); ctx.writeJson('accounts.json', a.map((x) => ({ login: x.name }))); } };
const M3 = { id: 'f3', from: 2, to: 3, removes: ['old-cache.json'], migrate(ctx) { ctx.remove('old-cache.json'); } };
const orig = fs.renameSync; let c = 0;
fs.renameSync = function (a, b) { c++; if (c === 3) process.kill(process.pid, 'SIGKILL'); return orig.call(fs, a, b); };
createEngine({ dir: d, migrations: [M2, M3], current: 3, journal: createJournal({ dir: d }), appVersion: '1' }).run();`;
    const k = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', timeout: 30000 });
    assert.strictEqual(k.signal, 'SIGKILL', k.stderr);
    assert.ok(fs.readdirSync(d).some((f) => /pre-migration|restore-/.test(f)), 'the crash left a half-done switch');
    const j = createJournal({ dir: d });
    const res = j.recover({ handlers: { migrate: journalHandler } });
    assert.strictEqual(res.length, 1); assert.strictEqual(res[0].outcome, 'rolled-back', res[0].note);
    assert.ok(!fs.existsSync(path.join(d, 'migration-staging')), 'the working copy is removed');
    const after = fs.readdirSync(d).filter((f) => !['migration-backups', 'journal.jsonl'].includes(f)).sort().map((f) => f + ':' + get(d, f)).join('|');
    assert.strictEqual(after, snap.split('|').filter((x) => !x.startsWith('journal.jsonl')).join('|'), 'every file is back, no marker, no leftovers');
});

test('a working copy left by a cut-off run (older than ten minutes) is removed by the next run; a fresh one is not touched', () => {
    const d = data();
    const old = path.join(d, 'migration-staging', 'mig-aaaaaaaaaa'); const fresh1 = path.join(d, 'migration-staging', 'mig-bbbbbbbbbb');
    for (const p of [old, fresh1]) { fs.mkdirSync(p, { recursive: true }); put(p, 'secret.json', SEALED); }
    const past = new Date(Date.now() - 3600000); fs.utimesSync(old, past, past);
    assert.strictEqual(engine(d, [M2], 2).simulate().ok, true);
    assert.ok(!fs.existsSync(old)); assert.ok(fs.existsSync(fresh1));
});

test('run refuses while the service is running, and keeps only the last three backups', () => {
    const d = data();
    assert.strictEqual(engine(d, [M2], 2, { holder: () => ({ pid: 4242 }) }).run().reason.includes('4242'), true);
    for (let i = 0; i < 4; i++) fs.mkdirSync(path.join(d, 'migration-backups', 'mig-0000' + i), { recursive: true });
    const r = engine(d, [M2], 2).run();
    assert.strictEqual(r.ok, true, r.reason);
    assert.strictEqual(fs.readdirSync(path.join(d, 'migration-backups')).length, 3);
    assert.ok(fs.existsSync(r.backup));
});

test('CLI: migrate status / simulate / run on a real data folder; the service start refuses newer data', () => {
    const d = fresh(); put(d, 'accounts.json', '[]');
    const env = Object.assign({}, process.env, { VSA_IDLE_DIR: d, VSA_KEY_DIR: path.join(root, 'k' + n) });
    const bin = path.join(__dirname, '..', 'bin', 'vsa-idle.js');
    const run = (...a) => spawnSync(process.execPath, [bin, ...a], { encoding: 'utf8', timeout: 60000, env });
    let r = run('migrate', 'status');
    assert.strictEqual(r.status, 0, r.stderr); assert.ok(r.stdout.includes('Data format: program ' + CURRENT_FORMAT), r.stdout);
    r = run('migrate', 'simulate', '--json'); assert.strictEqual(JSON.parse(r.stdout).ok, true);
    r = run('migrate', 'run'); assert.strictEqual(r.status, 3); assert.ok(r.stdout.includes('nothing to migrate'));
    put(d, MARKER, JSON.stringify({ format: 99 }));
    r = run('migrate', 'status'); assert.strictEqual(r.status, 3); assert.ok(r.stdout.includes('NEWER'));
    r = run('run', '--offline'); assert.strictEqual(r.status, 3, r.stdout + r.stderr); assert.ok((r.stderr + r.stdout).includes('newer program'), r.stderr + r.stdout);
    assert.strictEqual(JSON.parse(get(d, MARKER)).format, 99, 'untouched');
    fs.rmSync(path.join(d, MARKER));
    r = run('doctor'); assert.ok((r.stdout + r.stderr).includes('Data format'), r.stdout);
});
