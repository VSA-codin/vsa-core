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
const dg = require('../src/data-governance');
const backup = require('../src/backup');

const ROOT = path.join(__dirname, '..');
const G = dg.load(ROOT);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-dg-'));
const walk = (dir, out = []) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p, out); else if (e.name.endsWith('.js')) out.push(p); } return out; };
const SOURCE = [...walk(path.join(ROOT, 'src')), ...walk(path.join(ROOT, 'bin'))];
const stripComments = (t) => t.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n').replace(/\s\/\/ .*$/gm, '');

test('the shipped inventory, flow map and privacy list are valid', () => {
    assert.deepStrictEqual(G.problems, []);
    assert.ok(G.inventory.length >= 55 && G.flows.length >= 14 && G.privacy.length >= 9);
});

test('every data file name the code writes is classified (a new file without an inventory entry fails this test)', () => {
    const names = new Set(G.inventory.map((f) => f.name));
    const found = new Set();
    for (const f of SOURCE) for (const m of stripComments(fs.readFileSync(f, 'utf8')).matchAll(/'([a-z0-9][a-z0-9-]*\.(?:json|jsonl|db|salt))'/g)) found.add(m[1]);
    const notData = new Set(['steam-integrations.json', 'scorecard.json', 'deployment-profiles.json', 'incident-playbooks.json', 'conformance.json', 'release-log.json', 'module.json', 'permissions.json', 'privacy.json', 'config.example.json', 'config-redacted.json', 'release-waivers.json', 'release-attestations.json', 'audit-allowlist.json']); // config-redacted.json: a file INSIDE a support bundle, not a data file; // module.json: read from a module folder; example file is documentation
    const missing = [...found].filter((n) => !names.has(n) && !notData.has(n));
    assert.deepStrictEqual(missing, [], 'add these to data-inventory.json: ' + missing.join(', '));
    const dirs = new Set();
    for (const f of SOURCE) for (const m of stripComments(fs.readFileSync(f, 'utf8')).matchAll(/'((?:[a-z]+-)+(?:backups|staging|history|installed))'/g)) dirs.add(m[1] + '/');
    const moduleIds = new Set(fs.readdirSync(path.join(ROOT, 'modules')).map((x) => x + '/')); // 'resource-history' is a module name, not a data folder
    for (const d of dirs) if (!moduleIds.has(d)) assert.ok(names.has(d), d + ' is a folder the code makes but the inventory does not list it');
});

test('"in backup" and "sealed" in the inventory agree with the backup code', () => {
    const data = G.inventory.filter((f) => f.location === 'data folder');
    for (const f of data) assert.strictEqual(backup.VSA_FILES.includes(f.name), f.inBackup, f.name + ': inBackup must match VSA_FILES in src/backup.js');
    for (const n of backup.VSA_FILES) assert.ok(G.inventory.some((f) => f.name === n), n + ' is backed up but not in the inventory');
    for (const f of G.inventory.filter((x) => x.sealed && x.name !== 'web-token')) { // web-token is sealed by src/store.js (AAD sessions|vsa/web-token), not part of backups
        const key = f.location === 'data folder' ? 'vsa/' + f.name : f.name === 'qr-sessions.json' ? 'r4r-config/panel/' + f.name : 'r4r-config/' + f.name;
        const k = backup.secretKind(key);
        assert.ok(k && k.type === 'file', f.name + ' is marked sealed but the backup code does not treat ' + key + ' as a sealed file');
        assert.strictEqual(k.domain, f.sealed, f.name + ': the key domain differs');
    }
    for (const n of ['tokens.json', 'rep4rep.json', 'account-keys.json', 'rep4rep-key']) assert.ok(G.inventory.find((f) => f.name === n).sealed, n + ' is sealed by the backup code and must say so');
});

