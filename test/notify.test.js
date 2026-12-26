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
const { createTelegram, createNotifier, createR4rReporter, formatR4rReport, scrub, clockMinutes, localParts } = require('../src/notify');
const { validate } = require('../src/config');

const TOKEN = '123456789:' + 'A'.repeat(35);
const SETTINGS = { enabled: true, botToken: TOKEN, chatId: '42', problems: true, startup: true, farmDone: true, rep4rep: true, profileNames: true, panelUrl: null, dailySummary: '20:00', offlineMinutes: 30 };
const URL_PANEL = 'https://panel.invalid/';

function harness({ settings = {}, snapshots = [], failures = 0, stats = null, start = Date.UTC(2026, 10, 28, 12, 0), stateFile = null } = {}) {
    const clock = { t: start };
    const sent = [];
    let toFail = failures;
    const h = {
        clock, sent, snapshots,
        send: async (text) => {
            if (toFail > 0) { toFail--; return { ok: false, error: 'Telegram answered HTTP 502' }; }
            sent.push(text);
            return { ok: true };
        }
    };
    h.notifier = createNotifier({
        settings: Object.assign({}, SETTINGS, settings), send: h.send, getAccounts: () => h.snapshots, getStats: () => stats,
        now: () => clock.t, timeZone: () => 'Europe/Warsaw', language: () => 'en', stateFile, log: { info() {}, warn() {} }, version: '9.9.9'
    });
    return h;
}

const snap = (account, status, extra = {}) => Object.assign({ account, status, dropsLeft: null }, extra);

test('createTelegram posts JSON to the bot API and reports success', async () => {
    const calls = [];
    const fetchFn = async (url, opts) => { calls.push({ url, opts }); return { status: 200 }; };
    const result = await createTelegram({ botToken: TOKEN, chatId: 42, fetchFn }).send('hello');
    assert.deepStrictEqual(result, { ok: true });
    assert.strictEqual(calls[0].url, 'https://api.telegram.org/bot' + TOKEN + '/sendMessage');
    assert.strictEqual(calls[0].opts.method, 'POST');
    assert.strictEqual(calls[0].opts.redirect, 'manual');
    assert.deepStrictEqual(JSON.parse(calls[0].opts.body), { chat_id: '42', text: 'hello', parse_mode: 'HTML', disable_web_page_preview: true });
});

test('a failed send returns an error without the bot token, for HTTP errors and network errors', async () => {
    const http = await createTelegram({ botToken: TOKEN, chatId: 1, fetchFn: async () => ({ status: 401, json: async () => ({ description: 'Unauthorized ' + TOKEN }) }) }).send('x');
    assert.strictEqual(http.ok, false);
    assert.ok(http.error.includes('401') && !http.error.includes(TOKEN));

    const net = await createTelegram({ botToken: TOKEN, chatId: 1, fetchFn: async () => { throw new Error('getaddrinfo ENOTFOUND for /bot' + TOKEN + '/sendMessage'); } }).send('x');
    assert.strictEqual(net.ok, false);
    assert.ok(!net.error.includes(TOKEN));
    assert.ok(!scrub('see bot' + TOKEN, '').includes(TOKEN));
});

test('time helpers: clock text and the local day and minutes in a time zone', () => {
    assert.strictEqual(clockMinutes('20:00'), 1200);
    assert.strictEqual(clockMinutes('24:00'), null);
    assert.strictEqual(clockMinutes(null), null);
    const parts = localParts(Date.UTC(2026, 10, 28, 22, 30), 'Europe/Warsaw'); // UTC+1 in November
    assert.deepStrictEqual(parts, { day: '2026-11-28', minutes: 23 * 60 + 30 });
    assert.strictEqual(localParts(Date.UTC(2026, 10, 28, 23, 30), 'Europe/Warsaw').day, '2026-11-29');
});

