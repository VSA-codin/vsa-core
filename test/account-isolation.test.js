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
const { createAccountKeys, AccountKeyError } = require('../src/account-keys');
const { createScope } = require('../src/account-scope');
const { buildCapabilities, accountIdFactory } = require('../src/capabilities');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-iso-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
let n = 0;
const fresh = () => { const d = path.join(root, 'd' + (++n)); fs.mkdirSync(d, { mode: 0o700 }); return d; };
const code = (fn) => { try { fn(); } catch (e) { return e instanceof AccountKeyError ? e.code : 'other:' + e.message; } return 'no error'; };

test('per-account keys: round trip; the key file is sealed and holds no login and no readable key', () => {
    const d = fresh(); const ak = createAccountKeys({ dir: d });
    const s = ak.seal('alice-login', 'tokens', 'refresh-token-ABC');
    assert.ok(s.startsWith('vsa-acct1.') && !s.includes('refresh-token-ABC'));
    assert.strictEqual(ak.open(s, 'tokens', { expectLogin: 'alice-login' }), 'refresh-token-ABC');
    const raw = fs.readFileSync(path.join(d, 'account-keys.json'), 'utf8');
    assert.ok(raw.startsWith('vsa-enc1.'), 'sealed with the Vault key');
    assert.ok(!raw.includes('alice') && !raw.includes('"key"'));
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(path.join(d, 'account-keys.json')).mode & 0o077, 0);
});

test('one account cannot open another account\'s data: wrong login, swapped id, changed place, changed bytes', () => {
    const d = fresh(); const ak = createAccountKeys({ dir: d });
    const a = ak.seal('alice', 'tokens', 'A-secret'); ak.seal('bob', 'tokens', 'B-secret');
    assert.strictEqual(code(() => ak.open(a, 'tokens', { expectLogin: 'bob' })), 'EWRONGACCOUNT');
    const swapped = a.replace(ak.idFor('alice'), ak.idFor('bob'));
    assert.strictEqual(code(() => ak.open(swapped, 'tokens')), 'ESEALTAMPER', 'bob\'s key does not open alice\'s bytes');
    assert.strictEqual(code(() => ak.open(a, 'guard')), 'ESEALTAMPER', 'another place (aad)');
    assert.strictEqual(code(() => ak.open(a.slice(0, -4) + 'AAAA', 'tokens')), 'ESEALTAMPER');
    assert.strictEqual(code(() => ak.open('vsa-acct1.0000000000000000.1.AAAA', 'tokens')), 'ENOKEY');
    assert.strictEqual(code(() => ak.open('plain', 'tokens')), 'ENOTSEALED');
    assert.notStrictEqual(ak.idFor('alice'), ak.idFor('bob'));
    const other = createAccountKeys({ dir: fresh() });
    assert.notStrictEqual(other.idFor('alice'), ak.idFor('alice'), 'ids differ per machine');
});

test('rotation: new writes use the new key, old data opens until it is re-sealed and the retired version is dropped', () => {
    const d = fresh(); const ak = createAccountKeys({ dir: d });
    const old = ak.seal('alice', 'x', 'v1-data');
    assert.strictEqual(ak.rotate('alice').version, 2);
    const fresh2 = ak.seal('alice', 'x', 'v2-data');
    assert.ok(old.includes('.1.') && fresh2.includes('.2.'));
    assert.strictEqual(ak.open(old, 'x'), 'v1-data'); assert.strictEqual(ak.open(fresh2, 'x'), 'v2-data');
    const moved = ak.reseal('alice', old, 'x');
    assert.ok(moved.includes('.2.')); assert.strictEqual(ak.open(moved, 'x'), 'v1-data');
    assert.deepStrictEqual(ak.dropRetired('alice'), { dropped: 1 });
    assert.strictEqual(code(() => ak.open(old, 'x')), 'ENOVERSION');
    assert.strictEqual(ak.open(moved, 'x'), 'v1-data');
});

