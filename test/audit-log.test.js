/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { createAuditLog, cleanData } = require('../src/audit-log');
const { createVault } = require('../src/vault');
const { tmpDir } = require('./helpers-modules');

const root = tmpDir('vsa-auditlog-');
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const mkVault = (name) => { const keys = path.join(root, name + '-keys'); fs.mkdirSync(keys, { recursive: true, mode: 0o700 }); const v = createVault({ env: { VSA_KEY_DIR: keys } }); v.rawKey('sessions'); return v; };
const fill = (log, n) => { for (let i = 0; i < n; i++) assert.strictEqual(log.append('test.event', 'cli', { i }).ok, true); };

test('chain with the Vault key: appends verify; a changed, removed, reordered or inserted line shows; the cut-off end shows only with an anchor', () => {
    const dir = path.join(root, 'a');
    const log = createAuditLog({ dir, vault: mkVault('a') });
    fill(log, 6);
    let v = log.verify();
    assert.strictEqual(v.ok, true);
    assert.deepStrictEqual(v.modes, ['hmac']);
    assert.strictEqual(fs.statSync(log.file).mode & 0o077, 0);
    const anchor = log.anchor().text;
    const original = fs.readFileSync(log.file, 'utf8').split('\n').filter(Boolean);
    const write = (lines) => fs.writeFileSync(log.file, lines.join('\n') + '\n');

    write(original.map((l, i) => (i === 2 ? l.replace('"i":2', '"i":9') : l)));
    v = log.verify(); assert.strictEqual(v.ok, false); assert.strictEqual(v.problems[0].line, 3); assert.match(v.problems[0].reason, /changed/);

    write(original.filter((l, i) => i !== 2));
    v = log.verify(); assert.strictEqual(v.ok, false); assert.match(v.problems[0].reason, /removed|number/);

    write([original[1], original[0], ...original.slice(2)]);
    assert.strictEqual(log.verify().ok, false);

    // a recomputed plain SHA-256 line cannot be inserted without the key
    const forged = JSON.parse(original[5]); forged.m = 'sha256'; forged.d = { i: 'forged' };
    write([...original.slice(0, 5), JSON.stringify(forged)]);
    assert.strictEqual(log.verify().ok, false);

    write(original.slice(0, 4));
    assert.strictEqual(log.verify().ok, true, 'a cut end alone is not visible in the chain');
    v = log.verify({ anchor });
    assert.strictEqual(v.ok, false);
    assert.match(v.problems[0].reason, /end was cut off/);
    write(original);
    assert.strictEqual(log.verify({ anchor }).ok, true);
    assert.strictEqual(log.verify({ anchor: '6:' + 'a'.repeat(64) }).ok, false);
    assert.strictEqual(log.verify({ anchor: 'junk' }).ok, false);
});

test('without the key the chain is plain SHA-256 and says so; a line written with a key cannot be checked without it and is not called ok', () => {
    const dir = path.join(root, 'b');
    const plain = createAuditLog({ dir, vault: null });
    fill(plain, 3);
    assert.deepStrictEqual(plain.verify().modes, ['sha256']);
    assert.strictEqual(plain.verify().ok, true);
    const keyed = createAuditLog({ dir, vault: mkVault('b') });
    fill(keyed, 2);
    assert.strictEqual(keyed.verify().ok, true);
    const without = createAuditLog({ dir, vault: null }).verify();
    assert.strictEqual(without.ok, false);
    assert.strictEqual(without.unverifiable, 2);
    assert.strictEqual(without.problems.length, 0, 'nothing is wrong, it just cannot be proven');
});

test('what is never written: token-, password-, code-, cookie-, hash- and key-shaped data; long text is cut; the file holds none of it', () => {
    const dir = path.join(root, 'c');
    const log = createAuditLog({ dir, vault: null });
    const token = 'vsa_' + 'A'.repeat(43);
    log.append('api.token.create', 'cli', { label: 'Grafana', token, password: 'hunter2', steamGuardCode: '12345', cookie: 'x', nested: { apiKey: 'k', ok: 'fine' }, note: 'jwt eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0.abcdefghijk', long: 'x'.repeat(500), keyfile: 'k' });
    const raw = fs.readFileSync(log.file, 'utf8');
    for (const bad of [token, 'hunter2', '12345', 'eyJhbGci', 'apiKey', 'keyfile']) assert.ok(!raw.includes(bad), bad);
    const e = log.list(1)[0];
    assert.strictEqual(e.d.label, 'Grafana');
    assert.strictEqual(e.d.nested.ok, 'fine');
    assert.strictEqual(e.d.long.length, 160);
    assert.strictEqual(cleanData(undefined), undefined);
});