test('a signed-out account is reported once, and again after it was signed in and out again', async () => {
    const h = harness({ snapshots: [snap('ab***d', 'online'), snap('de***r', 'needs-login')], settings: { dailySummary: null } });
    await h.notifier.tick();
    await h.notifier.tick();
    assert.strictEqual(h.sent.length, 1);
    assert.ok(h.sent[0].includes('de***r') && h.sent[0].includes('is signed out'));
    h.snapshots[1] = snap('de***r', 'online');
    await h.notifier.tick();
    h.snapshots[1] = snap('de***r', 'needs-login');
    await h.notifier.tick();
    assert.strictEqual(h.sent.length, 2);
});

test('an account that stays disconnected is reported after the set time, and its recovery too, each once', async () => {
    const h = harness({ snapshots: [snap('ab***d', 'reconnecting')], settings: { dailySummary: null } });
    await h.notifier.tick();
    h.clock.t += 29 * 60000;
    await h.notifier.tick();
    assert.strictEqual(h.sent.length, 0);
    h.clock.t += 2 * 60000;
    await h.notifier.tick();
    await h.notifier.tick();
    assert.strictEqual(h.sent.length, 1);
    assert.ok(h.sent[0].includes('ab***d') && h.sent[0].includes('31 min'));
    h.snapshots[0] = snap('ab***d', 'online');
    await h.notifier.tick();
    await h.notifier.tick();
    assert.strictEqual(h.sent.length, 2);
    assert.ok(h.sent[1].includes('online again'));
});

test('a short outage and accounts that wait for another session are not problems', async () => {
    const h = harness({ snapshots: [snap('ab***d', 'connecting'), snap('cd***e', 'blocked'), snap('ef***f', 'paused')], settings: { dailySummary: null } });
    await h.notifier.tick();
    h.clock.t += 10 * 60000;
    h.snapshots[0] = snap('ab***d', 'online');
    await h.notifier.tick();
    assert.strictEqual(h.sent.length, 0);
});

test('with "problems" off no alert is sent, but the summary still is', async () => {
    const h = harness({ snapshots: [snap('de***r', 'needs-login')], settings: { problems: false }, start: Date.UTC(2026, 10, 28, 19, 30) });
    await h.notifier.tick();
    assert.strictEqual(h.sent.length, 1);
    assert.ok(h.sent[0].includes('Daily summary'));
});

test('the daily summary goes out once per day at or after the set time and lists only masked names, counts and hours', async () => {
    const stats = { summary: () => ({ days: [{ day: '2026-11-27', gameMinutes: 600 }, { day: '2026-11-28', gameMinutes: 11502 }] }) };
    const h = harness({ snapshots: [snap('ab***d', 'online', { dropsLeft: 4 }), snap('cd***e', 'blocked', { dropsLeft: 5 }), snap('de***r', 'needs-login')], stats, start: Date.UTC(2026, 10, 28, 18, 0) });
    await h.notifier.tick(); // 19:00 in Warsaw: not yet
    assert.strictEqual(h.sent.filter((t) => t.includes('Daily summary')).length, 0);
    h.clock.t = Date.UTC(2026, 10, 28, 19, 5); // 20:05 in Warsaw
    await h.notifier.tick();
    await h.notifier.tick();
    const summaries = h.sent.filter((t) => t.includes('Daily summary'));
    assert.strictEqual(summaries.length, 1);
    const text = summaries[0];
    assert.ok(text.includes('2026-11-28'));
    assert.ok(text.includes('Connected: <b>2 of 3</b>'));
    assert.ok(text.includes('de***r (signed out)'));
    assert.ok(text.includes('<b>191.7 h</b>') && text.includes('yesterday: 10 h'));
    assert.ok(text.includes('Card drops left: <b>9</b>'));
    h.clock.t += 86400000; // next day, same time
    await h.notifier.tick();
    assert.strictEqual(h.sent.filter((t) => t.includes('Daily summary')).length, 2);
});

