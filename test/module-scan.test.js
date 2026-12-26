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
const { scanModule, summarize, KNOWN_NEEDS, SECRET_NEEDS } = require('../src/module-scan');
const bundled = require('../src/bundled-modules');
const { tmpDir, makeModule } = require('./helpers-modules');

const tmp = tmpDir('vsa-scan-');
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const codes = (r) => r.findings.map((f) => f.code);
const blocks = (r) => r.findings.filter((f) => f.level === 'block').map((f) => f.code);

test('scan: a plain module has no block, a stable hash and a clear verdict', () => {
    const dir = makeModule(tmp, 'plain-one');
    const a = scanModule(dir);
    assert.strictEqual(a.id, 'plain-one');
    assert.deepStrictEqual(blocks(a), []);
    assert.notStrictEqual(a.verdict, 'blocked');
    assert.match(a.hash, /^[0-9a-f]{64}$/);
    assert.strictEqual(scanModule(dir).hash, a.hash, 'same files, same hash');
    fs.appendFileSync(path.join(dir, 'server.js'), '// changed\n');
    assert.notStrictEqual(scanModule(dir).hash, a.hash, 'a changed file changes the hash');
});

test('scan: a missing folder or manifest is blocked', () => {
    assert.strictEqual(scanModule(path.join(tmp, 'nope')).verdict, 'blocked');
    const empty = path.join(tmp, 'empty'); fs.mkdirSync(empty);
    assert.ok(blocks(scanModule(empty)).includes('manifest'));
});

test('scan: tokens and guard are blocked for a module, unknown needs are blocked, farmRead is only information', () => {
    for (const need of SECRET_NEEDS) {
        const r = scanModule(makeModule(tmp, 'secret-' + need.toLowerCase().slice(0, 8), { manifest: { needs: [need] } }));
        assert.ok(blocks(r).includes('needs-secret'), need + ' must be blocked');
    }
    assert.ok(blocks(scanModule(makeModule(tmp, 'bad-need', { manifest: { needs: ['rootAccess'] } }))).includes('needs-unknown'));
    const ok = scanModule(makeModule(tmp, 'reads-farm', { manifest: { needs: ['farmRead'] } }));
    assert.deepStrictEqual(blocks(ok), []);
    assert.deepStrictEqual(ok.needs, ['farmRead']);
});

test('scan: the list of needs the scanner knows is the list the module host offers', () => {
    const host = fs.readFileSync(path.join(__dirname, '..', 'src', 'module-host.js'), 'utf8');
    for (const n of KNOWN_NEEDS) assert.ok(host.includes(n), 'module-host.js does not mention ' + n);
});

test('scan: code that starts programs, evaluates strings, loads by computed name or native code is blocked', () => {
    const bad = {
        'child': "const cp = require('child_process'); cp.exec('x');",
        'evalit': "eval('1+1');",
        'func': "new Function('return 1')();",
        'dyn': "const n = 'fs'; require(n);",
        'tokens': "require('../../src/tokens');"
    };
    for (const [name, code] of Object.entries(bad)) {
        const r = scanModule(makeModule(tmp, 'code-' + name, { files: { 'server.js': code } }));
        assert.strictEqual(r.verdict, 'blocked', name + ' must be blocked');
    }
});

test('scan: native code is blocked (manifest flag and .node files); the worst words are blocked even inside a comment, other words in comments do not count', () => {
    assert.ok(blocks(scanModule(makeModule(tmp, 'addons-on', { manifest: { sandbox: { data: true, addons: true } } }))).includes('sandbox-addons'));
    assert.strictEqual(scanModule(makeModule(tmp, 'dot-node', { files: { 'a.node': 'x' } })).verdict, 'blocked');
    const hard = scanModule(makeModule(tmp, 'hard-comment', { files: { 'server.js': "// never call eval( here\nmodule.exports = { create() { return {}; } };\n" } }));
    assert.ok(codes(hard).includes('eval'), 'a parser trick must not hide eval');
    const quiet = scanModule(makeModule(tmp, 'soft-comment', { files: { 'server.js': "// this does not call fetch( or need a network\nmodule.exports = { create() { return {}; } };\n" } }));
    assert.deepStrictEqual(blocks(quiet), []);
});

test('scan: names of secrets in code are blocked', () => {
    const r = scanModule(makeModule(tmp, 'secret-words', { files: { 'server.js': "const x = { refreshToken: 1, sharedSecret: 2 };\nmodule.exports = { create() { return {}; } };\n" } }));
    assert.strictEqual(r.verdict, 'blocked');
});

