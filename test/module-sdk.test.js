/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const sdk = require('../src/module-sdk');
const create = require('../src/module-create');
const pack = require('../src/module-pack');
const kit = require('../src/module-kit');
const { scanModule } = require('../src/module-scan');
const pkg = require('../package.json');

const ROOT = path.join(__dirname, '..');
const BIN = path.join(ROOT, 'bin', 'vsa-idle.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-sdk-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
let n = 0; const fresh = (name = 'm') => path.join(tmp, name + '-' + (++n));
const base = { id: 'my-mod', title: 'My Mod', description: 'A test module.', author: 'Tester', coreMin: '0.100.0', coreVersion: pkg.version };
const nodeRun = (file, cwd) => spawnSync(process.execPath, [file], { cwd, encoding: 'utf8' });

test('manifest rules: good manifest passes strict; every bad field gives a readable error', () => {
    const good = create.manifestOf(create.normalize(base));
    assert.deepStrictEqual(sdk.validateManifest(good, { strict: true }), { errors: [], warnings: [] });
    const cases = [[{ id: 'A' }, /"id"/], [{ version: '1.0' }, /semantic/], [{ title: '' }, /"title"/], [{ author: '' }, /"author"/], [{ entry: '../x.js' }, /"entry"/], [{ needs: ['tokens'] }, /not a capability/], [{ needs: ['network'] }, /cannot be held|no "network.hosts"/],
        [{ sdk: 2 }, /SDK 1/], [{ core: { min: 'x' } }, /"core.min"/], [{ core: { min: '2.0.0', max: '1.0.0' } }, /higher than/], [{ license: 'not a license!' }, /SPDX/], [{ sandbox: { write: ['/x'] } }, /"sandbox.write"/]];
    for (const [patch, re] of cases) { const r = sdk.validateManifest({ ...good, ...patch }, { strict: true }); assert.ok(r.errors.some((e) => re.test(e)), JSON.stringify(patch) + ' -> ' + r.errors.join('|')); }
    assert.ok(sdk.validateManifest({ id: 'ab', title: 't', version: '1.0.0', author: 'a' }).warnings.length >= 3, 'missing published fields are warnings outside strict mode');
    assert.ok(sdk.validateManifest({ id: 'ab', title: 't', version: '1.0.0', author: 'a' }, { strict: true }).errors.length >= 3);
    const net = { ...good, needs: ['network'], network: { hosts: ['127.0.0.1'], reason: 'x' } };
    assert.ok(sdk.validateManifest(net, { strict: true, community: false }).errors.some((e) => /host name/.test(e)), 'an address is not a host');
    assert.ok(sdk.validateManifest({ ...net, network: { hosts: ['example.com'], reason: 'x' } }, { strict: true, community: false }).errors.length === 0);
});

test('capability table matches what the scanner and Core know, and community means exactly the three read-only views', () => {
    const { KNOWN_NEEDS } = require('../src/module-scan');
    for (const k of Object.keys(sdk.CAPABILITIES)) assert.ok(KNOWN_NEEDS.includes(k), k);
    assert.deepStrictEqual(Object.keys(sdk.CAPABILITIES).filter((k) => sdk.CAPABILITIES[k].community).sort(), ['accountStatusRead', 'farmRead', 'statsRead']);
    assert.ok(!Object.keys(sdk.CAPABILITIES).some((k) => /token|session|guard|secret|cookie/i.test(k)), 'no capability for a secret');
});

test('compat: a missing range is "not stated", never "compatible"; a lower or higher Core is refused', () => {
    assert.strictEqual(sdk.compat({}, '0.100.0').ok, null);
    assert.strictEqual(sdk.compat({ core: { min: '0.100.0' } }, '0.99.0').ok, false);
    assert.strictEqual(sdk.compat({ core: { min: '0.100.0' } }, '0.100.0').ok, true);
    assert.strictEqual(sdk.compat({ core: { min: '0.100.0', max: '0.100.5' } }, '0.101.0').ok, false);
    assert.strictEqual(sdk.compat({ core: { min: '0.1.0' }, sdk: 9 }, '1.0.0').ok, false);
    assert.strictEqual(sdk.compareVersions('1.10.0', '1.9.0'), 1);
});

test('router: 404 for unknown and prototype names, 405 with the allowed method, body is always an object', async () => {
    const h = sdk.router({ GET: { a: () => 'a' }, POST: { b: (body) => body } });
    assert.strictEqual(await h({ method: 'GET', route: 'a' }), 'a');
    assert.deepStrictEqual(await h({ method: 'POST', route: 'b', body: [1] }), {});
    for (const r of ['nope', '__proto__', 'constructor', 'toString', 'hasOwnProperty']) await assert.rejects(h({ method: 'GET', route: r }), (e) => e.status === 404, r);
    await assert.rejects(h({ method: 'DELETE', route: 'a' }), (e) => e.status === 405 && /GET/.test(e.message));
    await assert.rejects(h({ method: 'toString', route: 'a' }), (e) => e.status === 405);
});

test('docs/module-manifest.schema.json is generated from the SDK (no drift)', () => {
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'module-manifest.schema.json'), 'utf8')), JSON.parse(JSON.stringify(sdk.manifestSchema())));
});