test('checkpoints every 50 entries, numbering continues, a damaged JSON line is reported; export carries the head and an HMAC when the key exists', () => {
    const dir = path.join(root, 'd');
    const log = createAuditLog({ dir, vault: mkVault('d') });
    fill(log, 49);
    log.append('x', 'cli', {});
    const entries = log.list(500);
    assert.strictEqual(entries.length, 51);
    assert.strictEqual(entries[50].ev, 'checkpoint');
    assert.strictEqual(entries[50].d.count, 50);
    assert.strictEqual(log.verify().ok, true);
    const out = path.join(dir, 'export.json');
    const r = log.exportTo(out);
    assert.strictEqual(r.signed, true);
    const ex = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.strictEqual(ex.count, 51);
    assert.strictEqual(ex.intact, true);
    assert.match(ex.signature, /^[0-9a-f]{64}$/);
    fs.appendFileSync(log.file, '{ not json\n');
    assert.strictEqual(log.verify().ok, false);
});

test('a second process appending at the same time does not fork the chain', async () => {
    const dir = path.join(root, 'e');
    const script = `const {createAuditLog}=require(${JSON.stringify(path.join(__dirname, '..', 'src', 'audit-log.js'))}); const l=createAuditLog({dir:${JSON.stringify(dir)}}); for(let i=0;i<25;i++) l.append('p','p'+process.pid,{i});`;
    const { spawn } = require('node:child_process');
    await Promise.all([1, 2, 3].map(() => new Promise((res) => spawn(process.execPath, ['-e', script]).on('exit', res))));
    const v = createAuditLog({ dir }).verify();
    assert.strictEqual(v.problems.length, 0, JSON.stringify(v.problems));
    assert.ok(v.entries >= 75);
});

test('the CLI writes to the log for security operations and "audit verify" is clean; changing one byte makes it exit 3', () => {
    const { spawnSync } = require('node:child_process');
    const BIN = path.join(__dirname, '..', 'bin', 'vsa-idle.js');
    const dir = path.join(root, 'cli');
    const keys = path.join(root, 'cli-keys');
    fs.mkdirSync(dir, { recursive: true });
    fs.mkdirSync(keys, { recursive: true, mode: 0o700 });
    const run = (args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', timeout: 30000, env: Object.assign({}, process.env, { VSA_IDLE_DIR: dir, VSA_KEY_DIR: keys }) });
    const made = run(['api', 'token', 'create', 'Grafana']);
    assert.strictEqual(made.status, 0, made.stdout + made.stderr);
    const tok = /vsa_[A-Za-z0-9_-]{43}/.exec(made.stdout)[0];
    assert.strictEqual(run(['lockdown']).status, 0);
    assert.strictEqual(run(['lockdown', 'release']).status, 0);
    const listed = run(['audit', 'list']).stdout;
    assert.match(listed, /api\.token\.create/);
    assert.match(listed, /lockdown\.on/);
    assert.match(listed, /lockdown\.release/);
    assert.ok(!fs.readFileSync(path.join(dir, 'audit-log.jsonl'), 'utf8').includes(tok), 'the token value is not in the log');
    const ok = run(['audit', 'verify']);
    assert.strictEqual(ok.status, 0, ok.stdout);
    assert.match(ok.stdout, /\[ok\]/);
    assert.match(ok.stdout, /NOT checked against an anchor/);
    const anchor = run(['audit', 'anchor']).stdout.split('\n')[0].trim();
    assert.match(anchor, /^\d+:[0-9a-f]{64}$/);
    assert.strictEqual(run(['audit', 'verify', '--anchor', anchor]).status, 0);
    const file = path.join(dir, 'audit-log.jsonl');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('Grafana', 'Grafanb'));
    const bad = run(['audit', 'verify']);
    assert.strictEqual(bad.status, 3);
    assert.match(bad.stdout, /\[PROBLEM\]/);
});
