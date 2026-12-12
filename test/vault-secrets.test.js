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
const { createVault, resetVault } = require('../src/vault');
const cs = require('../src/config-secrets');
const tools = require('../src/vault-tools');
const rot = require('../src/vault-rotate');
const backup = require('../src/backup');
const { loadConfig, validate } = require('../src/config');
const { runChecks } = require('../src/doctor');
const { tmpDir } = require('./helpers-modules');

const TOKEN = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw';
const PASS = 'correct horse battery staple';
const roots = [];
function area() {
    const root = tmpDir('vsa-sec-');
    roots.push(root);
    const dirs = { vsa: path.join(root, 'vsa'), r4rConfig: path.join(root, 'sec'), r4rApp: path.join(root, 'app') };
    for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
    const keys = path.join(root, 'keys');
    const vault = createVault({ env: { VSA_KEY_DIR: keys }, platform: 'linux' });
    return { root, dirs, keys, vault, config: path.join(dirs.vsa, 'config.json') };
}
test.after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
// the program-wide vault reads VSA_KEY_DIR; point it at each area when a test goes through loadConfig / backup
const withKeys = (a, fn) => {
    const before = process.env.VSA_KEY_DIR;
    process.env.VSA_KEY_DIR = a.keys; resetVault();
    try { return fn(); } finally { if (before === undefined) delete process.env.VSA_KEY_DIR; else process.env.VSA_KEY_DIR = before; resetVault(); }
};
const writeConfig = (a, extra = {}) => fs.writeFileSync(a.config, JSON.stringify(Object.assign({ notify: { telegram: { enabled: false, botToken: TOKEN, chatId: '42' } }, backup: { auto: true, password: PASS } }, extra), null, 2) + '\n');

test('config secrets: inspect never returns values; seal and open round trip; a sealed value stays where it belongs', () => {
    const a = area();
    const raw = JSON.parse('{"notify":{"telegram":{"botToken":"' + TOKEN + '"}},"backup":{"password":"' + PASS + '"}}');
    assert.deepStrictEqual(cs.inspect(raw), { plain: ['notify.telegram.botToken', 'backup.password'], sealed: [] });
    const sealed = cs.sealSecrets(raw, a.vault);
    assert.deepStrictEqual(sealed.changed, ['notify.telegram.botToken', 'backup.password']);
    assert.ok(!JSON.stringify(sealed.raw).includes(TOKEN) && !JSON.stringify(sealed.raw).includes(PASS));
    assert.deepStrictEqual(cs.openSecrets(sealed.raw, a.vault), raw);
    // moved to the other setting: refused (authenticated data differs)
    const swapped = JSON.parse(JSON.stringify(sealed.raw));
    swapped.backup.password = sealed.raw.notify.telegram.botToken;
    assert.throws(() => cs.openSecrets(swapped, a.vault), (e) => e.code === 'ESEALTAMPER');
    assert.strictEqual(cs.openSecrets({ notify: {} }, a.vault).notify.constructor, Object);
});

test('seal-config: dry run changes nothing; a real run keeps a copy, leaves no plain text, and the program still reads the config', () => {
    const a = area();
    writeConfig(a);
    const before = fs.readFileSync(a.config, 'utf8');
    const dry = tools.sealConfig(a.config, { dryRun: true, vault: a.vault });
    assert.deepStrictEqual(dry.toSeal, ['notify.telegram.botToken', 'backup.password']);
    assert.strictEqual(fs.readFileSync(a.config, 'utf8'), before);

    const r = tools.sealConfig(a.config, { vault: a.vault });
    assert.deepStrictEqual(r.sealed, ['notify.telegram.botToken', 'backup.password']);
    assert.strictEqual(fs.readFileSync(r.copy, 'utf8'), before, 'the copy is the old file');
    assert.strictEqual(fs.statSync(r.copy).mode & 0o077, 0, 'the copy is private');
    const now = fs.readFileSync(a.config, 'utf8');
    assert.ok(!now.includes(TOKEN) && !now.includes(PASS), 'no plain text left in config.json');

    withKeys(a, () => {
        const config = loadConfig(a.config);
        assert.strictEqual(config.notify.telegram.botToken, TOKEN);
        assert.strictEqual(config.backup.password, PASS);
    });
    // a second run has nothing to do
    assert.deepStrictEqual(tools.sealConfig(a.config, { vault: a.vault }).sealed, []);
    // validating the RAW sealed file (as the module manager does when it edits "modules") works
    assert.doesNotThrow(() => validate(JSON.parse(now)));
});