test('the summary day is remembered across restarts, and a failed send is retried', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-notify-'));
    const stateFile = path.join(dir, 'notify-state.json');
    const late = Date.UTC(2026, 10, 28, 19, 30);
    const a = harness({ snapshots: [snap('ab***d', 'online')], stateFile, start: late, failures: 1 });
    await a.notifier.tick();
    assert.strictEqual(a.sent.length, 0);   // failed: not marked as sent
    await a.notifier.tick();
    assert.strictEqual(a.sent.length, 1);   // retried
    const b = harness({ snapshots: [snap('ab***d', 'online')], stateFile, start: late + 3600000 });
    await b.notifier.tick();
    assert.strictEqual(b.sent.length, 0);   // a new process knows it was sent today
    fs.rmSync(dir, { recursive: true, force: true });
});

test('at most 20 messages per hour leave the program', async () => {
    const h = harness({ snapshots: [], settings: { dailySummary: null, freeGames: true } });
    for (let i = 0; i < 30; i += 1) await h.notifier.sendFreeGame({ name: 'Game ' + i, url: 'https://store.steampowered.com/app/' + i, expires: null });
    assert.strictEqual(h.sent.length, 20);
});

test('three or more accounts that change at the same time are one message, fewer stay separate', async () => {
    const many = harness({ snapshots: Array.from({ length: 30 }, (_, i) => snap('a' + i + '***z', 'needs-login')), settings: { dailySummary: null } });
    await many.notifier.tick();
    assert.strictEqual(many.sent.length, 1);
    assert.ok(many.sent[0].includes('<b>30 accounts are signed out</b>'));
    assert.ok(many.sent[0].includes('• a0***z') && many.sent[0].includes('… and 18 more'));
    await many.notifier.tick();
    assert.strictEqual(many.sent.length, 1, 'not repeated');

    const few = harness({ snapshots: [snap('a***1', 'needs-login'), snap('b***2', 'needs-login')], settings: { dailySummary: null } });
    await few.notifier.tick();
    assert.strictEqual(few.sent.length, 2);
});

test('the startup message can be switched off, and no message ever contains the token', async () => {
    const on = harness({});
    await on.notifier.sendStartup(21);
    assert.strictEqual(on.sent.length, 1);
    assert.ok(on.sent[0].includes('<b>vsa-idle 9.9.9</b> started') && on.sent[0].includes('<b>21</b>'));
    const off = harness({ settings: { startup: false } });
    await off.notifier.sendStartup(21);
    assert.strictEqual(off.sent.length, 0);

    const h = harness({ snapshots: [snap('de***r', 'needs-login')], start: Date.UTC(2026, 10, 28, 19, 30) });
    await h.notifier.tick();
    assert.ok(h.sent.length > 0 && h.sent.every((t) => !t.includes(TOKEN) && !t.includes('42:')));
});

test('config: notify is off by default, validated when given, and a token is required once enabled', () => {
    assert.strictEqual(validate({}).notify.telegram.enabled, false);
    assert.throws(() => validate({ notify: { telegram: { enabled: true } } }), /botToken/);
    assert.throws(() => validate({ notify: { telegram: { botToken: 'nope' } } }), /BotFather/);
    assert.throws(() => validate({ notify: { telegram: { chatId: 'abc' } } }), /chatId/);
    assert.throws(() => validate({ notify: { telegram: { dailySummary: '8pm' } } }), /dailySummary/);
    assert.throws(() => validate({ notify: { telegram: { offlineMinutes: 1 } } }), /offlineMinutes/);
    assert.throws(() => validate({ notify: { other: {} } }), /unknown/);
    const ok = validate({ notify: { telegram: { enabled: true, botToken: TOKEN, chatId: -100123, dailySummary: null } } });
    assert.strictEqual(ok.notify.telegram.chatId, '-100123');
    assert.strictEqual(ok.notify.telegram.dailySummary, null);
});

