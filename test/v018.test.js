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
const { validate } = require('../src/config');
const { effective, changes } = require('../src/account-settings');
const { inWindow } = require('../src/schedule');
const { createGoals } = require('../src/goals');
const backup = require('../src/backup');
const { createNotifier, sendServiceFailed } = require('../src/notify');

const TOKEN = '123456789:' + 'A'.repeat(35);
const SETTINGS = { enabled: true, botToken: TOKEN, chatId: '42', problems: true, startup: true, farmDone: true, rep4rep: true, profileNames: true, panelUrl: null, dailySummary: null, offlineMinutes: 30, tokenExpiry: true, goals: true };

function tmpdir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-v018-')); }

// ---------- config ----------

test('config: activeHours and goals are validated, per account and globally', () => {
    const ok = validate({ idle: { activeHours: { from: '22:00', to: '07:00' } }, accountSettings: { a: { goals: { 730: 500 }, activeHours: { from: '01:00', to: '05:30' } } } });
    assert.deepStrictEqual(ok.idle.activeHours, { from: '22:00', to: '07:00' });
    assert.deepStrictEqual(ok.accountSettings.a.goals, { 730: 500 });
    assert.strictEqual(validate({}).idle.activeHours, null);

    for (const bad of [{ from: '22:00', to: '22:00' }, { from: '25:00', to: '01:00' }, { from: '22:00' }, 'night', [], { from: '22:00', to: '07:00', x: 1 }]) {
        assert.throws(() => validate({ idle: { activeHours: bad } }), /activeHours/);
    }
    for (const bad of [{ abc: 5 }, { 730: 0 }, { 730: 'x' }, { 730: 100001 }, { 0: 5 }, [], 5]) {
        assert.throws(() => validate({ accountSettings: { a: { goals: bad } } }), /goals/);
    }
});

test('config: the Telegram flags tokenExpiry and goals default to on and must be booleans', () => {
    const tg = validate({}).notify.telegram;
    assert.strictEqual(tg.tokenExpiry, true);
    assert.strictEqual(tg.goals, true);
    assert.throws(() => validate({ notify: { telegram: { tokenExpiry: 'yes' } } }), /tokenExpiry/);
});

test('effective: finished goals are added to the excluded games, active hours of the account win', () => {
    const config = validate({ idle: { excludeApps: [5], activeHours: { from: '22:00', to: '07:00' } } });
    const plain = effective(config, {});
    assert.deepStrictEqual(plain.idle.excludeApps, [5]);
    assert.deepStrictEqual(plain.idle.activeHours, { from: '22:00', to: '07:00' });

    const own = effective(config, { activeHours: { from: '01:00', to: '02:00' } }, [730, 5]);
    assert.deepStrictEqual(own.idle.excludeApps.slice().sort(), [5, 730]);
    assert.deepStrictEqual(own.idle.activeHours, { from: '01:00', to: '02:00' });
    assert.strictEqual(changes(plain, own).idle, true);
    assert.strictEqual(changes(plain, effective(config, {})).idle, false);
});

// ---------- active hours ----------

test('inWindow: normal window, window across midnight, no window, bad window', () => {
    const at = (h, m) => Date.UTC(2026, 10, 28, h, m); // UTC zone
    const day = { from: '09:00', to: '17:00' };
    assert.strictEqual(inWindow(day, at(9, 0), 'UTC'), true);
    assert.strictEqual(inWindow(day, at(16, 59), 'UTC'), true);
    assert.strictEqual(inWindow(day, at(17, 0), 'UTC'), false);
    assert.strictEqual(inWindow(day, at(3, 0), 'UTC'), false);

    const night = { from: '22:00', to: '07:00' };
    assert.strictEqual(inWindow(night, at(23, 30), 'UTC'), true);
    assert.strictEqual(inWindow(night, at(2, 0), 'UTC'), true);
    assert.strictEqual(inWindow(night, at(7, 0), 'UTC'), false);
    assert.strictEqual(inWindow(night, at(12, 0), 'UTC'), false);

    assert.strictEqual(inWindow(null, at(12, 0), 'UTC'), true);
    assert.strictEqual(inWindow({ from: 'x', to: 'y' }, at(12, 0), 'UTC'), true);
});

