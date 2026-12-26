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
const asf = require('../src/asf-migrate');
const { validate } = require('../src/config');

const folder = (files) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-asf-')); for (const [n, v] of Object.entries(files)) fs.writeFileSync(path.join(d, n), typeof v === 'string' ? v : JSON.stringify(v)); return d; };

test('games and status are taken; passwords, tokens and keys are never read into the result, only counted', () => {
    const d = folder({
        'alice.json': { Enabled: true, SteamLogin: 'alice_login', SteamPassword: 'P@ssw0rd-SECRET', SteamParentalCode: '1234', OnlineStatus: 7, GamesPlayedWhileIdle: [730, 440, 730, -1, 'x'], TelegramBotToken: 'TOKEN-SECRET' },
        'bob.json': { Enabled: false, SteamLogin: 'bob_login', GamesPlayedWhileIdle: [10] },
        'ASF.json': { Headless: true, IPCPassword: 'IPC-SECRET' }, 'x.example.json': {}, 'broken.json': '{nope'
    });
    const s = asf.scanFolder(d); const p = asf.propose(s.bots);
    const text = JSON.stringify([s, p]);
    for (const secret of ['P@ssw0rd', 'TOKEN-SECRET', 'IPC-SECRET', '1234']) assert.ok(!text.includes(secret), secret);
    assert.deepStrictEqual(p.config.accountSettings, { alice_login: { mode: 'selected', selectedApps: [730, 440] } });
    assert.strictEqual(p.config.persona, 'invisible'); assert.deepStrictEqual(p.needLogin, ['alice_login']);
    assert.ok(p.notes.some((n) => /bob_login: disabled in ASF/.test(n)));
    assert.strictEqual(p.skippedSecretFields, 3);
    assert.ok(s.skipped.some((x) => /broken.json.*not valid JSON/.test(x)) && s.skipped.some((x) => /ASF.json/.test(x)));
});
test('the proposal is valid VSA config, and different online statuses are not forced into one', () => {
    const d = folder({ 'a.json': { Enabled: true, SteamLogin: 'aa', OnlineStatus: 1, GamesPlayedWhileIdle: [1] }, 'b.json': { Enabled: true, SteamLogin: 'bb', OnlineStatus: 7 } });
    const p = asf.propose(asf.scanFolder(d).bots);
    assert.strictEqual(p.config.persona, undefined); assert.ok(p.notes.some((n) => /different online statuses/.test(n)));
    assert.doesNotThrow(() => validate({ accountSettings: p.config.accountSettings }));
});
test('hostile input: huge files, links, bad logins, wrong types and too many games are handled without throwing', () => {
    const d = folder({ 'big.json': '{"a":"' + 'x'.repeat(300000) + '"}', 'arr.json': '[1,2]', 'badlogin.json': { Enabled: true, SteamLogin: '../../etc/passwd' }, 'many.json': { Enabled: true, SteamLogin: 'many', GamesPlayedWhileIdle: Array.from({ length: 500 }, (_, i) => i + 1) } });
    try { fs.symlinkSync('/etc/passwd', path.join(d, 'link.json')); } catch (e) { /* no symlinks here */ }
    const s = asf.scanFolder(d);
    assert.strictEqual(s.bots.length, 1); assert.strictEqual(s.bots[0].selectedApps.length, 200);
    assert.ok(s.skipped.length >= 3);
    assert.strictEqual(asf.scanFolder('/nonexistent-folder').error, 'cannot read the folder');
});
