/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createTelegram, createNotifier } = require('../src/notify');
const { createAutoBackup } = require('../src/autobackup');
const { validate } = require('../src/config');

const TOKEN = '123456789:AAEhBP0av28LExampleTokenForTestsOnly_xy';

test('sendFile posts the file as a document to the own chat and never leaks the token', async () => {
    const calls = [];
    const fetchFn = async (url, init) => { calls.push({ url, init }); return { status: 200 }; };
    const tg = createTelegram({ botToken: TOKEN, chatId: 42, fetchFn });
    const r = await tg.sendFile(Buffer.from('encrypted'), 'vsa-backup-20261128-2151.vsabak', 'caption');
    assert.deepStrictEqual(r, { ok: true });
    assert.strictEqual(calls[0].url, 'https://api.telegram.org/bot' + TOKEN + '/sendDocument');
    assert.strictEqual(calls[0].init.method, 'POST');
    assert.strictEqual(calls[0].init.redirect, 'manual');
    assert.strictEqual(calls[0].init.body.get('chat_id'), '42');
    assert.strictEqual(calls[0].init.body.get('document').name, 'vsa-backup-20261128-2151.vsabak');

    const bad = await createTelegram({ botToken: TOKEN, chatId: 1, fetchFn: async () => ({ status: 400, json: async () => ({ description: 'Bad ' + TOKEN }) }) }).sendFile(Buffer.from('x'), 'a.vsabak');
    assert.strictEqual(bad.ok, false);
    assert.ok(!bad.error.includes(TOKEN));
    const net = await createTelegram({ botToken: TOKEN, chatId: 1, fetchFn: async () => { throw new Error('down /bot' + TOKEN + '/sendDocument'); } }).sendFile(Buffer.from('x'), 'a.vsabak');
    assert.ok(!net.error.includes(TOKEN));
    assert.strictEqual((await createTelegram({ botToken: TOKEN, chatId: 1, fetchFn }).sendFile(Buffer.alloc(0), 'a')).ok, false);
    assert.match((await createTelegram({ botToken: TOKEN, chatId: 1, fetchFn }).sendFile(Buffer.alloc(46 * 1024 * 1024), 'a')).error, /45 MB/);
    assert.strictEqual(calls.length, 1, 'empty and oversized files are not sent');
});

const BASE = { enabled: true, botToken: TOKEN, chatId: '1', system: true, profileNames: true, problems: false, farmDone: false, tokenExpiry: false, dailySummary: null, sendBackup: true, backupAt: '22:00', backupWithPassphrase: true };

// A notifier whose backups are small fake files in a temp folder; "sent" collects what would go to Telegram.
function rig(extra = {}, sendResult = { ok: true }) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-tgb-'));
    const clock = { t: Date.UTC(2026, 10, 28, 20, 59) }; // 21:59 in Warsaw (UTC+1)
    const sent = [];
    const texts = [];
    const made = [];
    const removed = [];
    const phrases = [];
    let counter = 0;
    const n = createNotifier({
        settings: Object.assign({}, BASE, extra.settings || {}),
        send: async (t) => { texts.push(t); return { ok: true }; },
        sendFile: async (data, name, caption) => { sent.push({ bytes: data.length, name, caption }); return typeof sendResult === 'function' ? sendResult() : sendResult; },
        makeBackup: extra.noMake ? null : (phrase) => {
            phrases.push(phrase);
            counter += 1;
            const file = path.join(dir, 'vsa-backup-20261128-' + String(2200 + counter).padStart(4, '0') + '.vsabak');
            fs.writeFileSync(file, 'sealed-bytes');
            made.push(file);
            return { file };
        },
        discardBackup: (file) => { removed.push(file); fs.unlinkSync(file); },
        backupPassphrase: () => (extra.passphrase !== undefined ? extra.passphrase : 'correct horse <&> staple'),
        getAccounts: () => [], now: () => clock.t, timeZone: () => 'Europe/Warsaw',
        stateFile: path.join(dir, 'state.json'), log: { info() {}, warn() {} }
    });
    return { n, clock, sent, texts, made, removed, phrases, dir, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
};