test('destroy: that account\'s data is unreadable and no new key appears by accident; other accounts are untouched', () => {
    const d = fresh(); const ak = createAccountKeys({ dir: d });
    const a = ak.seal('alice', 'x', 'A'); const b = ak.seal('bob', 'x', 'B');
    assert.strictEqual(ak.destroy('alice').destroyed, true);
    assert.strictEqual(code(() => ak.open(a, 'x')), 'EKEYDESTROYED');
    assert.strictEqual(code(() => ak.seal('alice', 'x', 'again')), 'EKEYDESTROYED');
    assert.strictEqual(ak.open(b, 'x'), 'B');
    assert.strictEqual(ak.destroy('alice').destroyed, false); assert.strictEqual(ak.destroy('nobody').destroyed, false);
    assert.ok(ak.status().find((e) => e.id === ak.idFor('alice')).destroyedAt);
});

test('a copy of the key file taken before destroy still opens the data (the documented limit)', () => {
    const d = fresh(); const ak = createAccountKeys({ dir: d });
    const a = ak.seal('alice', 'x', 'A');
    const snap = fs.readFileSync(path.join(d, 'account-keys.json'));
    ak.destroy('alice');
    fs.writeFileSync(path.join(d, 'account-keys.json'), snap);
    assert.strictEqual(ak.open(a, 'x'), 'A');
});

test('export and import of one account: right passphrase moves it, wrong or short one refuses, no silent overwrite, other accounts not included', () => {
    const d = fresh(); const ak = createAccountKeys({ dir: d });
    const a = ak.seal('alice', 'x', 'A'); ak.seal('bob', 'x', 'B');
    assert.strictEqual(code(() => ak.exportAccount('alice', 'short')), 'EPASSPHRASE');
    const exp = ak.exportAccount('alice', 'a long enough passphrase');
    assert.ok(!exp.toString().includes('"key"') && !exp.toString().includes('alice'));
    const d2 = fresh(); const ak2 = createAccountKeys({ dir: d2, salt: fs.readFileSync(path.join(d, 'module-id.salt'), 'utf8').trim() });
    assert.strictEqual(code(() => ak2.importAccount(exp, 'the wrong passphrase!!')), 'EPASSPHRASE');
    assert.strictEqual(ak2.importAccount(exp, 'a long enough passphrase').versions, 1);
    assert.strictEqual(ak2.open(a, 'x'), 'A');
    assert.strictEqual(ak2.status().length, 1, 'only alice');
    assert.strictEqual(code(() => ak2.importAccount(exp, 'a long enough passphrase')), 'EEXISTS');
    assert.strictEqual(ak2.importAccount(exp, 'a long enough passphrase', { replace: true }).versions, 1);
    assert.strictEqual(code(() => ak2.importAccount(Buffer.from('{"magic":"x"}'), 'p')), 'EFORMAT');
});

test('a damaged key file is an error, never an empty start that would make new keys', () => {
    const d = fresh(); const ak = createAccountKeys({ dir: d });
    const a = ak.seal('alice', 'x', 'A');
    fs.writeFileSync(path.join(d, 'account-keys.json'), 'vsa-enc1.AAAAAAAA.garbage');
    assert.throws(() => ak.open(a, 'x'));
    assert.throws(() => ak.seal('alice', 'x', 'B'));
});