test('seal-config: a missing key stops the program with a clear message, never a blank secret; invalid JSON changes nothing', () => {
    const a = area();
    writeConfig(a);
    tools.sealConfig(a.config, { vault: a.vault });
    fs.rmSync(path.join(a.keys, 'sessions.key'));
    withKeys(a, () => assert.throws(() => loadConfig(a.config), /sealed secret in the file cannot be opened/));
    const b = area();
    fs.writeFileSync(b.config, '{ nope');
    assert.throws(() => tools.sealConfig(b.config, { vault: b.vault }), /not valid JSON/);
    assert.strictEqual(fs.readFileSync(b.config, 'utf8'), '{ nope');
    assert.deepStrictEqual(fs.readdirSync(b.dirs.vsa), ['config.json']);
});

test('doctor: plain secrets in config.json are a warning, sealed ones are fine', async () => {
    const a = area();
    writeConfig(a);
    const { createStore } = require('../src/store');
    const run = async () => withKeys(a, () => runChecks({ store: createStore(a.dirs.vsa), loadConfig, configFile: a.config, offline: true, fetchFn: async () => { throw new Error('offline'); } }))
        .then((list) => list.find((r) => r.name === 'Secrets in config.json'));
    const warn = await run();
    assert.strictEqual(warn.status, 'warn');
    assert.match(warn.detail, /vault seal-config/);
    assert.ok(!warn.detail.includes(TOKEN) && !warn.detail.includes(PASS));
    tools.sealConfig(a.config, { vault: a.vault });
    assert.strictEqual((await run()).status, 'ok');
});

test('backup: the config goes into a backup with its secrets opened and comes back sealed with the keys of the machine it is restored to', () => {
    const a = area();
    writeConfig(a);
    tools.sealConfig(a.config, { vault: a.vault });
    const bytes = withKeys(a, () => backup.readEntry({ path: 'vsa/config.json', abs: a.config }));
    const plain = JSON.parse(bytes.toString('utf8'));
    assert.strictEqual(plain.notify.telegram.botToken, TOKEN, 'opened inside the (separately encrypted) backup');
    // another machine: other keys
    const b = area();
    const restored = withKeys(b, () => backup.restoreBytes('vsa/config.json', bytes));
    const text = restored.toString('utf8');
    assert.ok(!text.includes(TOKEN) && !text.includes(PASS), 'sealed again on restore');
    withKeys(b, () => assert.strictEqual(cs.openSecrets(JSON.parse(text), b.vault).notify.telegram.botToken, TOKEN));
    // "vault seal" (all files) does not touch config.json silently
    const res = tools.sealAll(b.dirs, { vault: b.vault });
    assert.ok(!res.sealed.includes('vsa/config.json'));
});

