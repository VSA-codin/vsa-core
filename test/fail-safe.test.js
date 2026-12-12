/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Regression tests for the invariants in docs/FAIL-SAFE.md (spec 12.16) that no other test file already covers,
// and a check that the table does not name a test file that does not exist.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const backup = require('../src/backup');
const users = require('../src/web/users');
const roles = require('../src/web/roles');
const { loadConfig } = require('../src/config');
const { tmpDir } = require('./helpers-modules');

const root = tmpDir('vsa-failsafe-');
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

test('the fail-safe table only names test files that exist, and lists every row with a status', () => {
    const text = fs.readFileSync(path.join(__dirname, '..', 'docs', 'FAIL-SAFE.md'), 'utf8');
    const names = [...text.matchAll(/`(test\/[a-z0-9.-]+\.test\.js)`/g)].map((m) => m[1]);
    assert.ok(names.length >= 10);
    for (const n of names) assert.ok(fs.existsSync(path.join(__dirname, '..', n)), n + ' is named in docs/FAIL-SAFE.md but does not exist');
    const rows = text.split('\n').filter((l) => /^\| (?!Part|---)/.test(l));
    assert.ok(rows.length >= 18);
    for (const r of rows) assert.match(r, /\| (checked|by design|\*\*UNVERIFIED|\*\*not run)/i, r);
});

test('a damaged config stops the program with the reason; it never turns into defaults', () => {
    const file = path.join(root, 'config.json');
    fs.writeFileSync(file, '{ "web": ');
    assert.throws(() => loadConfig(file), /not valid JSON|config/i);
});

test('a damaged people file recognises nobody; an unknown role has no rights', () => {
    for (const bad of ['garbage', null, 42, [{ username: 'x' }], [{ username: 'x', hash: 'h', role: 'root', accounts: [] }], { a: 1 }]) {
        assert.deepStrictEqual(users.normalize(bad), [], JSON.stringify(bad));
    }
    assert.strictEqual(roles.can({ role: 'nonsense' }, 'GET', '/api/state'), false);
    assert.strictEqual(roles.can({ role: 'nonsense' }, 'POST', '/api/unknown-route'), false);
});

test('a backup that is wrong in any way restores nothing: wrong password, one changed byte, cut short', () => {
    const PASS = 'correct horse battery staple';
    const bytes = backup.seal([{ path: 'vsa/state.json', data: Buffer.from('{"a":1}') }], PASS);
    assert.throws(() => backup.open(bytes, 'another long password!'));
    const flipped = Buffer.from(bytes); flipped[flipped.length - 20] ^= 1;
    assert.throws(() => backup.open(flipped, PASS));
    assert.throws(() => backup.open(bytes.subarray(0, bytes.length - 40), PASS));
    assert.throws(() => backup.open(Buffer.alloc(0), PASS));
});