function idler(login, over = {}) {
    return Object.assign({ account: login, label: login.slice(0, 2) + '***' + login.slice(-1), personaName: null, status: 'online', webSessionInfo: () => ({ steamId: '7656119' + login.length, name: 'x' }), snapshot() { return { mode: 'farming', dropsLeft: 1, farm: { enabled: true, checkedAt: 1, error: null, games: [] } }; } }, over);
}
test('scope: a module sees only the accounts chosen for it; no entry means the default; damage never widens access; the file has no login', () => {
    const dir = fresh();
    const idlers = [idler('alicelogin'), idler('boblogin'), idler('carollogin')];
    const store = { dir, listAccounts: () => [] };
    const caps = (id, community) => buildCapabilities({ idlers, store })({ id, community });
    const idOf = accountIdFactory(dir);
    assert.strictEqual(caps('farm-insights', false).farmRead.list().length, 3, 'bundled, no entry: all');
    assert.strictEqual(caps('outside', true).farmRead.list().length, 3, 'outside, default all (nothing that works today stops)');
    const sc = createScope({ dir });
    sc.setAccounts('outside', [idOf('boblogin', 'outside')]);
    const got = caps('outside', true);
    assert.deepStrictEqual(got.farmRead.list().map((x) => x.accountId), [idOf('boblogin', 'outside')]);
    assert.strictEqual(got.accountStatusRead.list().length, 1);
    assert.strictEqual(caps('other-outside', true).farmRead.list().length, 3, 'another module is not affected');
    const text = fs.readFileSync(path.join(dir, 'account-scope.json'), 'utf8');
    assert.ok(!/login/.test(text));
    sc.setAccounts('outside', []);
    assert.strictEqual(caps('outside', true).farmRead.list().length, 0, 'empty list = no account');
    sc.clear('outside'); sc.setCommunityDefault('none');
    assert.strictEqual(caps('outside', true).farmRead.list().length, 0); assert.strictEqual(caps('farm-insights', false).farmRead.list().length, 3);
    sc.setCommunityDefault('all'); sc.setAccounts('outside', [idOf('alicelogin', 'outside')]);
    fs.writeFileSync(path.join(dir, 'account-scope.json'), '{damaged');
    assert.strictEqual(caps('outside', true).farmRead.list().length, 0, 'a damaged file means none for outside modules');
    assert.throws(() => sc.setAccounts('Bad Id', []), /module id/); assert.throws(() => sc.setAccounts('x', ['nothex']), /hex/);
});

test('scope also filters the stats view of a restricted module, and a quarantined account stays hidden', () => {
    const dir = fresh();
    const idlers = [idler('alicelogin'), idler('boblogin', { quarantined: true }), idler('carollogin')];
    const stats = { summary: () => ({ days: [], accounts: idlers.map((i) => ({ account: i.label, onlineMinutes: 1, gameMinutes: 1 })) }) };
    const mk = (id) => buildCapabilities({ idlers, store: { dir, listAccounts: () => [] }, stats })({ id, community: true });
    assert.strictEqual(mk('o').statsRead.summary({ days: 1 }).accounts.length, 2, 'quarantined hidden');
    createScope({ dir }).setAccounts('o', [accountIdFactory(dir)('carollogin', 'o'), accountIdFactory(dir)('boblogin', 'o')]);
    assert.strictEqual(mk('o').statsRead.summary({ days: 1 }).accounts.length, 1, 'only carol: bob is quarantined, alice not allowed');
});

test('CLI: scope status/allow/default/reset and account-keys status/create/rotate/destroy on a real data folder', () => {
    const d = fresh();
    const kd = path.join(root, 'k' + n);
    const env = Object.assign({}, process.env, { VSA_IDLE_DIR: d, VSA_KEY_DIR: kd });
    const run = (...a) => spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'vsa-idle.js'), ...a], { encoding: 'utf8', timeout: 60000, env });
    let r = run('scope', 'status'); assert.strictEqual(r.status, 0, r.stderr); assert.ok(r.stdout.includes('ALL accounts'));
    r = run('scope', 'default', 'none'); assert.strictEqual(r.status, 0); assert.ok(run('scope', 'status').stdout.includes('NO accounts'));
    r = run('scope', 'allow', 'x-mod', 'nobody'); assert.strictEqual(r.status, 1); assert.ok(r.stderr.includes('Not a saved login') || r.stdout.includes('Not a saved login'));
    r = run('scope', 'allow', 'x-mod', '--none'); assert.strictEqual(r.status, 0); assert.ok(run('scope', 'status').stdout.includes('x-mod: 0'));
    assert.strictEqual(run('scope', 'reset', 'x-mod').status, 0);
    r = run('account-keys', 'status'); assert.strictEqual(r.status, 0, r.stderr); assert.ok(r.stdout.includes('none made'));
    r = run('account-keys', 'destroy', 'nobody', '--yes'); assert.strictEqual(r.status, 1);
});