test('sendBackupNow: makes the backup, sends the file WITHOUT any passphrase, deletes it from this machine', async () => {
    const r = rig();
    const out = await r.n.sendBackupNow();
    assert.deepStrictEqual(out, { ok: true });
    assert.strictEqual(r.sent.length, 1);
    assert.match(r.sent[0].name, /^vsa-backup-\d{8}-\d{4}\.vsabak$/);
    assert.deepStrictEqual(r.phrases, [undefined], 'the backup maker gets no phrase of its own: the file uses the configured one');
    assert.ok(!r.sent[0].caption.includes('tg-spoiler'), 'no spoiler');
    assert.ok(!r.sent[0].caption.includes('staple') && !r.sent[0].caption.includes('horse'), 'the configured passphrase is not in the caption');
    assert.ok(r.texts.every((t) => !t.includes('staple')), 'nor in any other message');
    assert.deepStrictEqual(r.removed, r.made, 'the file is gone right after sending');
    assert.strictEqual(fs.existsSync(r.made[0]), false);
    assert.ok(r.n.backupStatus().lastAt !== null);
    r.done();
});

test('without a configured passphrase (or a short one) nothing is made and nothing is sent', async () => {
    for (const phrase of ['', 'short one']) {
        const r = rig({ passphrase: phrase });
        const out = await r.n.sendBackupNow();
        assert.strictEqual(out.ok, false);
        assert.match(out.error, /backup passphrase/);
        assert.strictEqual(r.sent.length, 0);
        assert.strictEqual(r.made.length, 0);
        assert.ok(!out.error.includes(phrase) || phrase === '');
        r.done();
    }
});

test('the old "backupWithPassphrase" setting changes nothing: a passphrase is never put in the chat', async () => {
    for (const value of [true, false]) {
        const r = rig({ settings: { backupWithPassphrase: value } });
        await r.n.sendBackupNow();
        assert.ok(!r.sent[0].caption.includes('tg-spoiler'));
        assert.ok(!r.sent[0].caption.includes('staple'));
        r.done();
    }
});

test('a real backup is encrypted with the configured passphrase (format 2) and opens with it only', () => {
    const { createAutoBackup } = require('../src/autobackup');
    const backup = require('../src/backup');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-tgb-'));
    const data = path.join(dir, 'data');
    fs.mkdirSync(data);
    fs.writeFileSync(path.join(data, 'tokens.json'), '{"a":"b"}');
    const pass = 'config-passphrase-long-123';
    const auto = createAutoBackup({ settings: { auto: false, password: pass, everyDays: 1, keepDays: 7, keep: null, dir: null }, dirs: () => ({ vsa: data }), defaultDir: path.join(dir, 'backups') });
    const made = auto.run();
    const bytes = fs.readFileSync(made.file);
    assert.strictEqual(bytes.subarray(0, 8).toString(), 'VSABAK2\n');
    assert.strictEqual(backup.open(bytes, pass).version, 2);
    assert.throws(() => backup.open(bytes, 'another-passphrase-123'));
    fs.rmSync(dir, { recursive: true, force: true });
});

test('a failed upload still deletes the file, reports the error and never throws', async () => {
    const r = rig({}, { ok: false, error: 'Telegram answered HTTP 413 ' + TOKEN });
    const out = await r.n.sendBackupNow();
    assert.strictEqual(out.ok, false);
    assert.ok(!out.error.includes(TOKEN));
    assert.strictEqual(fs.existsSync(r.made[0]), false);
    assert.match(r.n.backupStatus().error, /413/);
    r.done();
});

test('without a way to make backups, or while one is running, nothing is sent twice', async () => {
    const none = rig({ noMake: true });
    assert.strictEqual((await none.n.sendBackupNow()).ok, false);
    none.done();
    const r = rig();
    const [a, b] = await Promise.all([r.n.sendBackupNow(), r.n.sendBackupNow()]);
    assert.deepStrictEqual([a.ok, b.ok].sort(), [false, true]);
    assert.strictEqual(r.sent.length, 1);
    r.done();
});

