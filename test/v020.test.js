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
const backup = require('../src/backup');
const { createAutoBackup, dayFolderName } = require('../src/autobackup');
const { readSystem, diskIsLow } = require('../src/sysmon');
const { parseSpecials, fetchSpecials, createFreeGames } = require('../src/freegames');
const { createNotifier, createR4rReporter } = require('../src/notify');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-v020-'));
const silent = { info() {}, warn() {} };

// ---------- config ----------

test('config: new defaults, notes and groups, backup and free-games checks', () => {
    const c = validate({});
    assert.deepStrictEqual(c.backup, { auto: false, password: '', everyDays: 1, keepDays: 7, keep: null, dir: null });
    assert.deepStrictEqual(c.freeGames, { enabled: false, country: 'us' });
    assert.strictEqual(c.notify.telegram.system, true);
    assert.strictEqual(c.notify.telegram.freeGames, true);
    assert.strictEqual(c.notify.telegram.rep4repStaleHours, 48);

    const ok = validate({ accountSettings: { alpha: { group: ' farm ', note: ' main account ' } } });
    assert.deepStrictEqual(ok.accountSettings.alpha, { group: 'farm', note: 'main account' });
    assert.throws(() => validate({ accountSettings: { a: { group: 'x'.repeat(25) } } }), /group/);
    assert.throws(() => validate({ accountSettings: { a: { note: 'x'.repeat(201) } } }), /note/);
    assert.throws(() => validate({ accountSettings: { a: { note: '' } } }), /note/);

    assert.throws(() => validate({ backup: { auto: true, password: 'short' } }), /shorter than 8/);
    assert.strictEqual(validate({ backup: { auto: true, password: 'long-enough-pw', everyDays: 1, keepDays: 7, keep: 4 } }).backup.auto, true);
    assert.throws(() => validate({ backup: { everyDays: 0 } }), /everyDays/);
    assert.throws(() => validate({ backup: { keepDays: 0 } }), /keepDays/);
    assert.throws(() => validate({ backup: { keep: 0 } }), /keep/);
    assert.throws(() => validate({ backup: { extra: 1 } }), /unknown/);
    assert.throws(() => validate({ freeGames: { country: 'PL' } }), /country/);
    assert.strictEqual(validate({ freeGames: { enabled: true, country: 'pl' } }).freeGames.enabled, true);
    assert.throws(() => validate({ notify: { telegram: { rep4repStaleHours: 3 } } }), /rep4repStaleHours/);
    assert.strictEqual(validate({ notify: { telegram: { rep4repStaleHours: 0 } } }).notify.telegram.rep4repStaleHours, 0);
});

// ---------- automatic backup ----------

function backupFixture(settings = {}) {
    const root = tmp();
    const vsa = path.join(root, 'data');
    fs.mkdirSync(vsa);
    fs.writeFileSync(path.join(vsa, 'tokens.json'), '{"a":"secret-token"}');
    fs.writeFileSync(path.join(vsa, 'config.json'), '{}');
    const clock = { t: Date.UTC(2026, 10, 28, 12, 0) };
    const folder = path.join(root, 'backups');
    const make = () => createAutoBackup({
        settings: Object.assign({ auto: true, password: 'correct horse battery staple', everyDays: 1, keepDays: 7, keep: null, dir: folder }, settings),
        dirs: () => ({ vsa }), defaultDir: folder, now: () => clock.t, timeZone: () => 'Europe/Warsaw', log: silent
    });
    return { root, vsa, clock, folder, make };
}