test('inWindow uses the time zone of the panel', () => {
    const ms = Date.UTC(2026, 10, 28, 21, 30); // 22:30 in Warsaw (UTC+1)
    assert.strictEqual(inWindow({ from: '22:00', to: '23:00' }, ms, 'Europe/Warsaw'), true);
    assert.strictEqual(inWindow({ from: '22:00', to: '23:00' }, ms, 'UTC'), false);
});

// ---------- goals ----------

test('goals: counts only games with a goal, reports a reached goal once, can be raised again, survives a restart', () => {
    const dir = tmpdir();
    const file = path.join(dir, 'goals.json');
    let goals = createGoals({ file });
    const set = { 730: 1, 440: 5 };

    for (let i = 0; i < 59; i++) goals.add('ab***d', set, [730, 440, 999], 1);
    assert.deepStrictEqual(goals.completed('ab***d', set), []);
    goals.add('ab***d', set, [730, 440, 999], 1);
    assert.deepStrictEqual(goals.completed('ab***d', set), [730]);
    assert.deepStrictEqual(goals.takeNewlyCompleted('ab***d', set), [730]);
    assert.deepStrictEqual(goals.takeNewlyCompleted('ab***d', set), []);
    assert.strictEqual(goals.played('ab***d', 999), 0, 'a game without a goal is not counted');
    assert.deepStrictEqual(goals.progress('ab***d', set).find((p) => p.appid === 440), { appid: 440, hours: 5, playedHours: 1 });

    goals.save();
    goals = createGoals({ file });
    assert.deepStrictEqual(goals.completed('ab***d', set), [730]);
    assert.deepStrictEqual(goals.takeNewlyCompleted('ab***d', set), [], 'announced state is kept');

    // raising the goal re-opens it, reaching it again is reported again
    assert.deepStrictEqual(goals.completed('ab***d', { 730: 2 }), []);
    assert.deepStrictEqual(goals.takeNewlyCompleted('ab***d', { 730: 2 }), []);
    goals.add('ab***d', { 730: 2 }, [730], 60);
    assert.deepStrictEqual(goals.takeNewlyCompleted('ab***d', { 730: 2 }), [730]);

    if (process.platform !== 'win32') goals.save();
    goals.forget('ab***d');
    assert.strictEqual(goals.played('ab***d', 730), 0);
});

test('goals: ignores bad amounts and a damaged file', () => {
    const dir = tmpdir();
    const file = path.join(dir, 'goals.json');
    fs.writeFileSync(file, '{not json');
    const goals = createGoals({ file });
    goals.add('x', { 1: 1 }, [1], -5);
    goals.add('x', { 1: 1 }, [1], 120);
    goals.add('x', null, [1], 1);
    assert.strictEqual(goals.played('x', 1), 0);
});

// ---------- backup ----------

function makeDirs() {
    const root = tmpdir();
    const dirs = { vsa: path.join(root, 'vsa'), r4rConfig: path.join(root, 'r4r'), r4rApp: path.join(root, 'app') };
    fs.mkdirSync(dirs.vsa); fs.mkdirSync(path.join(dirs.r4rConfig, 'panel'), { recursive: true }); fs.mkdirSync(dirs.r4rApp);
    fs.writeFileSync(path.join(dirs.vsa, 'tokens.json'), '{"a":"tok"}');
    fs.writeFileSync(path.join(dirs.vsa, 'config.json'), '{"persona":"away"}');
    fs.writeFileSync(path.join(dirs.vsa, 'web-token'), 'not backed up');
    fs.writeFileSync(path.join(dirs.r4rConfig, 'steam-passwords.json'), '{"x":"y"}');
    fs.writeFileSync(path.join(dirs.r4rConfig, 'panel', 'paused.json'), '{}');
    fs.writeFileSync(path.join(dirs.r4rApp, 'steamprofiles.db'), Buffer.from([0, 1, 2, 3, 255]));
    fs.writeFileSync(path.join(dirs.r4rApp, 'index.js'), 'not backed up');
    return dirs;
}