test('sendBackupFile refuses every file that is not a vsa backup', async () => {
    const r = rig();
    fs.writeFileSync(path.join(r.dir, 'config.json'), '{"secret":1}');
    assert.strictEqual((await r.n.sendBackupFile(path.join(r.dir, 'config.json'))).ok, false);
    assert.strictEqual((await r.n.sendBackupFile(path.join(r.dir, 'vsa-backup-20261128-9999.vsabak'))).ok, false, 'missing file: reported, not thrown');
    assert.strictEqual(r.sent.length, 0);
    r.done();
});

test('schedule: once a day at 22:00 panel time, not before, not twice, again the next day', async () => {
    const r = rig();
    await r.n.tick();
    assert.strictEqual(r.sent.length, 0, '21:59: not yet');
    r.clock.t += 61 * 1000; // 22:00
    await r.n.tick();
    assert.strictEqual(r.sent.length, 1);
    r.clock.t += 3600 * 1000;
    await r.n.tick();
    assert.strictEqual(r.sent.length, 1, 'same day: not again');
    r.clock.t += 24 * 3600 * 1000;
    await r.n.tick();
    assert.strictEqual(r.sent.length, 2, 'next day');
    r.done();
});

test('schedule: a failure is retried after 30 minutes, at most 3 times a day, then one text message', async () => {
    const r = rig({}, { ok: false, error: 'down' });
    r.clock.t += 61 * 1000;
    await r.n.tick();
    await r.n.tick();
    assert.strictEqual(r.sent.length, 1, 'no retry within 30 minutes');
    r.clock.t += 31 * 60000; await r.n.tick();
    r.clock.t += 31 * 60000; await r.n.tick();
    r.clock.t += 31 * 60000; await r.n.tick();
    assert.strictEqual(r.sent.length, 3);
    assert.strictEqual(r.texts.filter((t) => /Automatic backup failed/.test(t)).length, 1);
    assert.strictEqual(r.made.filter((f) => fs.existsSync(f)).length, 0, 'no failed copy stays on the machine');
    r.done();
});

test('schedule: off without sendBackup, and a backup that already ran today is not repeated after a restart', async () => {
    const off = rig({ settings: { sendBackup: false } });
    off.clock.t += 61 * 1000;
    await off.n.tick();
    assert.strictEqual(off.sent.length, 0);
    off.done();

    const r = rig();
    r.clock.t += 61 * 1000;
    await r.n.tick();
    assert.strictEqual(r.sent.length, 1);
    const again = createNotifier({
        settings: BASE, send: async () => ({ ok: true }), sendFile: async () => { r.sent.push({}); return { ok: true }; },
        makeBackup: () => ({ file: path.join(r.dir, 'vsa-backup-20261128-2299.vsabak') }), discardBackup() {}, backupPassphrase: () => 'x',
        getAccounts: () => [], now: () => r.clock.t, timeZone: () => 'Europe/Warsaw', stateFile: path.join(r.dir, 'state.json'), log: { info() {}, warn() {} }
    });
    await again.tick();
    assert.strictEqual(r.sent.length, 1, 'the day is remembered in the state file');
    r.done();
});

test('config: sendBackup loads without a passphrase (the send is then off); backupAt is a time; the daily summary defaults to 22:00', () => {
    const tg = { enabled: true, botToken: TOKEN, chatId: 1 };
    assert.strictEqual(validate({}).notify.telegram.sendBackup, false);
    assert.strictEqual(validate({}).notify.telegram.backupAt, '22:00');
    assert.strictEqual(validate({}).notify.telegram.dailySummary, '22:00');
    assert.doesNotThrow(() => validate({ notify: { telegram: Object.assign({ sendBackup: true }, tg) } }), 'an old file keeps loading; the notifier refuses to send');
    assert.doesNotThrow(() => validate({ notify: { telegram: Object.assign({ sendBackup: true, backupWithPassphrase: false }, tg) } }));
    const ok = validate({ notify: { telegram: Object.assign({ sendBackup: true }, tg) }, backup: { password: 'a-long-enough-password' } });
    assert.strictEqual(ok.notify.telegram.sendBackup, true);
    assert.throws(() => validate({ notify: { telegram: { backupAt: '10pm' } } }), /backupAt/);
    assert.throws(() => validate({ notify: { telegram: { sendBackup: 'yes' } } }), /sendBackup/);
});

