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
const rp = require('../src/repair-planner');
const { createJournal } = require('../src/journal');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-rep-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
let n = 0;
const fresh = () => { const d = path.join(root, 'd' + (++n)); fs.mkdirSync(d, { mode: 0o700 }); return d; };
const put = (d, f, t, mode = 0o600) => { fs.writeFileSync(path.join(d, f), t, { mode }); fs.chmodSync(path.join(d, f), mode); };
const get = (d, f) => fs.readFileSync(path.join(d, f), 'utf8');
const find = (p, file, action) => p.items.find((i) => i.file === file && (!action || i.action === action));
const state = (d) => fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name + ':' + get(d, e.name)).sort().join('|');

test('plan: each problem gets an item; safe ones are automatic, the rest manual with a reason; a healthy folder has none', () => {
    const d = fresh();
    put(d, 'good.json', '{"a":1}');
    assert.deepStrictEqual(rp.plan(d).items, []);
    put(d, 'settings.json', '{broken'); put(d, 'settings.json.prev', '{"ok":1}');
    put(d, 'accounts.json', '{broken');                       // no previous version
    put(d, 'audit-log.jsonl', '{"a":1}\n{"b"');               // chained: never touched
    put(d, 'account-ops.jsonl', '{"a":1}\n{"b":2}\n{"c"');    // last line cut off
    put(d, 'tokens.json', '{"x":1}', 0o644);                  // loose
    put(d, 'x.json.tmp-123', 'half'); const old = new Date(Date.now() - 7200000); fs.utimesSync(path.join(d, 'x.json.tmp-123'), old, old);
    const p = rp.plan(d);
    assert.strictEqual(find(p, 'settings.json').action, 'restore-prev'); assert.strictEqual(find(p, 'settings.json').kind, 'auto');
    assert.strictEqual(find(p, 'accounts.json').kind, 'manual'); assert.ok(find(p, 'accounts.json').will.includes('no usable previous version'));
    assert.strictEqual(find(p, 'audit-log.jsonl').kind, 'manual');
    assert.strictEqual(find(p, 'account-ops.jsonl').action, 'trim-tail');
    if (process.platform !== 'win32') assert.strictEqual(find(p, 'tokens.json', 'chmod').kind, 'auto');
    assert.strictEqual(find(p, 'x.json.tmp-123').action, 'remove-stale-temp');
    assert.ok(p.items.every((i) => i.kind === 'manual' || ['restore-prev', 'trim-tail', 'chmod', 'remove-stale-temp'].includes(i.action)));
    assert.strictEqual(state(d), state(d), 'planning is read only');
});

test('plan is a dry run: the folder is byte-identical afterwards', () => {
    const d = fresh(); put(d, 's.json', '{x'); put(d, 's.json.prev', '{"ok":1}'); put(d, 'l.jsonl', '{"a":1}\n{"b"');
    const before = state(d); rp.plan(d); rp.plan(d);
    assert.strictEqual(state(d), before);
});

test('apply: restore-prev keeps the damaged file; trim-tail keeps the old log; chmod; stale temp removed; every changed file is backed up; journal committed', () => {
    const d = fresh();
    put(d, 'settings.json', '{broken'); put(d, 'settings.json.prev', '{"ok":1}');
    put(d, 'account-ops.jsonl', '{"a":1}\n{"b":2}\n{"c"');
    put(d, 'tokens.json', '{"x":1}', 0o644);
    put(d, 'y.json.tmp-9', 'half'); const old = new Date(Date.now() - 7200000); fs.utimesSync(path.join(d, 'y.json.tmp-9'), old, old);
    put(d, 'accounts.json', '{broken');
    const j = createJournal({ dir: d });
    const r = rp.apply(d, { journal: j });
    assert.strictEqual(r.ok, true, r.reason);
    assert.strictEqual(get(d, 'settings.json'), '{"ok":1}');
    assert.ok(fs.readdirSync(d).some((f) => /^settings\.json\.damaged-\d+$/.test(f) && get(d, f) === '{broken'), 'damaged copy kept');
    assert.strictEqual(get(d, 'account-ops.jsonl'), '{"a":1}\n{"b":2}\n');
    assert.ok(fs.readdirSync(d).some((f) => /^account-ops\.jsonl\.damaged-\d+$/.test(f)));
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(path.join(d, 'tokens.json')).mode & 0o077, 0);
    assert.ok(!fs.existsSync(path.join(d, 'y.json.tmp-9')));
    assert.strictEqual(get(d, 'accounts.json'), '{broken', 'a manual item is never touched');
    assert.strictEqual(get(r.backup, 'settings.json'), '{broken'); assert.strictEqual(get(r.backup, 'y.json.tmp-9'), 'half');
    assert.strictEqual(j.all().find((t) => t.op === 'repair').state, 'committed');
    assert.deepStrictEqual(rp.plan(d).items.filter((i) => i.kind === 'auto'), []);
});

