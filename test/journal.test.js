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
const { writeAtomic } = require('../src/atomic-write');
const { createJournal, FILE } = require('../src/journal');
const db = require('../src/db-integrity');
const backup = require('../src/backup');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-jr-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
let n = 0;
const fresh = () => { const d = path.join(root, 'd' + (++n)); fs.mkdirSync(d, { recursive: true }); return d; };
const DEAD_PID = 2147483646;

test('atomic write: whole new content, private mode, no temporary file left; a failed write leaves the old file and removes the temporary one', () => {
    const d = fresh();
    const f = path.join(d, 'a.json');
    writeAtomic(f, '{"a":1}\n');
    writeAtomic(f, '{"a":2}\n');
    assert.strictEqual(fs.readFileSync(f, 'utf8'), '{"a":2}\n');
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(f).mode & 0o077, 0);
    assert.deepStrictEqual(fs.readdirSync(d), ['a.json']);
    const asDir = path.join(d, 'sub');
    fs.mkdirSync(asDir);
    assert.throws(() => writeAtomic(asDir, 'x'));
    assert.deepStrictEqual(fs.readdirSync(d).sort(), ['a.json', 'sub'], 'no temporary file after a failed rename');
});

test('journal: begin, steps, commit are written in order; secrets in meta are dropped; a cut-off last line is ignored', () => {
    const d = fresh();
    const j = createJournal({ dir: d });
    const t = j.begin('demo', { count: 2, token: 'SECRET-VALUE', password: 'x', note: 'ok' });
    t.step('one', { file: 'a' });
    t.step('two');
    t.commit();
    t.commit(); // a second end is ignored
    const all = j.all();
    assert.strictEqual(all.length, 1);
    assert.strictEqual(all[0].state, 'committed');
    assert.deepStrictEqual(all[0].steps.map((s) => s.name), ['one', 'two']);
    assert.ok(!fs.readFileSync(path.join(d, FILE), 'utf8').includes('SECRET-VALUE'));
    assert.strictEqual(all[0].meta.note, 'ok');
    assert.throws(() => t.step('late'), /already ended/);
    fs.appendFileSync(path.join(d, FILE), '{"v":1,"ev":"begin","id":"cut');
    assert.strictEqual(createJournal({ dir: d }).all().length, 1);
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(path.join(d, FILE)).mode & 0o077, 0);
});