test('the automatic backup reports its file and discard() removes only a vsa backup inside its folder', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-tgb-'));
    const data = path.join(dir, 'data');
    fs.mkdirSync(data);
    fs.writeFileSync(path.join(data, 'config.json'), '{}');
    const auto = createAutoBackup({
        settings: { auto: true, password: 'a-long-enough-password', everyDays: 1, keepDays: 7, keep: null, dir: path.join(dir, 'out') },
        dirs: () => ({ vsa: data, r4rConfig: path.join(dir, 'none1'), r4rApp: path.join(dir, 'none2') }),
        defaultDir: path.join(dir, 'out')
    });
    const made = auto.run();
    assert.ok(fs.existsSync(made.file));
    assert.match(path.basename(made.file), /^vsa-backup-\d{8}-\d{4}\.vsabak$/);
    assert.strictEqual(auto.discard(path.join(data, 'config.json')), false, 'a file outside the backup folder is never deleted');
    assert.ok(fs.existsSync(path.join(data, 'config.json')));
    assert.strictEqual(auto.discard(made.file), true);
    assert.strictEqual(fs.existsSync(made.file), false);
    assert.strictEqual(fs.existsSync(path.dirname(made.file)), false, 'the empty day folder goes too');
    fs.rmSync(dir, { recursive: true, force: true });
});

test('stale backup: after 2 days without a successful send there is one warning a day', async () => {
    let up = true;
    const r = rig({}, () => (up ? { ok: true } : { ok: false, error: 'down' }));
    const DAY = 24 * 3600 * 1000;
    r.clock.t += 61 * 1000; // day 1, 22:00: sent
    await r.n.tick();
    assert.strictEqual(r.sent.length, 1);
    up = false;
    r.clock.t += DAY; await r.n.tick(); // day 2: fails, only one day old
    assert.strictEqual(r.texts.filter((t) => /No backup for/.test(t)).length, 0, 'one missed day is not yet a warning');
    r.clock.t += DAY; await r.n.tick(); // day 3: two days
    assert.strictEqual(r.texts.filter((t) => /No backup for 2 days/.test(t)).length, 1);
    r.clock.t += 3600 * 1000; await r.n.tick();
    assert.strictEqual(r.texts.filter((t) => /No backup for/.test(t)).length, 1, 'once a day');
    r.clock.t += DAY; await r.n.tick();
    assert.strictEqual(r.texts.filter((t) => /No backup for 3 days/.test(t)).length, 1, 'the next day again, with the new count');
    r.done();

    const never = rig({}, { ok: false, error: 'down' });
    never.clock.t += 61 * 1000; await never.n.tick();
    never.clock.t += 3 * DAY; await never.n.tick();
    assert.strictEqual(never.texts.filter((t) => /No backup for/.test(t)).length, 0, 'no warning when nothing was ever sent');
    never.done();
});