test('backup: collects only the known files, seals and opens with the right password', () => {
    const dirs = makeDirs();
    const found = backup.collect(dirs);
    assert.deepStrictEqual(found.map((f) => f.path).sort(), ['r4r-app/steamprofiles.db', 'r4r-config/panel/paused.json', 'r4r-config/steam-passwords.json', 'vsa/config.json', 'vsa/tokens.json']);

    const file = backup.seal(found.map((f) => ({ path: f.path, data: fs.readFileSync(f.abs) })), 'correct horse battery staple');
    assert.ok(!file.includes(Buffer.from('tok')) && !file.includes(Buffer.from('steam-passwords')), 'nothing readable in the file');
    const opened = backup.open(file, 'correct horse battery staple');
    assert.strictEqual(opened.files.length, 5);
    assert.deepStrictEqual(opened.files.find((f) => f.path === 'r4r-app/steamprofiles.db').data, Buffer.from([0, 1, 2, 3, 255]));
});

test('backup: wrong password, damaged file and foreign files are refused', () => {
    const file = backup.seal([{ path: 'vsa/tokens.json', data: Buffer.from('{}') }], 'password number one!!');
    assert.throws(() => backup.open(file, 'password number two!!'), /Wrong password/);
    const damaged = Buffer.from(file);
    damaged[damaged.length - 20] ^= 1;
    assert.throws(() => backup.open(damaged, 'password number one!!'), /Wrong password|damaged/);
    assert.throws(() => backup.open(Buffer.from('hello world, not a backup at all, really not one'), 'x'), /not a vsa-idle backup/);
    assert.throws(() => backup.seal([{ path: 'vsa/tokens.json', data: Buffer.from('{}') }], 'short'), /at least/);
    assert.throws(() => backup.seal([], 'long enough password'), /nothing to back up/);
});

test('backup: names that could leave the target folders are refused', () => {
    for (const bad of ['../etc/passwd', 'vsa/../x', '/etc/passwd', 'vsa/other.json', 'vsa/tokens.json/x', 'r4r-app/index.js', 'r4r-config/../../x', 'r4r-config//x', 'r4r-config/a\\b', 'other/x', 'vsa']) {
        assert.strictEqual(backup.safePath(bad), false, bad);
        assert.throws(() => backup.seal([{ path: bad, data: Buffer.from('x') }], 'long enough password'));
    }
    assert.strictEqual(backup.safePath('r4r-config/panel/paused.json'), true);
});

test('restore: plans, keeps old files as .before-restore, writes private files', () => {
    const source = makeDirs();
    const file = backup.seal(backup.collect(source).map((f) => ({ path: f.path, data: fs.readFileSync(f.abs) })), 'long enough password');
    const opened = backup.open(file, 'long enough password');

    const target = makeDirs();
    fs.writeFileSync(path.join(target.vsa, 'tokens.json'), '{"a":"OLD"}');
    fs.rmSync(path.join(target.r4rConfig, 'panel'), { recursive: true });
    const planned = backup.plan(opened.files, target);
    assert.strictEqual(planned.find((p) => p.path === 'vsa/tokens.json').exists, true);
    assert.strictEqual(planned.find((p) => p.path === 'r4r-config/panel/paused.json').exists, false);
    assert.strictEqual(fs.readFileSync(path.join(target.vsa, 'tokens.json'), 'utf8'), '{"a":"OLD"}', 'planning changes nothing');

    assert.strictEqual(backup.apply(opened.files, planned), 5);
    // the backup holds plain text; the restored file is sealed with this machine's key
    assert.ok(!fs.readFileSync(path.join(target.vsa, 'tokens.json'), 'utf8').includes('tok'));
    assert.deepStrictEqual(require('../src/vault').getVault().readJsonFile(path.join(target.vsa, 'tokens.json'), 'sessions', 'sessions|vsa/tokens.json', null), { a: 'tok' });
    assert.strictEqual(fs.readFileSync(path.join(target.vsa, 'tokens.json.before-restore'), 'utf8'), '{"a":"OLD"}');
    assert.ok(fs.existsSync(path.join(target.r4rConfig, 'panel', 'paused.json')));
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(path.join(target.vsa, 'tokens.json')).mode & 0o777, 0o600);
});