// ---- rotation ----
function seedSealed(a) {
    const v = a.vault;
    const w = (file, domain, aad, text) => v.writeFileSealed(file, domain, aad, text);
    w(path.join(a.dirs.vsa, 'tokens.json'), 'sessions', 'sessions|vsa/tokens.json', JSON.stringify({ alice: 'refresh-A', bob: 'refresh-B' }));
    w(path.join(a.dirs.vsa, 'web-token'), 'sessions', 'sessions|vsa/web-token', 'f'.repeat(64));
    w(path.join(a.dirs.r4rConfig, 'steam-2fa.json'), 'guard', 'guard|r4r/steam-2fa.json', JSON.stringify({ shared: 'G1' }));
    writeConfig(a);
    tools.sealConfig(a.config, { vault: v });
    fs.writeFileSync(path.join(a.dirs.r4rApp, 'config.json'), JSON.stringify({ apiToken: v.seal('sessions', 'sessions|r4r/config.json#apiToken', 'api-secret') }));
}
const readPlain = (a, vault) => ({
    tokens: JSON.parse(vault.open('sessions', 'sessions|vsa/tokens.json', fs.readFileSync(path.join(a.dirs.vsa, 'tokens.json'), 'utf8').trim())),
    web: vault.open('sessions', 'sessions|vsa/web-token', fs.readFileSync(path.join(a.dirs.vsa, 'web-token'), 'utf8').trim()),
    guard: JSON.parse(vault.open('guard', 'guard|r4r/steam-2fa.json', fs.readFileSync(path.join(a.dirs.r4rConfig, 'steam-2fa.json'), 'utf8').trim())),
    api: vault.open('sessions', 'sessions|r4r/config.json#apiToken', JSON.parse(fs.readFileSync(path.join(a.dirs.r4rApp, 'config.json'), 'utf8')).apiToken),
    cfg: cs.openSecrets(JSON.parse(fs.readFileSync(a.config, 'utf8')), vault)
});
const fresh = (a) => createVault({ env: { VSA_KEY_DIR: a.keys }, platform: 'linux' });

test('rotate: dry run lists counts and changes nothing', () => {
    const a = area(); seedSealed(a);
    const before = fs.readFileSync(path.join(a.dirs.vsa, 'tokens.json'), 'utf8');
    const kid = a.vault.keyFor('sessions').kid;
    const r = rot.rotate(a.dirs, 'sessions', { dryRun: true, vault: a.vault });
    assert.deepStrictEqual(r.files.sort(), ['r4r-app/config.json', 'vsa/config.json', 'vsa/tokens.json', 'vsa/web-token']);
    assert.strictEqual(r.values, 5);
    assert.ok(!JSON.stringify(r).includes('refresh-A'), 'no secret in the report');
    assert.strictEqual(fs.readFileSync(path.join(a.dirs.vsa, 'tokens.json'), 'utf8'), before);
    assert.strictEqual(fresh(a).keyFor('sessions').kid, kid);
    assert.deepStrictEqual(fs.readdirSync(a.keys).filter((f) => /next|rotate/.test(f)), []);
});

test('rotate sessions: every sessions secret opens with the NEW key only, guard data is untouched, the old key is kept apart', () => {
    const a = area(); seedSealed(a);
    const guardBefore = fs.readFileSync(path.join(a.dirs.r4rConfig, 'steam-2fa.json'), 'utf8');
    const oldKid = a.vault.keyFor('sessions').kid;
    const r = rot.rotate(a.dirs, 'sessions', { vault: a.vault });
    assert.notStrictEqual(r.newKid, oldKid);
    const v2 = fresh(a);
    assert.strictEqual(v2.keyFor('sessions').kid, r.newKid);
    const plain = readPlain(a, v2);
    assert.deepStrictEqual(plain.tokens, { alice: 'refresh-A', bob: 'refresh-B' });
    assert.strictEqual(plain.web, 'f'.repeat(64));
    assert.strictEqual(plain.api, 'api-secret');
    assert.strictEqual(plain.cfg.notify.telegram.botToken, TOKEN);
    assert.strictEqual(plain.cfg.backup.password, PASS);
    assert.deepStrictEqual(plain.guard, { shared: 'G1' });
    assert.strictEqual(fs.readFileSync(path.join(a.dirs.r4rConfig, 'steam-2fa.json'), 'utf8'), guardBefore, 'guard file not rewritten');
    assert.ok(r.oldKeyKept && fs.existsSync(r.oldKeyKept));
    assert.strictEqual(fs.statSync(r.oldKeyKept).mode & 0o077, 0);
    assert.ok(!fs.existsSync(path.join(a.keys, 'rotate-sessions.json')) && !fs.existsSync(path.join(a.keys, 'sessions.key.next')));
    // the data now carries the new key id, and the kept old key file is a different key
    assert.ok(fs.readFileSync(path.join(a.dirs.vsa, 'web-token'), 'utf8').includes('.' + r.newKid + '.'));
    assert.notStrictEqual(fs.readFileSync(r.oldKeyKept, 'utf8'), fs.readFileSync(path.join(a.keys, 'sessions.key'), 'utf8'));
    // a later rotation works again, and .prev copies sealed with the old key are gone
    assert.ok(!fs.existsSync(path.join(a.dirs.vsa, 'tokens.json.prev')));
    const again = rot.rotate(a.dirs, 'sessions', { vault: v2 });
    assert.ok(again.newKid && again.newKid !== r.newKid);
    assert.deepStrictEqual(readPlain(a, fresh(a)).tokens, { alice: 'refresh-A', bob: 'refresh-B' });
});