// ---------- profile names, link, farming finished ----------

const farming = (account, name, dropsLeft) => snap(account, 'online', { name, mode: 'farming', dropsLeft, farm: { enabled: true, error: null, games: [{ appid: 1 }] } });
const finishedFarming = (account, name) => snap(account, 'online', { name, mode: 'idling', dropsLeft: null, farm: { enabled: true, error: null, games: [] } });

test('"all cards farmed" is sent once when farming ends with no drops left, with the profile name and the panel link', async () => {
    const h = harness({ snapshots: [farming('ab***d', 'Alex', 9)], settings: { dailySummary: null, panelUrl: URL_PANEL } });
    await h.notifier.tick();
    h.clock.t += 95 * 60000;
    h.snapshots[0] = finishedFarming('ab***d', 'Alex');
    await h.notifier.tick();
    await h.notifier.tick();
    assert.strictEqual(h.sent.length, 1);
    const text = h.sent[0];
    assert.ok(text.includes('<b>Alex</b>: all cards farmed'));
    assert.ok(text.includes('(there were 9)') && text.includes('after 1 h 35 min'));
    assert.ok(text.endsWith('<a href="https://panel.invalid/">Open the panel</a>'));
    assert.ok(!text.includes('ab***d'));
});

test('farming that stops for another reason (switched off, read error, going offline) is not "all cards farmed"', async () => {
    for (const next of [
        snap('ab***d', 'online', { name: 'X', mode: 'idling', farm: { enabled: false, error: null, games: [] } }),
        snap('ab***d', 'online', { name: 'X', mode: 'idling', farm: { enabled: true, error: 'Steam answered HTTP 500', games: [] } }),
        snap('ab***d', 'reconnecting', { name: 'X', mode: null, farm: { enabled: true, error: null, games: [] } }),
        snap('ab***d', 'online', { name: 'X', mode: 'idling', farm: { enabled: true, error: null, games: [{ appid: 1 }] } })
    ]) {
        const h = harness({ snapshots: [farming('ab***d', 'X', 5)], settings: { dailySummary: null, problems: false } });
        await h.notifier.tick();
        h.snapshots[0] = next;
        await h.notifier.tick();
        assert.strictEqual(h.sent.length, 0);
    }
});

test('"farmDone": false switches that message off, and "profileNames": false shows the masked login instead', async () => {
    const off = harness({ snapshots: [farming('ab***d', 'Alex', 9)], settings: { dailySummary: null, farmDone: false } });
    await off.notifier.tick();
    off.snapshots[0] = finishedFarming('ab***d', 'Alex');
    await off.notifier.tick();
    assert.strictEqual(off.sent.length, 0);

    const masked = harness({ snapshots: [farming('ab***d', 'Alex', 9)], settings: { dailySummary: null, profileNames: false } });
    await masked.notifier.tick();
    masked.snapshots[0] = finishedFarming('ab***d', 'Alex');
    await masked.notifier.tick();
    assert.ok(masked.sent[0].includes('<b>ab***d</b>') && !masked.sent[0].includes('Alex'));
});

test('profile names are escaped for Telegram HTML, and every kind of message ends with the panel link', async () => {
    const stats = { summary: (n) => (n === 1 ? { days: [], accounts: [{ account: 'de***r', gameMinutes: 600 }] } : { days: [{ gameMinutes: 60 }, { gameMinutes: 120 }], accounts: [] }) };
    const h = harness({ snapshots: [snap('de***r', 'needs-login', { name: '<b>x</b> & co' })], stats, settings: { panelUrl: URL_PANEL }, start: Date.UTC(2026, 10, 28, 19, 30) });
    await h.notifier.sendStartup(1);
    await h.notifier.tick();
    await h.notifier.sendTest();
    assert.ok(h.sent.length >= 3);
    for (const text of h.sent) assert.ok(text.endsWith('</a>') && text.includes('https://panel.invalid/'), text);
    assert.ok(h.sent.some((t) => t.includes('&lt;b&gt;x&lt;/b&gt; &amp; co')));
    assert.ok(h.sent.every((t) => !t.includes('<b>x</b>')));
    assert.ok(h.sent.some((t) => t.includes('Most hours today:')));
});