// ---------- Telegram: token expiry, goals, service failure ----------

function notifierWith(expiries, extra = {}) {
    const sent = [];
    const dir = tmpdir();
    const stateFile = path.join(dir, 'notify-state.json');
    const holder = { expiries };
    const make = () => createNotifier({
        settings: Object.assign({}, SETTINGS, extra), send: async (t) => { sent.push(t); return { ok: true }; },
        getAccounts: () => [], getExpiries: () => holder.expiries, timeZone: () => 'UTC', language: () => 'en', stateFile, log: { info() {}, warn() {} }
    });
    return { sent, holder, make, stateFile };
}

test('token expiry: one grouped message per new threshold, not repeated, renewed tokens forgotten', async () => {
    const h = notifierWith([{ account: 'ab***d', name: 'Alpha', daysLeft: 20 }, { account: 'cd***e', name: 'Beta', daysLeft: 13.2 }]);
    const n = h.make();
    await n.tick();
    assert.strictEqual(h.sent.length, 1);
    assert.ok(h.sent[0].includes('Beta') && h.sent[0].includes('in 14 days') && !h.sent[0].includes('Alpha'));

    await n.tick();
    assert.strictEqual(h.sent.length, 1, 'same threshold: no repeat');

    h.holder.expiries = [{ account: 'ab***d', name: 'Alpha', daysLeft: 6.5 }, { account: 'cd***e', name: 'Beta', daysLeft: 6.5 }];
    await n.tick();
    assert.strictEqual(h.sent.length, 2, 'both crossed 7 days');
    assert.ok(h.sent[1].includes('Alpha') && h.sent[1].includes('Beta'));

    // survives a restart
    const again = h.make();
    await again.tick();
    assert.strictEqual(h.sent.length, 2);

    // renewed: forgotten, so the next expiry warns again
    h.holder.expiries = [{ account: 'ab***d', name: 'Alpha', daysLeft: 190 }];
    await again.tick();
    h.holder.expiries = [{ account: 'ab***d', name: 'Alpha', daysLeft: 0.5 }];
    await again.tick();
    assert.strictEqual(h.sent.length, 3);
    assert.ok(h.sent[2].includes('tomorrow or sooner'));
});

test('token expiry: switched off, expired tokens and unreadable data send nothing', async () => {
    const off = notifierWith([{ account: 'a', name: 'A', daysLeft: 2 }], { tokenExpiry: false });
    await off.make().tick();
    assert.strictEqual(off.sent.length, 0);

    const odd = notifierWith([{ account: 'a', name: 'A', daysLeft: -3 }, { account: 'b', name: 'B', daysLeft: NaN }, null]);
    await odd.make().tick();
    assert.strictEqual(odd.sent.length, 0);
});

test('goal reached message names the account, the game and the hours; off when "goals" is off', async () => {
    const h = notifierWith([]);
    await h.make().sendGoalReached({ account: 'ab***d', name: 'Alpha <b>' }, 'Counter-Strike 2', 500);
    assert.strictEqual(h.sent.length, 1);
    assert.ok(h.sent[0].includes('Alpha &lt;b&gt;') && h.sent[0].includes('Counter-Strike 2') && h.sent[0].includes('500 h'));

    const off = notifierWith([], { goals: false });
    await off.make().sendGoalReached({ account: 'a', name: 'A' }, 'G', 5);
    assert.strictEqual(off.sent.length, 0);
});

