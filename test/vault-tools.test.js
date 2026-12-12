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
const backup = require('../src/backup');
const tools = require('../src/vault-tools');
const { getVault } = require('../src/vault');

function layout() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-tools-'));
    const dirs = { vsa: path.join(root, 'vsa-idle'), r4rConfig: path.join(root, 'r4r'), r4rApp: path.join(root, 'app') };
    for (const d of [dirs.vsa, path.join(dirs.r4rConfig, 'panel'), dirs.r4rApp]) fs.mkdirSync(d, { recursive: true });
    const w = (d, n, text) => fs.writeFileSync(path.join(d, n), text, { mode: 0o600 });
    w(dirs.vsa, 'tokens.json', '{"alpha":"RT-ALPHA-SECRET"}');
    w(dirs.vsa, 'config.json', '{"web":{"enabled":true}}');
    w(dirs.r4rConfig, 'steam-passwords.json', '{"alpha":"PASSWORD-ALPHA"}');
    w(dirs.r4rConfig, 'steam-2fa.json', '{"alpha":{"shared_secret":"SHARED-ALPHA","identity_secret":"IDENT-ALPHA","revocation_code":"RCODE-ALPHA"}}');
    w(dirs.r4rConfig, 'alpha.2fa-pending.json', '{"shared_secret":"PENDING-ALPHA"}');
    w(path.join(dirs.r4rConfig, 'panel'), 'qr-sessions.json', '{"version":1,"accounts":[{"steamId":"1","cookies":["COOKIE-ALPHA"]}]}');
    w(dirs.r4rApp, 'config.json', '{"apiToken":"API-KEY-SECRET","other":1}');
    w(dirs.vsa, 'tokens.json.prev', '{"alpha":"OLD-RT-SECRET"}');
    return { root, dirs };
}

const leaks = (dir) => {
    const found = [];
    const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/SECRET|ALPHA/.test(fs.readFileSync(p, 'utf8')) && e.name !== 'config.json') found.push(p); } };
    walk(dir);
    return found;
};

test('seal: every secret file is sealed, others are left alone, a second run changes nothing', () => {
    const { dirs } = layout();
    const first = tools.sealAll(dirs);
    assert.deepStrictEqual(first.sealed.sort(), ['r4r-app/config.json', 'r4r-config/alpha.2fa-pending.json', 'r4r-config/panel/qr-sessions.json', 'r4r-config/steam-2fa.json', 'r4r-config/steam-passwords.json', 'vsa/tokens.json']);
    assert.strictEqual(fs.readFileSync(path.join(dirs.vsa, 'config.json'), 'utf8'), '{"web":{"enabled":true}}');
    assert.ok(!/API-KEY-SECRET/.test(fs.readFileSync(path.join(dirs.r4rApp, 'config.json'), 'utf8')));
    assert.ok(JSON.parse(fs.readFileSync(path.join(dirs.r4rApp, 'config.json'), 'utf8')).other === 1);
    const second = tools.sealAll(dirs);
    assert.deepStrictEqual(second.sealed, []);
    assert.strictEqual(second.already.length, 6);
});

test('seal: the plain .prev copy is reported, and deleted only when asked', () => {
    const { dirs } = layout();
    const report = tools.sealAll(dirs);
    assert.deepStrictEqual(report.leftovers, [path.join(dirs.vsa, 'tokens.json.prev')]);
    assert.ok(fs.existsSync(path.join(dirs.vsa, 'tokens.json.prev')));
    tools.sealAll(dirs, { removeLeftovers: true });
    assert.ok(!fs.existsSync(path.join(dirs.vsa, 'tokens.json.prev')));
    assert.deepStrictEqual(leaks(dirs.vsa).concat(leaks(dirs.r4rConfig)), []);
});

test('backup: sealed files go into the backup as plain text and come back sealed with this machine\'s keys', () => {
    const { dirs } = layout();
    tools.sealAll(dirs);
    const found = backup.collect(dirs);
    const file = backup.seal(found.map((f) => ({ path: f.path, data: backup.readEntry(f) })), 'backup password 1');
    const opened = backup.open(file, 'backup password 1');
    const byPath = new Map(opened.files.map((f) => [f.path, f.data.toString('utf8')]));
    assert.match(byPath.get('vsa/tokens.json'), /RT-ALPHA-SECRET/);
    assert.match(byPath.get('r4r-config/steam-2fa.json'), /RCODE-ALPHA/);
    assert.match(byPath.get('r4r-app/config.json'), /API-KEY-SECRET/);

    const target = layout();
    for (const f of fs.readdirSync(target.dirs.vsa)) fs.rmSync(path.join(target.dirs.vsa, f));
    const planned = backup.plan(opened.files, target.dirs);
    backup.apply(opened.files, planned);
    assert.ok(!fs.readFileSync(path.join(target.dirs.vsa, 'tokens.json'), 'utf8').includes('RT-ALPHA'));
    assert.strictEqual(getVault().readJsonFile(path.join(target.dirs.vsa, 'tokens.json'), 'sessions', 'sessions|vsa/tokens.json', null).alpha, 'RT-ALPHA-SECRET');
    assert.ok(!fs.readFileSync(path.join(target.dirs.r4rApp, 'config.json'), 'utf8').includes('API-KEY-SECRET'));
    assert.ok(!fs.readFileSync(path.join(target.dirs.r4rConfig, 'steam-2fa.json'), 'utf8').includes('RCODE'));
});

test('unseal writes one file back as plain text for editing; unknown names are refused', () => {
    const { dirs } = layout();
    tools.sealAll(dirs);
    const file = tools.unseal(dirs, 'steam-passwords.json');
    assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).alpha, 'PASSWORD-ALPHA');
    assert.throws(() => tools.unseal(dirs, 'config.json.evil'), /Unknown secret file/);
    tools.sealAll(dirs);
    assert.ok(!fs.readFileSync(file, 'utf8').includes('PASSWORD-ALPHA'));
});
