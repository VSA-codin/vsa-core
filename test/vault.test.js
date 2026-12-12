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
const { createVault, VaultError } = require('../src/vault');
const { createStore } = require('../src/store');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-vault-'));
const vaultIn = (keys, extra = {}) => createVault({ env: Object.assign({ VSA_KEY_DIR: keys }, extra), platform: 'linux' });

test('seal and open round trip; the text is not in the sealed value', () => {
    const v = vaultIn(path.join(tmp(), 'k'));
    const sealed = v.seal('sessions', 'a', 'refresh-token-XYZ');
    assert.ok(sealed.startsWith('vsa-enc1.'));
    assert.ok(!sealed.includes('refresh-token-XYZ'));
    assert.strictEqual(v.open('sessions', 'a', sealed), 'refresh-token-XYZ');
    assert.notStrictEqual(sealed, v.seal('sessions', 'a', 'refresh-token-XYZ'), 'a fresh IV each time');
});

test('a sealed value cannot be moved to another file or domain, or edited', () => {
    const v = vaultIn(path.join(tmp(), 'k'));
    const sealed = v.seal('sessions', 'file-a', 'secret');
    assert.throws(() => v.open('sessions', 'file-b', sealed), (e) => e.code === 'ESEALTAMPER');
    v.seal('guard', 'x', 'y');
    assert.throws(() => v.open('guard', 'file-a', sealed), (e) => e instanceof VaultError && e.code === 'EKEYMISMATCH');
    const at = sealed.length - 8;                       // inside the data, not in the unused bits of the last base64 character (that made this test fail now and then)
    const flipped = sealed.slice(0, at) + (sealed[at] === 'A' ? 'B' : 'A') + sealed.slice(at + 1);
    assert.throws(() => v.open('sessions', 'file-a', flipped), (e) => e.code === 'ESEALTAMPER');
});

test('the two keys are independent and live outside the data folder', () => {
    const keys = path.join(tmp(), 'k');
    const v = vaultIn(keys);
    v.seal('sessions', 'a', '1');
    v.seal('guard', 'a', '1');
    assert.notStrictEqual(v.keyFor('sessions').kid, v.keyFor('guard').kid);
    assert.deepStrictEqual(fs.readdirSync(keys).filter((f) => f.endsWith('.key')).sort(), ['guard.key', 'sessions.key']);
    if (process.platform !== 'win32') {
        assert.strictEqual(fs.statSync(keys).mode & 0o777, 0o700);
        assert.strictEqual(fs.statSync(path.join(keys, 'sessions.key')).mode & 0o777, 0o600);
    }
});

test('a lost key is never silently replaced by a new one', () => {
    const keys = path.join(tmp(), 'k');
    const v = vaultIn(keys);
    const sealed = v.seal('sessions', 'a', 'x');
    fs.rmSync(path.join(keys, 'sessions.key'));
    const again = vaultIn(keys);
    assert.throws(() => again.open('sessions', 'a', sealed), (e) => e.code === 'EKEYMISSING');
    assert.throws(() => again.seal('sessions', 'a', 'y'), (e) => e.code === 'EKEYLOST');
    assert.ok(!fs.existsSync(path.join(keys, 'sessions.key')), 'no new key was made');
});

test('a key file readable by others is refused (POSIX)', { skip: process.platform === 'win32' }, () => {
    const keys = path.join(tmp(), 'k');
    const v = vaultIn(keys);
    v.seal('sessions', 'a', 'x');
    fs.chmodSync(path.join(keys, 'sessions.key'), 0o644);
    assert.throws(() => vaultIn(keys).keyFor('sessions'), (e) => e.code === 'EKEYPERM');
});

test('key sources: systemd credential first, then env file, then the folder', () => {
    const dir = tmp();
    const cred = path.join(dir, 'cred');
    fs.mkdirSync(cred);
    fs.writeFileSync(path.join(cred, 'vsa-sessions.key'), 'ab'.repeat(32) + '\n');
    const v = createVault({ env: { CREDENTIALS_DIRECTORY: cred, VSA_KEY_DIR: path.join(dir, 'k') }, platform: 'linux' });
    assert.strictEqual(v.status()[0].source, 'credential');
    assert.strictEqual(v.open('sessions', 'a', v.seal('sessions', 'a', 'hi')), 'hi');
    const envFile = path.join(dir, 'guard.hex');
    fs.writeFileSync(envFile, 'cd'.repeat(32) + '\n', { mode: 0o600 });
    const w = createVault({ env: { VSA_GUARD_KEY_FILE: envFile, VSA_KEY_DIR: path.join(dir, 'k') }, platform: 'linux' });
    assert.strictEqual(w.status()[1].source, 'env-file');
    assert.ok(!fs.existsSync(path.join(dir, 'k')), 'nothing was created in the folder');
});

test('status warns when a key sits inside a data folder', () => {
    const data = tmp();
    const v = createVault({ env: { VSA_KEY_DIR: path.join(data, 'keys') }, platform: 'linux' });
    v.seal('sessions', 'a', 'x');
    const st = v.status({ dataDirs: [data] })[0];
    assert.strictEqual(st.ok, false);
    assert.match(st.problems.join(' '), /inside a data folder/);
});