function crashed(d, op, steps = []) {
    const lines = [{ v: 1, at: 1, ev: 'begin', id: 'tx-dead', op, meta: {}, pid: DEAD_PID, session: 'zzzz' }].concat(steps.map((s) => Object.assign({ v: 1, at: 2, ev: 'step', id: 'tx-dead' }, s)));
    fs.writeFileSync(path.join(d, FILE), lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
}

test('journal recovery: a transaction of a dead process is rolled back by its handler, "completed" ones are committed, unknown ones are marked interrupted and are NOT repeated; a live process is left alone', () => {
    const d = fresh();
    crashed(d, 'unknown-op');
    const j = createJournal({ dir: d });
    assert.strictEqual(j.open().length, 1);
    const r = j.recover({ handlers: {} });
    assert.strictEqual(r[0].outcome, 'interrupted');
    assert.strictEqual(j.needsLook().length, 1);
    assert.strictEqual(j.open().length, 0, 'not recovered twice');
    assert.strictEqual(j.resolve('tx-dead', 'looked').ok, true);
    assert.strictEqual(j.needsLook().length, 0);
    assert.strictEqual(j.resolve('tx-dead').ok, false);

    const e = fresh();
    crashed(e, 'x', [{ step: 'all-done' }]);
    assert.strictEqual(createJournal({ dir: e }).recover({ handlers: { x: { completed: (t) => t.steps.some((s) => s.name === 'all-done'), rollback: () => { throw new Error('must not run'); } } } })[0].outcome, 'committed');

    const f = fresh();
    crashed(f, 'y');
    let called = 0;
    assert.strictEqual(createJournal({ dir: f }).recover({ handlers: { y: { rollback: () => { called++; return { ok: false, note: 'disk error' }; } } } })[0].outcome, 'interrupted');
    assert.strictEqual(called, 1);
    const g = fresh();
    crashed(g, 'z');
    assert.strictEqual(createJournal({ dir: g }).recover({ handlers: { z: { rollback: () => { throw new Error('boom'); } } } })[0].outcome, 'interrupted');

    // the transaction of THIS process (alive) is not "open" for anyone else
    const h = fresh();
    const live = createJournal({ dir: h });
    live.begin('busy');
    assert.strictEqual(createJournal({ dir: h }).open().length, 0);
});

test('journal compaction: a big journal is cut to the last ended transactions, but never while one is open', () => {
    const d = fresh();
    const j = createJournal({ dir: d });
    const big = 'x'.repeat(300);
    for (let i = 0; i < 1800; i++) { const t = j.begin('bulk', { note: big }); t.commit(); }
    assert.ok(fs.statSync(path.join(d, FILE)).size > 512 * 1024);
    const open = j.begin('open-one');
    assert.strictEqual(j.compact(), false);
    open.commit();
    assert.strictEqual(j.compact(), true);
    assert.ok(j.all().length <= 150);
});

function setup() {
    const dirs = { vsa: path.join(root, 'r' + (++n), 'vsa'), r4rConfig: path.join(root, 'r' + n, 'r4r') };
    fs.mkdirSync(dirs.vsa, { recursive: true }); fs.mkdirSync(dirs.r4rConfig, { recursive: true });
    fs.writeFileSync(path.join(dirs.vsa, 'state.json'), '{"old":"state"}');
    fs.writeFileSync(path.join(dirs.vsa, 'stats.json'), '{"old":"stats"}');
    const files = [{ path: 'vsa/state.json', data: Buffer.from('{"new":"state"}') }, { path: 'vsa/stats.json', data: Buffer.from('{"new":"stats"}') }, { path: 'vsa/goals.json', data: Buffer.from('{"new":"goals"}') }];
    return { dirs, files };
}

test('restore with a journal: success is committed in the journal; the in-process undo is recorded as rolled back', () => {
    const t = setup();
    const j = createJournal({ dir: t.dirs.vsa });
    assert.strictEqual(backup.apply(t.files, backup.plan(t.files, t.dirs), null, j), 3);
    assert.strictEqual(j.all()[0].state, 'committed');
    assert.ok(j.all()[0].steps.some((s) => s.name === 'all-renamed'));
    const u = setup();
    const ju = createJournal({ dir: u.dirs.vsa });
    assert.throws(() => backup.apply(u.files, backup.plan(u.files, u.dirs), (step, i) => { if (step === 'commit' && i === 1) throw new Error('disk full'); }, ju), /undone/);
    assert.strictEqual(ju.all()[0].state, 'rolled-back');
    assert.strictEqual(fs.readFileSync(path.join(u.dirs.vsa, 'state.json'), 'utf8'), '{"old":"state"}');
});

test('CRASH in the middle of a restore (process killed after the first file was moved): the next recovery puts every file back, removes the temporary files and the new file that did not exist before', { skip: process.platform === 'win32' }, () => {
    const t = setup();
    const script = `
        const backup = require(${JSON.stringify(path.join(__dirname, '..', 'src', 'backup.js'))});
        const { createJournal } = require(${JSON.stringify(path.join(__dirname, '..', 'src', 'journal.js'))});
        const t = JSON.parse(process.env.T);
        const files = t.files.map((f) => ({ path: f.path, data: Buffer.from(f.data) }));
        const j = createJournal({ dir: t.dirs.vsa });
        backup.apply(files, backup.plan(files, t.dirs), (step, i) => { if (step === 'commit' && i === 1) process.kill(process.pid, 'SIGKILL'); }, j);
    `;
    const r = spawnSync(process.execPath, ['-e', script], { env: Object.assign({}, process.env, { T: JSON.stringify({ dirs: t.dirs, files: t.files.map((f) => ({ path: f.path, data: f.data.toString() })) }) }) });
    assert.strictEqual(r.signal, 'SIGKILL');
    // the half-done state: the first two moved (new content in place), the third was only staged
    assert.strictEqual(fs.readFileSync(path.join(t.dirs.vsa, 'state.json'), 'utf8'), '{"new":"state"}');
    assert.strictEqual(fs.readFileSync(path.join(t.dirs.vsa, 'stats.json'), 'utf8'), '{"new":"stats"}');
    assert.ok(fs.readdirSync(t.dirs.vsa).some((x) => /\.restore-/.test(x)), 'staged temporary files are lying around');
    const before = db.check(t.dirs.vsa, { now: () => Date.now() + 3600000 });
    assert.ok(before.staleTemp.length >= 1, 'db-check sees them');
    assert.strictEqual(before.journal.open, 1);

    const j = createJournal({ dir: t.dirs.vsa });
    const res = j.recover({ handlers: { restore: backup.restoreJournalHandler } });
    assert.strictEqual(res[0].outcome, 'rolled-back', JSON.stringify(res));
    assert.strictEqual(fs.readFileSync(path.join(t.dirs.vsa, 'state.json'), 'utf8'), '{"old":"state"}');
    assert.strictEqual(fs.readFileSync(path.join(t.dirs.vsa, 'stats.json'), 'utf8'), '{"old":"stats"}');
    assert.ok(!fs.existsSync(path.join(t.dirs.vsa, 'goals.json')), 'a file that did not exist before is not left behind');
    assert.deepStrictEqual(fs.readdirSync(t.dirs.vsa).filter((x) => /\.(restore-|before-restore)/.test(x)), []);
    assert.strictEqual(j.open().length, 0);
});

test('a stale .before-restore copy from an earlier restore is never put back by a rollback and never overwritten', () => {
    const t = setup();
    fs.writeFileSync(path.join(t.dirs.vsa, 'state.json.before-restore'), 'ANCIENT');
    backup.apply(t.files, backup.plan(t.files, t.dirs), null, createJournal({ dir: t.dirs.vsa }));
    assert.strictEqual(fs.readFileSync(path.join(t.dirs.vsa, 'state.json.before-restore'), 'utf8'), 'ANCIENT');
    assert.ok(fs.readdirSync(t.dirs.vsa).some((x) => /^state\.json\.before-restore-/.test(x)));
});

test('db-check: whole, sealed, damaged, cut-off last line, stale temporary files, loose permissions; cleaning removes only old temporary files', () => {
    const d = fresh();
    fs.writeFileSync(path.join(d, 'config.json'), '{"a":1}', { mode: 0o600 });
    fs.writeFileSync(path.join(d, 'tokens.json'), 'vsa-enc1.AAAA', { mode: 0o600 });
    fs.writeFileSync(path.join(d, 'stats.json'), '{"a":', { mode: 0o600 });
    fs.writeFileSync(path.join(d, 'empty.json'), '', { mode: 0o600 });
    fs.writeFileSync(path.join(d, 'log.jsonl'), '{"a":1}\n{"a":2}\n{"a":', { mode: 0o600 });
    fs.writeFileSync(path.join(d, 'bad.jsonl'), '{"a":1}\nnope\n{"a":2}\n', { mode: 0o600 });
    fs.writeFileSync(path.join(d, 'state.json.tmp-123'), 'x');
    fs.writeFileSync(path.join(d, 'goals.json.damaged-5'), 'x');
    fs.writeFileSync(path.join(d, 'goals.json.prev'), '{}');
    if (process.platform !== 'win32') fs.chmodSync(path.join(d, 'config.json'), 0o644);
    const r = db.check(d, { now: () => Date.now() + 2 * 3600000 });
    assert.strictEqual(r.sealed, 1);
    assert.deepStrictEqual(r.damaged.map((x) => x.split(' ')[0]).sort(), ['bad.jsonl', 'empty.json', 'stats.json']);
    assert.deepStrictEqual(r.cutOff, ['log.jsonl']);
    assert.deepStrictEqual(r.staleTemp, ['state.json.tmp-123']);
    assert.strictEqual(r.leftovers.damaged.length, 1);
    if (process.platform !== 'win32') assert.deepStrictEqual(r.loose, ['config.json']);
    const rows = db.rows(r);
    assert.strictEqual(rows.find((x) => x.name === 'Data files').status, 'fail');
    assert.ok(rows.some((x) => x.name === 'Interrupted writes'));
    assert.deepStrictEqual(db.cleanLeftovers(d, { now: () => Date.now() + 2 * 3600000 }), ['state.json.tmp-123']);
    assert.ok(fs.existsSync(path.join(d, 'goals.json.damaged-5')) && fs.existsSync(path.join(d, 'goals.json.prev')));
    assert.strictEqual(db.check(path.join(d, 'nope')).error, 'the data folder does not exist yet');
});

test('CLI: db-check (exit 3 on a damaged file), journal list / open / recover / resolve, doctor shows the data-file rows', () => {
    const d = fresh();
    const BIN = path.join(__dirname, '..', 'bin', 'vsa-idle.js');
    const run = (args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', timeout: 30000, env: Object.assign({}, process.env, { VSA_IDLE_DIR: d, VSA_KEY_DIR: path.join(root, 'keys' + n) }) });
    fs.writeFileSync(path.join(d, 'config.json'), '{}', { mode: 0o600 });
    const ok = run(['db-check']);
    assert.strictEqual(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /state files read/);
    fs.writeFileSync(path.join(d, 'goals.json'), '{broken', { mode: 0o600 });
    const bad = run(['db-check']);
    assert.strictEqual(bad.status, 3);
    assert.match(bad.stdout, /goals\.json \(not valid JSON\)/);
    fs.rmSync(path.join(d, 'goals.json'));
    assert.match(run(['journal']).stdout, /No operation was written down yet/);
    crashed(d, 'mystery');
    const open = run(['journal', 'open']);
    assert.strictEqual(open.status, 0);
    assert.match(open.stdout, /tx-dead/);
    const rec = run(['journal', 'recover']);
    assert.match(rec.stdout, /interrupted/);
    assert.strictEqual(run(['journal', 'open']).status, 3);
    assert.match(run(['doctor', '--offline']).stdout, /Transaction journal/);
    assert.strictEqual(run(['journal', 'resolve', 'tx-dead', 'looked']).status, 0);
    assert.match(run(['journal', 'open']).stdout, /No operation is waiting/);
});