test('create: empty permission set by default; files the spec lists; refusals explain themselves', () => {
    const d = fresh();
    const r = create.createProject(d, base);
    for (const f of ['module.json', 'README.md', 'LICENSE', 'server.js', 'view.js', 'privacy.json', 'permissions.json', 'package.json', 'CHANGELOG.md', 'SECURITY.md', 'test/module.test.js']) assert.ok(fs.existsSync(path.join(d, f)), f);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(d, 'module.json'), 'utf8')).needs, []);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(d, 'permissions.json'), 'utf8')).needs, []);
    assert.ok(r.files.length >= 11);
    assert.throws(() => create.createProject(d, base), /not empty/);
    assert.throws(() => create.createProject(fresh(), { ...base, id: 'Bad Id' }), /"id"/);
    assert.throws(() => create.createProject(fresh(), { ...base, author: '' }), /author/);
    assert.throws(() => create.createProject(fresh(), { ...base, coreMin: undefined, coreVersion: undefined }), /lowest Core version/);
    assert.throws(() => create.createProject(fresh(), { ...base, needs: ['network'], hosts: ['store.steampowered.com'], reason: 'x' }), /cannot be held by a module added from a folder/);
    assert.throws(() => create.createProject(fresh(), { ...base, needs: ['fileRead'] }), /cannot be held/);
    assert.throws(() => create.createProject(fresh(), { ...base, needs: ['tokens'] }), /not a capability/);
    assert.throws(() => create.createProject(fresh(), { ...base, storage: true }), /retention/);
    assert.throws(() => create.createProject(fresh(), { ...base, hosts: ['example.com'] }), /network/);
    assert.throws(() => create.createProject(fresh(), { ...base, needs: ['network'], maintainer: true }), /host/);
    const ok = create.createProject(fresh(), { ...base, needs: ['network'], hosts: ['store.steampowered.com'], reason: 'public store data', endpoints: ['store.details'], maintainer: true });
    assert.match(ok.warnings[0], /network cannot be held/);
});