test('rotate guard: only guard data changes', () => {
    const a = area(); seedSealed(a);
    const tokensBefore = fs.readFileSync(path.join(a.dirs.vsa, 'tokens.json'), 'utf8');
    const r = rot.rotate(a.dirs, 'guard', { vault: a.vault });
    assert.deepStrictEqual(r.files, ['r4r-config/steam-2fa.json']);
    assert.strictEqual(fs.readFileSync(path.join(a.dirs.vsa, 'tokens.json'), 'utf8'), tokensBefore);
    assert.deepStrictEqual(readPlain(a, fresh(a)).guard, { shared: 'G1' });
});

test('rotate: a file that cannot be opened stops everything before anything is written', () => {
    const a = area(); seedSealed(a);
    const tokens = path.join(a.dirs.vsa, 'tokens.json');
    const damaged = fs.readFileSync(tokens, 'utf8').trim();
    fs.writeFileSync(tokens, damaged.slice(0, -4) + 'AAAA\n');
    const web = fs.readFileSync(path.join(a.dirs.vsa, 'web-token'), 'utf8');
    const kid = a.vault.keyFor('sessions').kid;
    assert.throws(() => rot.rotate(a.dirs, 'sessions', { vault: a.vault }), (e) => e.code === 'ESEALTAMPER');
    assert.strictEqual(fresh(a).keyFor('sessions').kid, kid, 'the key is unchanged');
    assert.strictEqual(fs.readFileSync(path.join(a.dirs.vsa, 'web-token'), 'utf8'), web, 'other files are unchanged');
    assert.deepStrictEqual(fs.readdirSync(a.keys).filter((f) => /next|rotate/.test(f)), [], 'no journal, no new key left behind');
});