test('auto backup: each backup in a "VSA Core - dd.mm.yyyy" folder, encrypted, once a day, older than 7 days deleted, the newest never, other files untouched', () => {
    assert.strictEqual(dayFolderName(Date.UTC(2026, 10, 28, 23, 30), 'Europe/Warsaw'), 'VSA Core - 29.11.2026', 'the date is the one in the chosen time zone');
    assert.strictEqual(dayFolderName(Date.UTC(2026, 0, 5, 12, 0), null), 'VSA Core - 05.01.2026');

    const f = backupFixture();
    const auto = f.make();
    assert.strictEqual(auto.status().lastAt, null);

    const first = auto.tick();
    assert.strictEqual(first.ok, true);
    assert.strictEqual(first.name, 'VSA Core - 28.11.2026/vsa-backup-20261128-1200.vsabak');
    const file = path.join(f.folder, first.name);
    const raw = fs.readFileSync(file);
    assert.ok(!raw.includes('secret-token'), 'the file is encrypted');
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);
    const opened = backup.open(raw, 'correct horse battery staple');
    assert.ok(opened.files.some((x) => x.path === 'vsa/tokens.json' && x.data.toString() === '{"a":"secret-token"}'));
    assert.throws(() => backup.open(raw, 'wrong password'));

    f.clock.t += 12 * 3600000;
    assert.strictEqual(auto.tick(), null, 'not due yet (every day)');
    fs.writeFileSync(path.join(f.folder, 'notes.txt'), 'mine');
    fs.mkdirSync(path.join(f.folder, 'my folder'));

    // one backup per day for 9 days: only the last 7 days stay
    for (let day = 1; day <= 9; day++) {
        f.clock.t = Date.UTC(2026, 10, 28, 12, 0) + day * 86400000;
        const made = auto.tick();
        assert.strictEqual(made.ok, true, 'day ' + day);
    }
    const names = auto.list().map((x) => x.name);
    assert.ok(names.length <= 8 && names.length >= 7, 'about 7 days of backups: ' + names.length);
    assert.ok(!names.includes('vsa-backup-20261128-1200.vsabak'), 'the first one is gone');
    assert.ok(!fs.existsSync(path.join(f.folder, 'VSA Core - 28.11.2026')), 'its empty day folder is gone');
    assert.ok(fs.existsSync(path.join(f.folder, 'VSA Core - 07.12.2026')));
    assert.strictEqual(fs.readFileSync(path.join(f.folder, 'notes.txt'), 'utf8'), 'mine');
    assert.ok(fs.existsSync(path.join(f.folder, 'my folder')), 'foreign folders are left alone');

    // a long stop: everything is older than 7 days, the newest backup is still kept
    f.clock.t += 60 * 86400000;
    auto.prune();
    assert.strictEqual(auto.list().length, 1);
    fs.rmSync(f.root, { recursive: true, force: true });
});

test('auto backup: "keep" caps the count, old loose files from 0.20.0 are still handled', () => {
    const f = backupFixture({ keep: 2 });
    fs.mkdirSync(f.folder);
    const loose = path.join(f.folder, 'vsa-backup-20260101-0000.vsabak');
    fs.writeFileSync(loose, 'x'); // the name says 1 Jan 2026: far older than 7 days
    const auto = f.make();
    assert.strictEqual(auto.list().length, 1);
    for (let i = 0; i < 4; i++) {
        f.clock.t += 86400000;
        const made = auto.tick();
        assert.strictEqual(made.ok, true);
    }
    assert.strictEqual(auto.list().length, 2);
    assert.ok(!fs.existsSync(loose), 'the old loose file was deleted by age');
    fs.rmSync(f.root, { recursive: true, force: true });
});

test('auto backup: off does nothing, a failure is reported once, not every minute', () => {
    const off = backupFixture({ auto: false });
    assert.strictEqual(off.make().tick(), null);
    assert.strictEqual(fs.existsSync(off.folder), false);

    const bad = backupFixture({ password: 'short' });
    const auto = bad.make();
    const a = auto.tick();
    assert.strictEqual(a.ok, false);
    assert.match(a.error, /16 characters/);
    assert.strictEqual(auto.tick(), null, 'the same failure is not announced again');
    assert.match(auto.status().error, /16 characters/);

    const empty = backupFixture();
    fs.rmSync(path.join(empty.vsa, 'tokens.json'));
    fs.rmSync(path.join(empty.vsa, 'config.json'));
    assert.match(empty.make().tick().error, /nothing to back up/);
    for (const x of [off, bad, empty]) fs.rmSync(x.root, { recursive: true, force: true });
});

// ---------- system ----------