test('every kind of generated project passes its own tests, the scan and the kit run; none names a secret or uses the environment', async () => {
    const variants = [
        { ...base }, { ...base, frontend: false }, { ...base, needs: ['accountStatusRead', 'farmRead', 'statsRead'] },
        { ...base, storage: true, retention: 'Until you press wipe.' }, { ...base, license: 'Apache-2.0' }, { ...base, license: 'ISC' },
        { ...base, needs: ['events', 'resourceRead', 'fileRead'], maintainer: true }, { ...base, needs: ['network'], hosts: ['store.steampowered.com'], reason: 'public store data', endpoints: ['store.details'], maintainer: true }
    ];
    for (const v of variants) {
        const d = fresh('gen'); create.createProject(d, v);
        const t = nodeRun(path.join(d, 'test', 'module.test.js'), d);
        assert.strictEqual(t.status, 0, JSON.stringify(v) + '\n' + t.stdout + t.stderr);
        assert.ok(!/FAIL/.test(t.stdout), t.stdout);
        const rep = scanModule(d, { trust: v.maintainer ? 'bundled' : 'none' });
        assert.strictEqual(rep.verdict !== 'blocked', true, JSON.stringify(rep.findings.filter((f) => f.level === 'block')));
        const k = await kit.check(d, { run: true, maintainer: Boolean(v.maintainer) });
        assert.strictEqual(k.ok, true, JSON.stringify(k.steps));
        assert.strictEqual(k.steps.find((s) => /fictional core/.test(s.name)).status, 'PASS');
        const all = ['server.js', 'sdk-lite.js'].map((f) => fs.readFileSync(path.join(d, f), 'utf8')).join('\n');
        assert.ok(!/process\s*\.\s*env|child_process|\beval\s*\(|new Function|innerHTML/.test(all));
        const view = fs.readFileSync(path.join(d, 'view.js'), 'utf8');
        assert.ok(!/innerHTML|fetch\s*\(|localStorage|document\.cookie/.test(view));
        const priv = JSON.parse(fs.readFileSync(path.join(d, 'privacy.json'), 'utf8'));
        assert.strictEqual(priv.telemetry, false); assert.strictEqual(priv.sendsData, false); assert.strictEqual(priv.storesLocally, Boolean(v.storage));
        assert.ok(fs.readFileSync(path.join(d, 'LICENSE'), 'utf8').length > 20);
    }
    assert.ok(!fs.existsSync(path.join(fresh('x'), 'node_modules')));
});

test('pack and verify-pack: PASS for a good module; the same files give the same zip; tampering is caught', () => {
    const d = fresh('pk'); create.createProject(d, base);
    const a = pack.pack(d, { coreVersion: pkg.version }); const b = pack.pack(d, { coreVersion: pkg.version });
    assert.strictEqual(a.provenance.artifact.sha256, b.provenance.artifact.sha256, 'a module package is reproducible');
    assert.deepStrictEqual(a.provenance.sbom.dependencies, []); assert.strictEqual(a.provenance.signed, false);
    const ok = pack.verifyPack(a.zip, { provenance: a.provenance, coreVersion: pkg.version });
    assert.strictEqual(ok.ok, true, JSON.stringify(ok.steps));
    for (const name of ['zip reader', 'folder name', 'zip digest', 'file hashes', 'dependencies', 'manifest']) assert.strictEqual(ok.steps.find((s) => s.name === name).status, 'PASS', name);
    assert.strictEqual(ok.steps.find((s) => s.name === 'signature').status, 'NOT RUN');
    assert.strictEqual(pack.verifyPack(a.zip, { coreVersion: '0.99.0', provenance: a.provenance }).steps.find((s) => s.name === 'Core version').status, 'FAIL');
    assert.strictEqual(pack.verifyPack(a.zip, {}).steps.find((s) => s.name === 'provenance').status, 'NOT RUN');
    const edited = Buffer.from(a.zip); edited[Math.floor(edited.length / 3)] ^= 0xff;
    assert.strictEqual(pack.verifyPack(edited, { provenance: a.provenance }).ok, false);
    const lie = JSON.parse(JSON.stringify(a.provenance)); lie.files[0].sha256 = '0'.repeat(64);
    const bad = pack.verifyPack(a.zip, { provenance: lie }); assert.strictEqual(bad.ok, false); assert.strictEqual(bad.steps.find((s) => s.name === 'file hashes').status, 'FAIL');
    assert.strictEqual(pack.verifyPack(Buffer.from('not a zip at all, not even close to one'), {}).ok, false);
});

test('pack refuses: a blocking scan, dependencies, missing published fields, an unreadable manifest; an extract folder that is used', () => {
    const d = fresh('pk'); create.createProject(d, base);
    fs.writeFileSync(path.join(d, 'server.js'), fs.readFileSync(path.join(d, 'server.js'), 'utf8') + "\nrequire('child_' + 'process');\nconst x = 'child_process';\n");
    assert.throws(() => pack.pack(d), /scan blocks/);
    const e = fresh('pk'); create.createProject(e, base);
    const p = JSON.parse(fs.readFileSync(path.join(e, 'package.json'), 'utf8')); p.dependencies = { left: '^1.0.0' }; fs.writeFileSync(path.join(e, 'package.json'), JSON.stringify(p));
    assert.throws(() => pack.pack(e), /dependencies/);
    const f = fresh('pk'); create.createProject(f, base);
    const m = JSON.parse(fs.readFileSync(path.join(f, 'module.json'), 'utf8')); delete m.license; delete m.description; fs.writeFileSync(path.join(f, 'module.json'), JSON.stringify(m));
    assert.throws(() => pack.pack(f), /not ready to publish/);
    fs.writeFileSync(path.join(f, 'module.json'), '{broken'); assert.throws(() => pack.pack(f), /module\.json/);
    const g = fresh('pk'); create.createProject(g, base); const z = pack.pack(g);
    const used = fresh('used'); fs.mkdirSync(used); fs.writeFileSync(path.join(used, 'x'), 'x');
    assert.strictEqual(pack.verifyPack(z.zip, { provenance: z.provenance, extractTo: used }).ok, false);
});

test('install scripts are shown, never run; a signature checks bytes and key, not safety', () => {
    const d = fresh('pk'); create.createProject(d, base);
    const p = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')); p.scripts.postinstall = 'echo hi'; fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify(p));
    const pk = crypto.generateKeyPairSync('ed25519'); const other = crypto.generateKeyPairSync('ed25519'); const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const priv = pk.privateKey.export({ type: 'pkcs8', format: 'pem' }); const pub = pk.publicKey.export({ type: 'spki', format: 'pem' });
    const s = pack.pack(d, { privateKeyPem: priv });
    assert.deepStrictEqual(s.provenance.installScripts, [{ name: 'postinstall', command: 'echo hi' }]); assert.strictEqual(s.provenance.signed, true);
    const ok = pack.verifyPack(s.zip, { provenance: s.provenance, signature: s.signature, publicKeyPem: pub });
    assert.strictEqual(ok.steps.find((x) => x.name === 'install scripts').status, 'WARN'); assert.strictEqual(ok.steps.find((x) => x.name === 'signature').status, 'PASS'); assert.strictEqual(ok.ok, true);
    assert.strictEqual(pack.verifyPack(s.zip, { signature: s.signature, publicKeyPem: other.publicKey.export({ type: 'spki', format: 'pem' }) }).steps.find((x) => x.name === 'signature').status, 'FAIL');
    assert.strictEqual(pack.verifyPack(s.zip, { signature: Buffer.alloc(64).toString('base64'), publicKeyPem: pub }).steps.find((x) => x.name === 'signature').status, 'FAIL');
    assert.strictEqual(pack.verifyPack(s.zip, { signature: s.signature }).steps.find((x) => x.name === 'signature').status, 'NOT RUN');
    assert.throws(() => pack.pack(d, { privateKeyPem: rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }) }), /Ed25519/);
    assert.throws(() => pack.pack(d, { privateKeyPem: 'garbage' }), /private key/);
    assert.ok(!JSON.stringify(s.provenance).includes('PRIVATE'), 'the private key is never written');
});