test('rotate: an interrupted rotation is finished with --resume (files already done are skipped), or dropped with --abandon', () => {
    const a = area(); seedSealed(a);
    // simulate a crash in the middle of phase B: the journal and the new key exist, one file is already re-sealed
    const oldKid = a.vault.keyFor('sessions').kid;
    const newKey = require('node:crypto').randomBytes(32);
    const newKid = require('../src/vault').keyId(newKey);
    a.vault.writeNewPrivateFile(path.join(a.keys, 'sessions.key.next'), newKey.toString('hex') + '\n');
    a.vault.writeNewPrivateFile(path.join(a.keys, 'rotate-sessions.json'), JSON.stringify({ domain: 'sessions', oldKid, newKid }) + '\n');
    const half = createVault({ env: { VSA_KEY_DIR: a.keys }, platform: 'linux' });
    half.setKeyProvider((d) => (d === 'sessions' ? newKey : a.vault.keyFor(d).key));
    const webFile = path.join(a.dirs.vsa, 'web-token');
    half.writeFileSealed(webFile, 'sessions', 'sessions|vsa/web-token', 'f'.repeat(64));

    assert.throws(() => rot.rotate(a.dirs, 'sessions', { vault: a.vault }), /not finished/);
    const done = rot.rotate(a.dirs, 'sessions', { vault: a.vault, resume: true });
    assert.strictEqual(done.newKid, newKid);
    assert.ok(!done.files.includes('vsa/web-token'), 'the file that was already done is skipped');
    const plain = readPlain(a, fresh(a));
    assert.deepStrictEqual(plain.tokens, { alice: 'refresh-A', bob: 'refresh-B' });
    assert.strictEqual(plain.web, 'f'.repeat(64));
    assert.throws(() => rot.rotate(a.dirs, 'sessions', { vault: fresh(a), resume: true }), /no unfinished/);

    const b = area(); seedSealed(b);
    b.vault.writeNewPrivateFile(path.join(b.keys, 'sessions.key.next'), 'aa'.repeat(32) + '\n');
    b.vault.writeNewPrivateFile(path.join(b.keys, 'rotate-sessions.json'), '{"domain":"sessions"}\n');
    assert.strictEqual(rot.rotate(b.dirs, 'sessions', { vault: b.vault, abandon: true }).abandoned, true);
    assert.deepStrictEqual(fs.readdirSync(b.keys).filter((f) => /next|rotate/.test(f)), []);
});

test('rotate: refuses a key that does not come from a key file, and unknown domains', () => {
    const a = area(); seedSealed(a);
    const credDir = tmpDir('vsa-cred-'); roots.push(credDir);
    fs.writeFileSync(path.join(credDir, 'vsa-sessions.key'), 'ab'.repeat(32) + '\n', { mode: 0o600 });
    const viaCred = createVault({ env: { CREDENTIALS_DIRECTORY: credDir, VSA_KEY_DIR: a.keys }, platform: 'linux' });
    assert.throws(() => rot.rotate(a.dirs, 'sessions', { vault: viaCred, dryRun: true }), /does not come from a key file/);
    assert.throws(() => rot.rotate(a.dirs, 'nope', { vault: a.vault }), /domain must be/);
});

test('rotate: the command line demands --service-stopped and prints no secret', () => {
    const { spawnSync } = require('node:child_process');
    const a = area(); seedSealed(a);
    const env = Object.assign({}, process.env, { VSA_IDLE_DIR: a.dirs.vsa, VSA_KEY_DIR: a.keys, R4R_2FA_DIR: a.dirs.r4rConfig, R4R_DATA_DIR: a.dirs.r4rApp });
    const bin = path.join(__dirname, '..', 'bin', 'vsa-idle.js');
    const refuse = spawnSync(process.execPath, [bin, 'vault', 'rotate', 'sessions'], { env, encoding: 'utf8' });
    assert.notStrictEqual(refuse.status, 0);
    assert.match(refuse.stderr + refuse.stdout, /--service-stopped/);
    const dry = spawnSync(process.execPath, [bin, 'vault', 'rotate', 'sessions', '--dry-run'], { env, encoding: 'utf8' });
    assert.strictEqual(dry.status, 0, dry.stderr);
    assert.match(dry.stdout, /Would re-seal 5 value\(s\) in 4 file\(s\)/);
    for (const secret of ['refresh-A', TOKEN, PASS, 'api-secret']) assert.ok(!(dry.stdout + dry.stderr).includes(secret));
    const real = spawnSync(process.execPath, [bin, 'vault', 'rotate', 'sessions', '--service-stopped'], { env, encoding: 'utf8' });
    assert.strictEqual(real.status, 0, real.stderr);
    assert.match(real.stdout, /New sessions key id/);
    const seal = spawnSync(process.execPath, [bin, 'vault', 'seal-config', '--dry-run'], { env, encoding: 'utf8' });
    assert.match(seal.stdout, /Would seal in config\.json: nothing/);
});