test('scan: symlinks, node_modules and very long (minified) lines are blocked', () => {
    const link = makeModule(tmp, 'has-link');
    fs.symlinkSync('/etc/hostname', path.join(link, 'data.txt'));
    assert.strictEqual(scanModule(link).verdict, 'blocked');
    const nm = makeModule(tmp, 'has-nm', { files: { 'node_modules/a/index.js': 'module.exports = 1;' } });
    assert.strictEqual(scanModule(nm).verdict, 'blocked');
    const min = makeModule(tmp, 'has-min', { files: { 'server.js': "module.exports = { create() { return {}; } };" + ' '.repeat(10) + "var a='" + 'x'.repeat(2000) + "';" } });
    assert.strictEqual(scanModule(min).verdict, 'blocked');
});

test('scan: the sandbox may not read or write outside the module (and its shared folder)', () => {
    for (const bad of [{ read: ['/etc'] }, { write: ['../../..'] }, { read: ['../../secrets'] }]) {
        const r = scanModule(makeModule(tmp, 'sb-' + Math.random().toString(36).slice(2, 8), { manifest: { sandbox: Object.assign({ data: true }, bad) } }));
        assert.strictEqual(r.verdict, 'blocked', JSON.stringify(bad));
    }
});

test('scan: hosts must be declared, https, public names', () => {
    const undeclared = scanModule(makeModule(tmp, 'net-undecl', { files: { 'server.js': "const u = 'https://example.org/x';\nmodule.exports = { create() { return {}; } };\n" } }));
    assert.strictEqual(undeclared.verdict, 'blocked');
    const plain = scanModule(makeModule(tmp, 'net-http', { manifest: { network: { hosts: ['example.org'], reason: 'x' } }, files: { 'server.js': "const u = 'http://example.org/x';\nmodule.exports = { create() { return {}; } };\n" } }));
    assert.strictEqual(plain.verdict, 'blocked');
    const local = scanModule(makeModule(tmp, 'net-local', { manifest: { network: { hosts: ['127.0.0.1'], reason: 'x' } } }));
    assert.strictEqual(local.verdict, 'blocked', 'a module may not declare a local address');
    const good = scanModule(makeModule(tmp, 'net-good', { manifest: { network: { hosts: ['example.org'], reason: 'x' } }, files: { 'server.js': "const u = 'https://example.org/x';\nmodule.exports = { create() { return {}; } };\n" } }));
    assert.deepStrictEqual(blocks(good), []);
    assert.deepStrictEqual(good.network, ['example.org']);
});

test('scan: the page part may not fetch, store things in the browser, write HTML or call the panel API directly', () => {
    for (const code of ["fetch('/x');", "localStorage.setItem('a', 1);", "el.innerHTML = 'x';", "fetch('/api/state');"]) {
        const r = scanModule(makeModule(tmp, 'view-' + Math.random().toString(36).slice(2, 8), { files: { 'view.js': "'use strict';\n" + code + '\n' } }));
        assert.strictEqual(r.verdict, 'blocked', code);
    }
});

test('scan: a module you add yourself cannot ask for sessions; for a shipped module it is only a warning; summarize counts', () => {
    const own = scanModule(makeModule(tmp, 'sum-one', { manifest: { needs: ['sessions'] } }));
    assert.ok(blocks(own).includes('needs-sessions'));
    assert.strictEqual(summarize(own).verdict, 'blocked');
    const shipped = scanModule(makeModule(tmp, 'sum-two', { manifest: { needs: ['sessions'] } }), { trust: 'bundled' });
    const s = summarize(shipped);
    assert.strictEqual(s.verdict, 'warnings');
    assert.ok(s.warnings >= 1);
    assert.strictEqual(s.blocks, 0);
});

test('scan: every module that ships with the program passes (no block)', () => {
    for (const name of bundled.names()) {
        const r = scanModule(bundled.folderOf(name), { trust: bundled.BUILTIN.includes(name) ? 'builtin' : 'bundled' });
        assert.deepStrictEqual(blocks(r), [], name + ': ' + JSON.stringify(r.findings.filter((f) => f.level === 'block')));
    }
});

test('scan: "tokens" and "guard" no longer exist, and "twofa" is for the built-in 2FA page only', () => {
    for (const [asked, trust, blocked] of [['tokens', 'builtin', true], ['guard', 'none', true], ['twofa', 'none', true], ['twofa', 'builtin', false]]) {
        const dir = makeModule(tmp, 'needs-' + asked + '-' + trust, { manifest: { needs: [asked] } });
        const r = scanModule(dir, { trust });
        assert.strictEqual(blocks(r).some((c) => /^needs/.test(c)), blocked, asked + ' / ' + trust + ': ' + blocks(r).join(','));
    }
});