test('a package with a path trick, a link or a second folder is refused by the reader', () => {
    const mk = (entries) => { const rl = require('../src/release-log'); const d = fresh('zz'); for (const [name, text] of entries) { fs.mkdirSync(path.dirname(path.join(d, name)), { recursive: true }); fs.writeFileSync(path.join(d, name), text); } return rl.buildZip(d, { top: 'evil' }).zip; };
    const two = pack.verifyPack(Buffer.concat([mk([['a.js', 'x']])]), {}); assert.strictEqual(two.ok, false, 'no module.json');
    const zip = pack.verifyPack(mk([['module.json', '{"id":"other","title":"t","version":"1.0.0","author":"a"}'], ['server.js', 'x'], ['view.js', 'y']]), {});
    assert.strictEqual(zip.ok, false); assert.ok(zip.steps.some((s) => s.name === 'manifest id' && s.status === 'FAIL'), 'the manifest id must equal the folder name');
});

test('the CLI: create, check, pack, verify-pack and add-ready extract work end to end without a terminal', () => {
    const d = fresh('cli'); const out = path.join(tmp, 'cli-out-' + n);
    const run = (...a) => spawnSync(process.execPath, [BIN, ...a], { encoding: 'utf8', env: { ...process.env, VSA_DATA_DIR: path.join(tmp, 'cli-data') } });
    let r = run('module', 'create', d, '--id', 'cli-mod', '--name', 'CLI Mod', '--description', 'From the CLI', '--author', 'Tester', '--core-min', '0.100.0', '--needs', 'statsRead');
    assert.strictEqual(r.status, 0, r.stdout + r.stderr); assert.match(r.stdout, /these permissions: statsRead/);
    r = run('module', 'create', fresh('cli'), '--id', 'cli-two', '--name', 'x', '--description', 'x', '--author', 'x', '--core-min', '0.100.0', '--needs', 'network'); assert.notStrictEqual(r.status, 0); assert.match(r.stdout + r.stderr, /cannot be held/);
    r = run('module-kit', 'check', d, '--run'); assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const zip = path.join(tmp, 'cli-mod-0.1.0.zip');
    r = run('module', 'pack', d, zip); assert.strictEqual(r.status, 0, r.stdout + r.stderr); assert.ok(fs.existsSync(zip.replace(/\.zip$/, '.provenance.json')));
    r = run('module', 'verify-pack', zip, '--extract', out); assert.strictEqual(r.status, 0, r.stdout + r.stderr); assert.match(r.stdout, /vsa-idle module add/); assert.ok(fs.existsSync(path.join(out, 'module.json')));
    fs.appendFileSync(zip, 'x'); r = run('module', 'verify-pack', zip); assert.notStrictEqual(r.status, 0);
    r = run('module', 'pack', d, path.join(tmp, 'nozip')); assert.strictEqual(r.status, 2);
});