test('Polish texts use a decimal comma, quotation marks and the Polish link label', async () => {
    const clock = { t: Date.UTC(2026, 10, 28, 19, 30) };
    const sent = [];
    const stats = { summary: () => ({ days: [{ gameMinutes: 0 }, { gameMinutes: 11502 }], accounts: [] }) };
    const notifier = createNotifier({
        settings: Object.assign({}, SETTINGS, { panelUrl: URL_PANEL }), send: async (t) => { sent.push(t); return { ok: true }; },
        getAccounts: () => [snap('ab***d', 'online')], getStats: () => stats, now: () => clock.t, timeZone: () => 'Europe/Warsaw', language: () => 'pl', log: { info() {}, warn() {} }
    });
    await notifier.tick();
    assert.ok(sent[0].includes('Podsumowanie dnia') && sent[0].includes('191,7 h') && sent[0].includes('Otwórz panel'));
});

// ---------- Rep4Rep report ----------

const entry = (over) => Object.assign({ label: 'ab***d', name: 'Alex', posted: 0, submitted: 0, refused: 0, failed: 0, skipped: [], sessionLost: false, tasksError: null, limitReached: false, limitToday: 0, limitDaily: 10, registered: false }, over);
const SET = Object.assign({}, SETTINGS, { panelUrl: URL_PANEL });

test('the Rep4Rep report lists posted comments against the daily limit and the words that stopped other comments', () => {
    const report = { error: null, accounts: [entry({ posted: 3, limitToday: 4, skipped: ['contains "http://"', 'contains "http://"', 'contains "download"', 'longer than 300 characters'] }), entry({ label: 'cd***e', name: null })] };
    const out = formatR4rReport(report, { settings: SET, language: 'en' });
    assert.ok(out.text.includes('<b>Alex</b>'));
    assert.ok(out.text.includes('Comments posted: <b>3</b> (today 7/10)'));
    assert.ok(out.text.includes('Not posted because of the comment filter: <b>4</b>'));
    assert.ok(out.text.includes('• contains “http://” ×2') && out.text.includes('• contains “download”') && out.text.includes('• longer than 300 characters'));
    assert.ok(!out.text.includes('cd***e'), 'an account without events is not listed');
    assert.ok(out.text.endsWith('Open the panel</a>'));
    assert.strictEqual(out.posted, 3);

    const pl = formatR4rReport(report, { settings: SET, language: 'pl' });
    assert.ok(pl.text.includes('Wysłane komentarze: <b>3</b> (dziś 7/10)') && pl.text.includes('zawiera „http://” ×2') && pl.text.includes('dłuższy niż 300 znaków'));
});

test('a quiet Rep4Rep run (nothing posted, skipped or wrong) produces no message, a failed run produces an alert', () => {
    assert.strictEqual(formatR4rReport({ error: null, accounts: [entry({}), entry({ limitReached: true })] }, { settings: SET }), null);
    const failed = formatR4rReport({ error: 'Rep4Rep rejected the API key (401).', accounts: [] }, { settings: SET });
    assert.ok(failed.text.includes('Rep4Rep: run aborted') && failed.text.includes('API key (401)'));
});

test('the Rep4Rep report shows session, task, submission and posting problems, and never the text of a comment', () => {
    const out = formatR4rReport({ error: null, accounts: [entry({ sessionLost: true, tasksError: 'Rep4Rep is down', refused: 2, failed: 1, registered: true })] }, { settings: SET });
    for (const part of ['Could not restore the Steam session', 'Could not fetch tasks: Rep4Rep is down', 'Submission refused by Rep4Rep: 2', 'Posting failed: 1', 'Registered on Rep4Rep']) assert.ok(out.text.includes(part), part);
});