test('--only restricts to the chosen items; nothing automatic is a clean no-op; a running service refuses', () => {
    const d = fresh(); put(d, 'a.json', '{x'); put(d, 'a.json.prev', '{"a":1}'); put(d, 'b.json', '{y'); put(d, 'b.json.prev', '{"b":1}');
    const p = rp.plan(d); const idA = find(p, 'a.json').id;
    assert.strictEqual(rp.apply(d, { journal: createJournal({ dir: d }), holder: () => ({ pid: 77 }) }).ok, false);
    const r = rp.apply(d, { journal: createJournal({ dir: d }), ids: [idA] });
    assert.strictEqual(r.ok, true); assert.strictEqual(get(d, 'a.json'), '{"a":1}'); assert.strictEqual(get(d, 'b.json'), '{y');
    assert.deepStrictEqual(rp.apply(fresh(), { journal: createJournal({ dir: d }) }).applied, []);
    assert.strictEqual(rp.apply(d, {}).ok, false, 'no journal: no repair');
});

test('a failure in the middle puts every earlier step back from the backup', () => {
    const d = fresh();
    put(d, 'a.json', '{x'); put(d, 'a.json.prev', '{"a":1}');
    put(d, 'l.jsonl', '{"a":1}\n{"b"');
    const before = state(d);
    const orig = fs.copyFileSync; let calls = 0;
    // copyFileSync is used for the backups and for trim-tail's kept copy: fail the one that trim-tail makes
    fs.copyFileSync = function (a, b) { calls++; if (String(b).includes('.damaged-')) throw Object.assign(new Error('disk said no'), { code: 'EIO' }); return orig.call(fs, a, b); };
    let r; try { r = rp.apply(d, { journal: createJournal({ dir: d }) }); } finally { fs.copyFileSync = orig; }
    assert.strictEqual(r.ok, false); assert.strictEqual(r.rolledBack, true, r.reason);
    const files = fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isFile() && e.name !== 'journal.jsonl' && !e.name.includes('.damaged-')).map((e) => e.name + ':' + get(d, e.name)).sort().join('|');
    assert.strictEqual(files, before.split('|').filter((x) => !x.startsWith('journal.jsonl')).join('|'));
    assert.strictEqual(createJournal({ dir: d }).all().find((t) => t.op === 'repair').state, 'rolled-back');
});

test('CLI: db-repair is a dry run by default, refuses --apply without --yes, applies with it, and db-check is clean afterwards', () => {
    const d = fresh(); put(d, 'settings.json', '{broken'); put(d, 'settings.json.prev', '{"ok":1}'); put(d, 'accounts.json', '{broken');
    const env = Object.assign({}, process.env, { VSA_IDLE_DIR: d, VSA_KEY_DIR: path.join(root, 'k' + n) });
    const run = (...a) => spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'vsa-idle.js'), ...a], { encoding: 'utf8', timeout: 60000, env });
    const before = state(d);
    let r = run('db-repair'); assert.strictEqual(r.status, 3); assert.ok(r.stdout.includes('dry run') && r.stdout.includes('MANUAL') && r.stdout.includes('AUTOMATIC restore-prev'), r.stdout);
    assert.strictEqual(state(d), before);
    r = run('db-repair', '--apply'); assert.strictEqual(r.status, 2); assert.strictEqual(state(d), before);
    r = run('db-repair', '--apply', '--yes'); assert.strictEqual(r.status, 0, r.stdout + r.stderr); assert.ok(r.stdout.includes('Done: r'));
    assert.strictEqual(get(d, 'settings.json'), '{"ok":1}'); assert.strictEqual(get(d, 'accounts.json'), '{broken');
    r = run('db-repair', '--json'); const p = JSON.parse(r.stdout); assert.strictEqual(p.counts.auto, 0); assert.strictEqual(p.counts.manual >= 1, true); assert.strictEqual(r.status, 3, 'accounts.json is still broken');
});