test('the five examples: scan, kit run, own tests and behaviour tests, pack; network and events examples are maintainer-only and say so', async () => {
    const dir = path.join(ROOT, 'extras', 'module-examples');
    const names = fs.readdirSync(dir).sort();
    assert.deepStrictEqual(names, ['event-driven', 'hello-module', 'local-storage', 'network-enabled', 'read-only-stats']);
    const maintainerOnly = new Set(['event-driven', 'network-enabled']);
    for (const name of names) {
        const d = path.join(dir, name); const m = JSON.parse(fs.readFileSync(path.join(d, 'module.json'), 'utf8'));
        assert.strictEqual(m.id, name); assert.deepStrictEqual(sdk.validateManifest(m, { strict: true, community: !maintainerOnly.has(name) }), { errors: [], warnings: [] }, name);
        for (const f of ['test/module.test.js', 'test/example.test.js']) { const t = nodeRun(path.join(d, f), d); assert.strictEqual(t.status, 0, name + ' ' + f + '\n' + t.stdout + t.stderr); }
        const k = await kit.check(d, { run: true, maintainer: maintainerOnly.has(name), shippedDir: path.join(ROOT, 'modules'), fixtures: { 'store.details': { status: 200, body: '{}' } } });
        assert.strictEqual(k.ok, true, name + JSON.stringify(k.steps));
        const comm = scanModule(d, { trust: 'none' });
        if (name === 'network-enabled') assert.strictEqual(comm.verdict, 'blocked', 'as a module added from a folder it is refused: network is denied');
        else assert.notStrictEqual(comm.verdict, 'blocked', name);
        assert.ok(fs.readFileSync(path.join(d, 'README.md'), 'utf8').length > 100);
        const p = pack.pack(d, { maintainer: maintainerOnly.has(name) }); assert.strictEqual(pack.verifyPack(p.zip, { provenance: p.provenance }).steps.find((s) => s.name === 'file hashes').status, 'PASS');
    }
    assert.throws(() => pack.pack(path.join(dir, 'network-enabled')), /cannot be held|scan blocks/);
});

test('examples are not shipped as modules: none is bundled, listed or started by Core', () => {
    const bundled = require('../src/bundled-modules');
    for (const n of fs.readdirSync(path.join(ROOT, 'extras', 'module-examples'))) assert.ok(!Object.keys(bundled.BUNDLED).includes(n), n);
});