test('every internet host named in the code is in the flow map (or is not a connection)', () => {
    const known = new Set(dg.allHosts(G.flows));
    const notConnections = new Set(['www.w3.org', '127.0.0.1', 'localhost', 'panel.invalid', 'github.com']); // an SVG namespace, local addresses, and the project link written into the broker's User-Agent text
    const seen = new Set();
    for (const f of SOURCE) { const t = stripComments(fs.readFileSync(f, 'utf8')); for (const m of t.matchAll(/https?:\/\/([a-zA-Z0-9.-]+)/g)) seen.add(m[1]); for (const m of t.matchAll(/host: '([a-z0-9.-]+)'/g)) seen.add(m[1]); }
    const unlisted = [...seen].filter((h) => !known.has(h) && !notConnections.has(h));
    assert.deepStrictEqual(unlisted, [], 'add these hosts to a flow in data-flows.json: ' + unlisted.join(', '));
});

test('every x.y.0 version since 0.63.0 in the changelog has a privacy entry that says whether it added a connection', () => {
    const log = fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8');
    const versions = [...log.matchAll(/^## (0\.(\d+)\.0)$/gm)].filter((m) => Number(m[2]) >= 63).map((m) => m[1]);
    assert.ok(versions.length >= 9);
    for (const v of versions) assert.ok(G.privacy.some((p) => p.version === v), v + ' has no entry in privacy-changes.json');
});

test('compare lists the versions after FROM up to TO in order', () => {
    assert.deepStrictEqual(dg.compare(G.privacy, '0.66.0', '0.68.0').map((v) => v.version), ['0.67.0', '0.68.0']);
    assert.strictEqual(dg.compare(G.privacy, '1.0.0').length, 0);
    assert.strictEqual(dg.compare(G.privacy, '0.62.0')[0].version, '0.63.0');
});

test('validation rejects a Secret kept in plain text, a bad class, a missing field, a bad host, a version without a connection statement', () => {
    const root = tmp();
    const write = (inv, flows, priv) => { fs.writeFileSync(path.join(root, 'data-inventory.json'), JSON.stringify({ files: inv })); fs.writeFileSync(path.join(root, 'data-flows.json'), JSON.stringify({ flows })); fs.writeFileSync(path.join(root, 'privacy-changes.json'), JSON.stringify({ versions: priv })); };
    const f = { name: 'a.json', class: 'Private', location: 'data folder', contents: 'something', protection: 'plain text', inBackup: false, retention: 'forever' };
    const fl = { id: 'one-flow', source: 'source', component: 'component', destination: 'destination', purpose: 'purpose', dataClass: 'Public', consent: 'consent', canDisable: 'disable' };
    const pv = { version: '1.0.0', changes: [{ kind: 'new-connection', text: 'none' }] };
    write([f], [fl], [pv]); assert.deepStrictEqual(dg.load(root).problems, []);
    write([{ ...f, class: 'Secret' }], [fl], [pv]); assert.ok(dg.load(root).problems.some((p) => /cannot be plain/.test(p)));
    write([{ ...f, class: 'Huge' }], [fl], [pv]); assert.ok(dg.load(root).problems.some((p) => /class must be/.test(p)));
    write([{ ...f, retention: '' }], [fl], [pv]); assert.ok(dg.load(root).problems.some((p) => /retention/.test(p)));
    write([f], [{ ...fl, hosts: ['bad host!'] }], [pv]); assert.ok(dg.load(root).problems.some((p) => /host name/.test(p)));
    write([f], [fl], [{ version: '1.0.0', changes: [{ kind: 'new-storage', text: 'x' }] }]); assert.ok(dg.load(root).problems.some((p) => /connection/.test(p)));
    write([f, f], [fl], [pv]); assert.ok(dg.load(root).problems.some((p) => /duplicate/.test(p)));
});

test('scan finds plain secrets, loose modes, unclassified files and leftovers; sealed files and folders pass', () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, 'tokens.json'), '{"a":"plain"}', { mode: 0o600 });
    fs.writeFileSync(path.join(dir, 'account-keys.json'), 'vsa-enc1.abcdef', { mode: 0o600 });
    fs.writeFileSync(path.join(dir, 'state.json'), '{}', { mode: 0o644 });
    fs.writeFileSync(path.join(dir, 'mystery.txt'), 'x'); fs.writeFileSync(path.join(dir, 'tokens.json.prev'), 'old'); fs.writeFileSync(path.join(dir, 'config.json.tmp-123'), 'x');
    fs.mkdirSync(path.join(dir, 'config-backups')); fs.writeFileSync(path.join(dir, 'avatar-abc123.jpg'), 'x', { mode: 0o600 });
    const r = dg.scan(dir, G.inventory);
    assert.deepStrictEqual(r.plainSecrets, ['tokens.json']);
    assert.deepStrictEqual(r.unclassified, ['mystery.txt']);
    assert.ok(r.tooOpen.some((x) => x.startsWith('state.json')));
    assert.deepStrictEqual(r.leftovers.sort(), ['config.json.tmp-123', 'tokens.json.prev']);
    assert.strictEqual(r.rows.find((x) => x.name === 'account-keys.json').state, 'sealed');
    assert.ok(r.rows.some((x) => x.name === 'config-backups/'));
    assert.ok(dg.scan(path.join(dir, 'nope'), G.inventory).error);
    assert.strictEqual(dg.scan(dir, G.inventory, { platform: 'win32' }).tooOpen.length, 0);
});