test('system: numbers from fake sources, low disk detection, no disk numbers when unreadable', () => {
    const fakeOs = { totalmem: () => 8e9, freemem: () => 2e9, uptime: () => 90061.4, loadavg: () => [0.5, 0.25, 0.125], cpus: () => [1, 2] };
    const gb = 1073741824;
    const sys = readSystem('/x', { os: fakeOs, fs: { statfsSync: () => ({ blocks: 100, bsize: 100 * gb / 100, bavail: 5 }) } });
    assert.strictEqual(sys.disk.freePercent, 5);
    assert.strictEqual(sys.memory.usedPercent, 75);
    assert.strictEqual(sys.uptimeSeconds, 90061);
    assert.deepStrictEqual(sys.load, [0.5, 0.25, 0.13]);
    assert.strictEqual(sys.cpus, 2);
    assert.strictEqual(diskIsLow(sys), true);

    const roomy = readSystem('/x', { os: fakeOs, fs: { statfsSync: () => ({ blocks: 1000, bsize: gb, bavail: 600 }) } });
    assert.strictEqual(diskIsLow(roomy), false);
    const tiny = readSystem('/x', { os: fakeOs, fs: { statfsSync: () => ({ blocks: 4, bsize: gb, bavail: 0.5 }) } });
    assert.strictEqual(diskIsLow(tiny), true, 'under 1 GB is low even at 12%');

    const broken = readSystem('/x', { os: fakeOs, fs: { statfsSync: () => { throw new Error('no'); } } });
    assert.strictEqual(broken.disk, null);
    assert.strictEqual(diskIsLow(broken), false);
});

// ---------- free games ----------

const SPECIALS = { specials: { items: [
    { id: 11, name: 'Free One', discount_percent: 100, discount_expiration: 1796000000 },
    { id: 12, name: 'Half', discount_percent: 50 },
    { id: 13, name: 'Free <b>Two</b>', discount_percent: 100 },
    { id: 11, name: 'Free One again', discount_percent: 100 },
    { id: 'x', name: 'Bad id', discount_percent: 100 },
    null
] } };

test('free games: only 100% off, no duplicates, names cleaned, links built from the app ID, odd answers explained', () => {
    const r = parseSpecials(SPECIALS);
    assert.strictEqual(r.ok, true);
    assert.deepStrictEqual(r.games.map((g) => [g.appid, g.name]), [[11, 'Free One'], [13, 'Free bTwo/b']]);
    assert.strictEqual(r.games[0].url, 'https://store.steampowered.com/app/11/');
    assert.match(r.games[0].expires, /^2026-11-\d\d \d\d:\d\d UTC$/);
    assert.strictEqual(r.games[1].expiresAt, null);
    assert.strictEqual(parseSpecials({}).ok, false);
    assert.strictEqual(parseSpecials(null).ok, false);
});

test('free games: one anonymous GET, errors become messages', async () => {
    const calls = [];
    const ok = await fetchSpecials({ country: 'pl', fetchFn: async (url, opts) => { calls.push([url, opts]); return { status: 200, text: async () => JSON.stringify(SPECIALS) }; } });
    assert.strictEqual(ok.ok, true);
    assert.strictEqual(calls.length, 1);
    assert.match(calls[0][0], /^https:\/\/store\.steampowered\.com\/api\/featuredcategories\?cc=pl&l=english$/);
    assert.deepStrictEqual(Object.keys(calls[0][1].headers), ['Accept'], 'no cookies, no tokens');
    assert.strictEqual(calls[0][1].redirect, 'error');

    assert.match((await fetchSpecials({ fetchFn: async () => ({ status: 429 }) })).error, /429/);
    assert.match((await fetchSpecials({ fetchFn: async () => ({ status: 500 }) })).error, /500/);
    assert.match((await fetchSpecials({ fetchFn: async () => ({ status: 200, text: async () => 'nope' }) })).error, /not JSON/);
    assert.match((await fetchSpecials({ fetchFn: async () => { throw new Error('offline'); } })).error, /offline/);
});