function reporterFixture(telegram = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-r4r-notify-'));
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ ui: { language: 'en' }, notify: { telegram: Object.assign({ enabled: true, botToken: TOKEN, chatId: '42', panelUrl: URL_PANEL }, telegram) } }));
    const sent = [];
    const clock = { t: 1000000 };
    const fetchFn = async (url, opts) => { sent.push(JSON.parse(opts.body).text); return { status: 200 }; };
    return { dir, sent, clock, reporter: () => createR4rReporter({ dir, fetchFn, now: () => clock.t }) };
}

test('the Rep4Rep reporter sends a posting run, repeats a problem only after 6 hours and re-announces it after a quiet run', async () => {
    const f = reporterFixture();
    const report = f.reporter();
    const posting = { error: null, accounts: [entry({ posted: 2 })] };
    await report(posting);
    await report(posting); // posting runs are always reported
    assert.strictEqual(f.sent.length, 2);

    const problem = { error: null, accounts: [entry({ skipped: ['contains "http://"'] })] };
    await report(problem);
    await report(problem);
    assert.strictEqual(f.sent.length, 3);          // the repeat is held back
    f.clock.t += 7 * 3600000;
    await report(problem);
    assert.strictEqual(f.sent.length, 4);          // 6 hours later it is mentioned again
    await report({ error: null, accounts: [entry({})] }); // quiet run clears it
    await report(problem);
    assert.strictEqual(f.sent.length, 5);
    fs.rmSync(f.dir, { recursive: true, force: true });
});

test('the Rep4Rep reporter does nothing when Telegram is off, when "rep4rep" is off or when there is no config', () => {
    const off = reporterFixture({ enabled: false });
    assert.strictEqual(off.reporter(), null);
    const muted = reporterFixture({ rep4rep: false });
    assert.strictEqual(muted.reporter(), null);
    const none = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-r4r-none-'));
    assert.strictEqual(createR4rReporter({ dir: none }), null);
    [off.dir, muted.dir, none].forEach((d) => fs.rmSync(d, { recursive: true, force: true }));
});

test('config: panelUrl must be an https address without credentials', () => {
    assert.strictEqual(validate({ notify: { telegram: { panelUrl: 'https://vsa.example.ts.net/' } } }).notify.telegram.panelUrl, 'https://vsa.example.ts.net/');
    for (const bad of ['http://x.example/', 'ftp://x.example/', 'https://user:pw@x.example/', 'not a url', 5]) {
        assert.throws(() => validate({ notify: { telegram: { panelUrl: bad } } }), /panelUrl/);
    }
    const defaults = validate({}).notify.telegram;
    assert.deepStrictEqual([defaults.farmDone, defaults.rep4rep, defaults.profileNames, defaults.panelUrl], [true, true, true, null]);
});

test('a Steam outage: many accounts offline for 30 minutes are one message, and their return is one message', async () => {
    const accounts = Array.from({ length: 6 }, (_, i) => 'o' + i + '***x');
    const h = harness({ snapshots: accounts.map((a) => snap(a, 'reconnecting')), settings: { dailySummary: null } });
    await h.notifier.tick();
    assert.strictEqual(h.sent.length, 0, 'not yet 30 minutes');
    h.clock.t += 31 * 60000;
    await h.notifier.tick();
    assert.strictEqual(h.sent.length, 1);
    assert.ok(h.sent[0].includes('<b>6 accounts have not been online for 31 min</b>'));
    h.snapshots = accounts.map((a) => snap(a, 'online'));
    await h.notifier.tick();
    assert.strictEqual(h.sent.length, 2);
    assert.ok(h.sent[1].includes('<b>6 accounts are online again</b>'));
    await h.notifier.tick();
    assert.strictEqual(h.sent.length, 2, 'not repeated');
});