test('backup-verify: summarize lists what is inside, and the command refuses a missing file', () => {
    const backup = require('../src/backup');
    const sealed = backup.seal([{ path: 'vsa/config.json', data: Buffer.from('{"a":1}') }, { path: 'vsa/state.json', data: Buffer.from('xx') }], 'passphrase-123-long-enough');
    const info = backup.summarize(backup.open(sealed, 'passphrase-123-long-enough'));
    assert.strictEqual(info.count, 2);
    assert.strictEqual(info.bytes, 9);
    assert.deepStrictEqual(info.paths, ['vsa/config.json', 'vsa/state.json']);
    assert.throws(() => backup.open(sealed, 'wrong-passphrase'), /Wrong password/);

    const { spawnSync } = require('node:child_process');
    const run = spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'vsa-idle.js'), 'backup-verify', path.join(os.tmpdir(), 'no-such-backup.vsabak')], { encoding: 'utf8', env: Object.assign({}, process.env, { VSA_IDLE_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-ver-')) }) });
    assert.strictEqual(run.status, 2);
    assert.match(run.stderr + run.stdout, /Cannot read/);
});

test('backup skips leftovers of hand edits (.bak, .before-*, .old, .tmp) but keeps the real files', () => {
    const backup = require('../src/backup');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-left-'));
    for (const f of ['steam-2fa.json', 'steam-passwords.json', 'steam-2fa.json.before-remove-x.20261007.bak', 'notes.old', 'x.tmp', 'config.json~']) fs.writeFileSync(path.join(dir, f), 'x');
    const names = backup.collect({ r4rConfig: dir }).map((f) => f.path).sort();
    assert.deepStrictEqual(names, ['r4r-config/steam-2fa.json', 'r4r-config/steam-passwords.json']);
    assert.strictEqual(backup.isLeftover('relogin-attempts.json'), false);
    fs.rmSync(dir, { recursive: true, force: true });
});

// deploy.sh against a fake systemctl and npm: a good version stays, a version that does not stay up is rolled back.
test('deploy.sh: keeps a good version, rolls back one that does not stay up, stops early on a bad zip', () => {
    const { spawnSync } = require('node:child_process');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-dep-'));
    const apps = path.join(root, 'apps');
    const bin = path.join(root, 'bin');
    const calls = path.join(root, 'calls.log');
    fs.mkdirSync(path.join(apps, 'vsa-core', 'r4r'), { recursive: true });
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(apps, 'vsa-core', 'package.json'), '{"name":"vsa-core","version":"1.0.0"}');
    fs.writeFileSync(path.join(apps, 'vsa-core', 'r4r', 'config.json'), 'bot-config');
    fs.writeFileSync(path.join(apps, 'vsa-core', 'r4r', 'steamprofiles.db'), 'bot-db');
    // fake systemctl: "is-active" answers "failed" when the running app folder is marked bad
    fs.writeFileSync(path.join(bin, 'systemctl'), '#!/bin/sh\necho "$@" >> "' + calls + '"\n' +
        'if [ "$1" = "is-active" ]; then if grep -q BAD "' + apps + '/vsa-core/package.json"; then echo failed; exit 3; fi; echo active; exit 0; fi\n' +
        'if [ "$1" = "show" ]; then echo 0; fi\nif [ "$1" = "cat" ]; then cat "' + root + '/unit.txt" 2>/dev/null; fi\nexit 0\n', { mode: 0o755 });
    fs.writeFileSync(path.join(bin, 'npm'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });

    const makeZip = (version, extra) => {
        const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-zip-'));
        fs.mkdirSync(path.join(stage, 'vsa-core', 'bin'), { recursive: true });
        fs.writeFileSync(path.join(stage, 'vsa-core', 'package.json'), '{"name":"vsa-core","version":"' + version + '"' + (extra || '') + '}');
        fs.writeFileSync(path.join(stage, 'vsa-core', 'bin', 'vsa-idle.js'), 'console.log("help");\n');
        const zip = path.join(root, 'v' + version + '.zip');
        const r = spawnSync('python3', ['-c', 'import sys,zipfile,os\nz=zipfile.ZipFile(sys.argv[1],"w")\nfor d,_,fs in os.walk(sys.argv[2]):\n  [z.write(os.path.join(d,f),os.path.relpath(os.path.join(d,f),sys.argv[2])) for f in fs]\nz.close()', zip, stage]);
        assert.strictEqual(r.status, 0);
        fs.rmSync(stage, { recursive: true, force: true });
        return zip;
    };
    const run = (zip) => spawnSync('bash', [path.join(__dirname, '..', 'deploy', 'deploy.sh'), zip], {
        encoding: 'utf8', env: Object.assign({}, process.env, { PATH: bin + path.delimiter + process.env.PATH, VSA_APPS_DIR: apps, VSA_SYSTEMCTL: 'systemctl', VSA_DEPLOY_WAIT: '3', HOME: root, VSA_SUDO: '', VSA_DROPIN_DIR: path.join(root, 'dropin') })
    });
    const version = () => JSON.parse(fs.readFileSync(path.join(apps, 'vsa-core', 'package.json'), 'utf8')).version;

    const good = run(makeZip('1.1.0'));
    assert.strictEqual(good.status, 0, good.stdout + good.stderr);
    assert.strictEqual(version(), '1.1.0');
    assert.strictEqual(fs.existsSync(path.join(apps, 'vsa-core', 'r4r', 'steamprofiles.db')), false, 'the old bot database is not carried into the new version');
    assert.strictEqual(fs.readFileSync(path.join(apps, 'vsa-core.old', 'r4r', 'steamprofiles.db'), 'utf8'), 'bot-db', 'it stays in the old folder');
    assert.match(fs.readFileSync(calls, 'utf8'), /disable --now r4r-bot\.timer/, 'the separate bot timer is switched off');
    assert.strictEqual(fs.readFileSync(path.join(apps, 'vsa-core.old', 'package.json'), 'utf8').includes('1.0.0'), true, 'the old version is kept');

    // the secret files get a short-lived plain copy for the rollback; nothing of it stays behind
    const dataDir = path.join(root, '.config', 'vsa-idle');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'tokens.json'), '{"a":"PLAIN"}');
    const leftovers = () => fs.readdirSync(root).filter((f) => f.startsWith('.vsa-pre-vault'));
    assert.deepStrictEqual(leftovers(), [], 'no safety copy after a good deploy');

    const bad = run(makeZip('2.0.0', ',"marker":"BAD"'));
    assert.strictEqual(bad.status, 1, bad.stdout + bad.stderr);
    assert.match(bad.stdout, /ROLLED BACK/);
    assert.strictEqual(version(), '1.1.0', 'the previous version is back');
    assert.deepStrictEqual(leftovers(), [], 'no safety copy after a rollback either');
    assert.strictEqual(fs.readFileSync(path.join(dataDir, 'tokens.json'), 'utf8'), '{"a":"PLAIN"}', 'the secret files are as they were');
    assert.strictEqual(fs.existsSync(path.join(apps, 'vsa-core.failed')), true, 'the failed one is kept for a look');

    // a service file that starts a program which does not exist stops the deploy before anything is touched
    fs.writeFileSync(path.join(root, 'unit.txt'), '[Service]\nWorkingDirectory=/home/USER/vsa-idle\nExecStart=/usr/bin/node /home/USER/vsa-idle/bin/vsa-idle.js run\n');
    const wrongUnit = run(makeZip('3.0.0'));
    assert.notStrictEqual(wrongUnit.status, 0);
    assert.match(wrongUnit.stderr, /does not exist/);
    assert.strictEqual(version(), '1.1.0', 'nothing was changed');
    fs.writeFileSync(path.join(root, 'unit.txt'), '[Service]\nExecStart=/usr/bin/node ' + path.join(apps, 'vsa-core', 'bin', 'vsa-idle.js') + ' run\n');
    fs.mkdirSync(path.join(apps, 'vsa-core', 'bin'), { recursive: true });
    fs.writeFileSync(path.join(apps, 'vsa-core', 'bin', 'vsa-idle.js'), '');
    assert.strictEqual(run(makeZip('3.0.1')).status, 0, 'a service file that points at the program is fine');
    assert.strictEqual(version(), '3.0.1');
    const dropin = path.join(root, 'dropin', 'memory.conf');
    assert.match(fs.readFileSync(dropin, 'utf8'), /NODE_OPTIONS=--max-old-space-size=640/, 'the memory limit drop-in is created');
    fs.writeFileSync(dropin, '[Service]\nEnvironment=NODE_OPTIONS=--max-old-space-size=900\n');
    assert.strictEqual(run(makeZip('3.0.2')).status, 0);
    assert.match(fs.readFileSync(dropin, 'utf8'), /900/, 'a value set by hand is not overwritten');
    fs.rmSync(path.join(root, 'unit.txt'));

    const junk = path.join(root, 'junk.zip');
    fs.writeFileSync(junk, 'not a zip');
    const stopped = run(junk);
    assert.notStrictEqual(stopped.status, 0);
    assert.strictEqual(version(), '3.0.2', 'a bad zip changes nothing');
    fs.rmSync(root, { recursive: true, force: true });
});