test('free games: off does nothing, each game is announced once, at most 5 per check, checks are 6 hours apart', async () => {
    const dir = tmp();
    const file = path.join(dir, 'freegames.json');
    const clock = { t: 1e12 };
    let fetches = 0;
    const many = { specials: { items: Array.from({ length: 8 }, (_, i) => ({ id: 100 + i, name: 'G' + i, discount_percent: 100 })) } };
    const fetchFn = async () => { fetches++; return { status: 200, text: async () => JSON.stringify(many) }; };
    const told = [];

    const off = createFreeGames({ settings: { enabled: false, country: 'us' }, file, fetchFn, now: () => clock.t, log: silent });
    assert.strictEqual((await off.check()).enabled, false);
    assert.strictEqual(fetches, 0);

    const fg = createFreeGames({ settings: { enabled: true, country: 'us' }, file, fetchFn, now: () => clock.t, onNew: (g) => told.push(g.appid), log: silent });
    const view = await fg.check();
    assert.strictEqual(view.games.length, 8);
    assert.strictEqual(told.length, 5);
    await fg.check();
    assert.strictEqual(fetches, 1, 'not again within 6 hours');
    clock.t += 7 * 3600000;
    await fg.check();
    assert.strictEqual(fetches, 2);
    assert.strictEqual(told.length, 8, 'the 3 left over are announced next time, never the same one twice');

    // a restart keeps what was already announced
    const again = createFreeGames({ settings: { enabled: true, country: 'us' }, file, fetchFn, now: () => clock.t + 7 * 3600000, onNew: (g) => told.push(g.appid), log: silent });
    await again.check();
    assert.strictEqual(told.length, 8);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('free games: a failed check is shown and not repeated every minute', async () => {
    const dir = tmp();
    const clock = { t: 1e12 };
    let fetches = 0;
    const fg = createFreeGames({ settings: { enabled: true, country: 'us' }, file: path.join(dir, 'f.json'), fetchFn: async () => { fetches++; return { status: 500 }; }, now: () => clock.t, log: silent });
    const v = await fg.check();
    assert.match(v.error, /500/);
    clock.t += 60000;
    await fg.check();
    assert.strictEqual(fetches, 1);
    fs.rmSync(dir, { recursive: true, force: true });
});

// ---------- Telegram: backup failure, disk, free game, Rep4Rep silence ----------

function notifier(extra = {}, language = 'en') {
    const sent = [];
    const clock = { t: 1e12 };
    const n = createNotifier({
        settings: Object.assign({ enabled: true, botToken: '123456:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', chatId: '1', problems: true, startup: true, farmDone: true, rep4rep: true, profileNames: true, panelUrl: null, dailySummary: null, offlineMinutes: 30, tokenExpiry: true, goals: true, system: true, freeGames: true }, extra),
        send: async (text) => { sent.push(text); return { ok: true }; },
        getAccounts: () => [], now: () => clock.t, language: () => language, log: silent
    });
    return { n, sent, clock };
}

test('Telegram: backup failure, almost full disk (once a day) and one message per free game', async () => {
    const h = notifier();
    await h.n.sendBackupFailed('disk full 123456:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
    assert.strictEqual(h.sent.length, 1);
    assert.ok(h.sent[0].includes('Automatic backup failed') && !h.sent[0].includes('AAAAAAAA'));

    const sys = { disk: { freePercent: 4.2, freeBytes: 3 * 1073741824 } };
    await h.n.sendDiskLow(sys);
    await h.n.sendDiskLow(sys);
    assert.strictEqual(h.sent.length, 2);
    assert.ok(h.sent[1].includes('Disk almost full') && h.sent[1].includes('4.2%') && h.sent[1].includes('3 GB'));
    h.clock.t += 25 * 3600000;
    await h.n.sendDiskLow(sys);
    assert.strictEqual(h.sent.length, 3);

    await h.n.sendFreeGame({ name: 'Cool <Game>', url: 'https://store.steampowered.com/app/5/', expires: '2026-12-01 18:00 UTC' });
    await h.n.sendFreeGame({ name: 'Other', url: 'https://store.steampowered.com/app/6/', expires: null });
    assert.strictEqual(h.sent.length, 5, 'one message per game');
    assert.ok(h.sent[3].includes('Cool &lt;Game&gt;') && h.sent[3].includes('/app/5/') && h.sent[3].includes('until 2026-12-01 18:00 UTC'));
    assert.ok(!h.sent[4].includes('until'));

    const polish = notifier({}, 'pl');
    await polish.n.sendFreeGame({ name: 'X', url: 'https://store.steampowered.com/app/7/', expires: null });
    assert.ok(polish.sent[0].includes('Za darmo na Steamie'));
});

test('Telegram: system and free-game messages obey their switches', async () => {
    const h = notifier({ system: false, freeGames: false });
    await h.n.sendBackupFailed('x');
    await h.n.sendDiskLow({ disk: { freePercent: 1, freeBytes: 1 } });
    await h.n.sendFreeGame({ name: 'X', url: 'https://store.steampowered.com/app/1/', expires: null });
    assert.strictEqual(h.sent.length, 0);
});

test('Rep4Rep silence: the first run starts the clock, one message after the limit, once a day, reset by a posted comment', async () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ ui: { language: 'en' }, notify: { telegram: { enabled: true, botToken: '123456:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', chatId: '42', rep4repStaleHours: 48 } } }));
    const sent = [];
    const clock = { t: 1e12 };
    const report = createR4rReporter({ dir, fetchFn: async (url, opts) => { sent.push(JSON.parse(opts.body).text); return { status: 200 }; }, now: () => clock.t });
    const quiet = { error: null, accounts: [{ label: 'a***b', name: null, posted: 0, submitted: 0, refused: 0, failed: 0, skipped: [], sessionLost: false, tasksError: null, limitReached: false, registered: false }] };
    const posting = { error: null, accounts: [Object.assign({}, quiet.accounts[0], { posted: 1 })] };

    await report(quiet);
    assert.strictEqual(sent.length, 0, 'first run only starts the clock');
    clock.t += 47 * 3600000;
    await report(quiet);
    assert.strictEqual(sent.length, 0);
    clock.t += 2 * 3600000;
    await report(quiet);
    assert.strictEqual(sent.length, 1);
    assert.ok(sent[0].includes('no comments') || sent[0].includes('No comments') || sent[0].includes('Rep4Rep: no comments'));
    assert.ok(sent[0].includes('49 h'));
    clock.t += 3600000;
    await report(quiet);
    assert.strictEqual(sent.length, 1, 'not again within a day');
    clock.t += 24 * 3600000;
    await report(quiet);
    assert.strictEqual(sent.length, 2);

    await report(posting); // a comment: the posting report itself, and the clock starts again
    const afterPosting = sent.length;
    clock.t += 40 * 3600000;
    await report(quiet);
    assert.strictEqual(sent.length, afterPosting);

    // an aborted run neither counts as silence nor breaks anything
    clock.t += 100 * 3600000;
    await report({ error: 'Rep4Rep is down', accounts: [] });
    assert.ok(sent[sent.length - 1].includes('Rep4Rep is down'));
    fs.rmSync(dir, { recursive: true, force: true });
});