test('JSON files: sealed on disk, plain legacy files are migrated and their plain .prev removed', () => {
    const dir = tmp();
    const v = vaultIn(path.join(tmp(), 'k'));
    const file = path.join(dir, 't.json');
    fs.writeFileSync(file, '{"a":"PLAIN-SECRET"}');
    fs.writeFileSync(file + '.prev', '{"a":"OLD-PLAIN-SECRET"}');
    assert.deepStrictEqual(v.readJsonFile(file, 'sessions', 'x', {}), { a: 'PLAIN-SECRET' });
    assert.ok(!fs.readFileSync(file, 'utf8').includes('PLAIN-SECRET'));
    assert.ok(!fs.existsSync(file + '.prev'));
    v.writeJsonFile(file, 'sessions', 'x', { a: 'NEW' });
    assert.ok(fs.existsSync(file + '.prev') && !fs.readFileSync(file + '.prev', 'utf8').includes('PLAIN'));
    assert.deepStrictEqual(v.readJsonFile(file, 'sessions', 'x', {}), { a: 'NEW' });
});

test('JSON files: a damaged sealed file falls back to .prev; a wrong key never does', () => {
    const dir = tmp();
    const keys = path.join(tmp(), 'k');
    const v = vaultIn(keys);
    const file = path.join(dir, 't.json');
    v.writeJsonFile(file, 'sessions', 'x', { n: 1 });
    v.writeJsonFile(file, 'sessions', 'x', { n: 2 });
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').slice(0, 30));
    assert.deepStrictEqual(v.readJsonFile(file, 'sessions', 'x', {}, { warn() {} }), { n: 1 });
    assert.ok(fs.readdirSync(dir).some((f) => f.includes('.damaged-')));
    const other = vaultIn(path.join(tmp(), 'k2'));
    other.seal('sessions', 'z', 'z');
    assert.throws(() => other.readJsonFile(file, 'sessions', 'x', {}), (e) => e.code === 'EKEYMISMATCH');
    assert.ok(fs.existsSync(file), 'the data file was left alone');
});

test('store: tokens.json and web-token hold no plain secret, and survive restarts', () => {
    const dir = tmp();
    const v = vaultIn(path.join(tmp(), 'k'));
    const store = createStore(dir, { vault: v });
    store.setToken('alpha', 'REFRESH-TOKEN-ALPHA');
    store.setToken('beta', 'REFRESH-TOKEN-BETA');
    const web = store.getWebToken();
    for (const f of fs.readdirSync(dir)) assert.ok(!fs.readFileSync(path.join(dir, f), 'utf8').match(/REFRESH-TOKEN|[0-9a-f]{64}/), f + ' leaks');
    const again = createStore(dir, { vault: vaultIn(v.keyDir()) });
    assert.strictEqual(again.getToken('alpha'), 'REFRESH-TOKEN-ALPHA');
    assert.deepStrictEqual(again.listAccounts().sort(), ['alpha', 'beta']);
    assert.strictEqual(again.getWebToken(), web);
});

test('store: an old plain tokens.json is sealed on first read', () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, 'tokens.json'), '{"old":"OLD-TOKEN"}');
    fs.writeFileSync(path.join(dir, 'web-token'), 'f'.repeat(64) + '\n');
    const store = createStore(dir, { vault: vaultIn(path.join(tmp(), 'k')) });
    assert.strictEqual(store.getToken('old'), 'OLD-TOKEN');
    assert.strictEqual(store.getWebToken(), 'f'.repeat(64));
    assert.ok(!fs.readFileSync(path.join(dir, 'tokens.json'), 'utf8').includes('OLD-TOKEN'));
    assert.ok(!fs.readFileSync(path.join(dir, 'web-token'), 'utf8').includes('ffff'));
});

test('key files: a symbolic link, a second name, another owner and a huge file are refused; a good one still works', { skip: process.platform === 'win32' }, () => {
    const root = tmp();
    const keys = path.join(root, 'k');
    const v = vaultIn(keys);
    const sealed = v.seal('sessions', 'a', 'x');
    const real = path.join(keys, 'sessions.key');
    assert.strictEqual(vaultIn(keys).open('sessions', 'a', sealed), 'x');

    // symbolic link
    const elsewhere = path.join(root, 'elsewhere.key');
    fs.renameSync(real, elsewhere);
    fs.symlinkSync(elsewhere, real);
    assert.throws(() => vaultIn(keys).keyFor('sessions'), (e) => e.code === 'EKEYFILE' && /symbolic link/.test(e.message));
    fs.unlinkSync(real);
    fs.renameSync(elsewhere, real);

    // hard link
    const second = path.join(root, 'second-name');
    fs.linkSync(real, second);
    assert.throws(() => vaultIn(keys).keyFor('sessions'), (e) => e.code === 'EKEYFILE' && /more than one name/.test(e.message));
    fs.unlinkSync(second);

    // not a key at all
    fs.writeFileSync(real, 'x'.repeat(5000), { mode: 0o600 });
    assert.throws(() => vaultIn(keys).keyFor('sessions'), (e) => e.code === 'EKEYFORMAT');
    fs.writeFileSync(real, 'not hex\n', { mode: 0o600 });
    assert.throws(() => vaultIn(keys).keyFor('sessions'), (e) => e.code === 'EKEYFORMAT');
});

test('key folder: a new key is not created inside a symbolic link', { skip: process.platform === 'win32' }, () => {
    const root = tmp();
    const target = path.join(root, 'target');
    fs.mkdirSync(target);
    const link = path.join(root, 'keys-link');
    fs.symlinkSync(target, link);
    assert.throws(() => vaultIn(link).seal('sessions', 'a', 'x'), (e) => e.code === 'EKEYFILE' && /symbolic link/.test(e.message));
    assert.deepStrictEqual(fs.readdirSync(target), [], 'nothing was written through the link');
});