test('CLI: map, show, flows, changes and check run; check exits 3 for a plain secret', () => {
    const dir = tmp();
    const run = (...a) => spawnSync(process.execPath, [path.join(ROOT, 'bin', 'vsa-idle.js'), ...a], { encoding: 'utf8', timeout: 60000, env: { ...process.env, VSA_IDLE_DIR: dir, VSA_KEY_DIR: path.join(dir, 'keys') } });
    assert.ok(run('data').stdout.includes('SECRET') && run('data').stdout.includes('tokens.json'));
    assert.ok(JSON.parse(run('data', 'show', 'tokens.json').stdout).sealed === 'sessions');
    assert.ok(run('data', 'flows').stdout.includes('api.telegram.org'));
    assert.ok(run('data', 'changes', '0.66.0').stdout.includes('0.67.0'));
    assert.strictEqual(run('data', 'changes', 'x').status, 2);
    assert.strictEqual(run('data', 'check').status, 0);
    fs.writeFileSync(path.join(dir, 'tokens.json'), '{"a":"plain"}', { mode: 0o600 });
    const r = run('data', 'check'); assert.strictEqual(r.status, 3); assert.ok(r.stdout.includes('PLAIN TEXT'));
    assert.ok(/Data classification/.test(run('doctor').stdout));
});

test('a dated copy of a file (config.json.bak-0.33.0) is a leftover, and the service lock is in the inventory', () => {
    const fs2 = require('node:fs'); const os2 = require('node:os'); const path2 = require('node:path');
    const gov = require('../src/data-governance');
    const inv = JSON.parse(fs2.readFileSync(path2.join(__dirname, '..', 'data-inventory.json'), 'utf8'));
    const dir = fs2.mkdtempSync(path2.join(os2.tmpdir(), 'vsa-gov-'));
    try {
        fs2.writeFileSync(path2.join(dir, 'config.json.bak-0.33.0'), '{}');
        fs2.writeFileSync(path2.join(dir, '.service.lock'), '1');
        const r = gov.scan(dir, inv.files);
        assert.ok(!r.unclassified.some((x) => /bak-0\.33\.0|service\.lock/.test(typeof x === 'string' ? x : x.name || x.file || JSON.stringify(x))), JSON.stringify(r.unclassified));
        assert.ok(r.leftovers.some((x) => /bak-0\.33\.0/.test(typeof x === 'string' ? x : x.name || x.file || JSON.stringify(x))));
    } finally { fs2.rmSync(dir, { recursive: true, force: true }); }
});