test('Rep4Rep silence: off with rep4repStaleHours 0', async () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ notify: { telegram: { enabled: true, botToken: '123456:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', chatId: '42', rep4repStaleHours: 0 } } }));
    const sent = [];
    const clock = { t: 1e12 };
    const report = createR4rReporter({ dir, fetchFn: async (u, o) => { sent.push(o.body); return { status: 200 }; }, now: () => clock.t });
    const quiet = { error: null, accounts: [] };
    await report(quiet);
    clock.t += 500 * 3600000;
    await report(quiet);
    assert.strictEqual(sent.length, 0);
    fs.rmSync(dir, { recursive: true, force: true });
});

// ---------- panel route ----------

test('panel: /api/system needs a sign-in, answers GET only and passes the controller data through', async () => {
    const http = require('node:http');
    const { createWebServer } = require('../src/web/server');
    const TOKEN = 'b'.repeat(64);
    const data = { system: { cpus: 2 }, backup: { enabled: false }, freeGames: null };
    const panel = createWebServer({ controller: { snapshot: () => ({ version: '1', startedAt: 1, accounts: [] }), logs: () => [], system: () => data }, token: TOKEN, host: '127.0.0.1', port: 0, log: { warn() {} } });
    const addr = await panel.listen();
    const call = (opts, body) => new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port: addr.port, method: opts.method || 'GET', path: opts.path, headers: Object.assign({ Host: '127.0.0.1:' + addr.port }, opts.headers) }, (res) => {
            let text = '';
            res.on('data', (d) => { text += d; });
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
        });
        req.on('error', reject);
        if (body) req.write(body);
        req.end();
    });
    try {
        assert.strictEqual((await call({ path: '/api/system' })).status, 401);
        const login = await call({ method: 'POST', path: '/api/login', headers: { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:' + addr.port } }, JSON.stringify({ token: TOKEN }));
        assert.strictEqual(login.status, 200);
        const cookie = String(login.headers['set-cookie'][0]).split(';')[0];
        const ok = await call({ path: '/api/system', headers: { Cookie: cookie } });
        assert.strictEqual(ok.status, 200);
        assert.deepStrictEqual(JSON.parse(ok.text), data);
        assert.strictEqual((await call({ method: 'POST', path: '/api/system', headers: { Cookie: cookie } })).status, 405);
    } finally { await panel.close(); }
});

test('auto backup: the file is read back and opened right after it is written, and the result says so (feeds backup.verification.completed)', () => {
    const f = backupFixture();
    const made = f.make().tick();
    assert.strictEqual(made.ok, true);
    assert.strictEqual(made.verified, true);
});