test('service failure message: sent only when Telegram and "problems" are on, token never in the error', async () => {
    const calls = [];
    const fetchFn = async (url, opts) => { calls.push({ url, body: JSON.parse(opts.body) }); return { status: 200 }; };
    assert.strictEqual(await sendServiceFailed({ settings: Object.assign({}, SETTINGS, { enabled: false }), fetchFn }), null);
    assert.strictEqual(await sendServiceFailed({ settings: Object.assign({}, SETTINGS, { problems: false }), fetchFn }), null);
    assert.strictEqual(calls.length, 0);

    const result = await sendServiceFailed({ settings: Object.assign({}, SETTINGS, { panelUrl: 'https://panel.invalid/' }), language: 'pl', fetchFn });
    assert.deepStrictEqual(result, { ok: true });
    assert.ok(calls[0].body.text.includes('przestał działać') && calls[0].body.text.includes('https://panel.invalid/'));

    const failed = await sendServiceFailed({ settings: SETTINGS, fetchFn: async () => { throw new Error('boom ' + TOKEN); } });
    assert.strictEqual(failed.ok, false);
    assert.ok(!failed.error.includes(TOKEN));
});

// ---------- hour limit for a whole account ----------

test('config: stopAfterHours must be a number from 0.5 to 100000', () => {
    assert.strictEqual(validate({ accountSettings: { a: { stopAfterHours: 100 } } }).accountSettings.a.stopAfterHours, 100);
    for (const bad of [0, 0.1, -5, 'x', 100001, null, NaN]) assert.throws(() => validate({ accountSettings: { a: { stopAfterHours: bad } } }), /stopAfterHours/);
});

test('account hour limit: counted under "*", reported once, survives a restart, raising it re-opens it', () => {
    const file = path.join(tmpdir(), 'goals.json');
    let goals = createGoals({ file });
    const whole = { '*': 1 };
    for (let i = 0; i < 60; i++) goals.add('ab***d', whole, ['*'], 1);
    assert.ok(goals.played('ab***d', '*') >= 60);
    assert.strictEqual(goals.takeNewlyCompleted('ab***d', whole).length, 1);
    assert.strictEqual(goals.takeNewlyCompleted('ab***d', whole).length, 0);
    goals.save();
    goals = createGoals({ file });
    assert.strictEqual(goals.played('ab***d', '*'), 60);
    assert.strictEqual(goals.takeNewlyCompleted('ab***d', whole).length, 0);
    assert.strictEqual(goals.takeNewlyCompleted('ab***d', { '*': 2 }).length, 0, 'raised: open again');
    goals.reset('ab***d', '*');
    assert.strictEqual(goals.played('ab***d', '*'), 0);
});

test('account hour limit: the Telegram message names the account and the hours, and follows the "goals" switch', async () => {
    const h = notifierWith([]);
    await h.make().sendAccountLimit({ account: 'ab***d', name: 'Alpha' }, 100);
    assert.ok(h.sent[0].includes('Alpha') && h.sent[0].includes('100 h'));
    const off = notifierWith([], { goals: false });
    await off.make().sendAccountLimit({ account: 'a', name: 'A' }, 5);
    assert.strictEqual(off.sent.length, 0);
});

test('idler: a limit pause outranks a schedule pause and a user pause, and resume says so', () => {
    const { Idler } = require('../src/idler');
    const logs = [];
    const idler = new Idler({
        account: 'acc', client: { on() {}, logOn() {}, gamesPlayed() {}, logOff() {}, setPersona() {} }, enums: { EPersonaState: {}, EResult: {} },
        config: validate({}), store: {}, log: { info: (m) => logs.push(m), warn() {}, error() {} }, getToken: () => null, dryRun: true
    });
    assert.strictEqual(idler.pause('schedule'), true);
    assert.strictEqual(idler.pausedBy, 'schedule');
    assert.strictEqual(idler.pause('limit'), false);
    assert.strictEqual(idler.pausedBy, 'limit');
    assert.strictEqual(idler.snapshot().pausedBy, 'limit');
    assert.strictEqual(idler.resume(), true);
    assert.strictEqual(idler.paused, false);
    assert.ok(logs.some((m) => /limit removed or raised/.test(m)));
});
