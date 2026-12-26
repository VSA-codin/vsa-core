/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Optional messages to your own Telegram bot: problem alerts, "all cards farmed", Rep4Rep run reports
// and a daily summary.
//
// Off by default. When it is on, this is the only place that talks to anything other than Steam (and the
// public game images): it sends text to api.telegram.org, to the bot and the conversation YOU configured.
// What is sent: account names (the public Steam profile name, or the masked login like "ab***d" when
// "profileNames" is off), counts and hours, and the reason words of skipped comments. Never a login token,
// a password, a Steam ID, a full login name, a game list or the text of a comment.

const fs = require('fs');
const path = require('path');
const { validate } = require('./config');

const TELEGRAM_API = 'https://api.telegram.org';
const MAX_FILE_BYTES = 45 * 1024 * 1024; // the Telegram bot API accepts files up to 50 MB
const MAX_TEXT = 3500;           // Telegram allows 4096 characters per message
const TICK_MS = 60 * 1000;
const FIRST_TICK_MS = 30 * 1000;
const MAX_MESSAGES_PER_HOUR = 20;
const REPEAT_QUIET_MS = 6 * 3600 * 1000; // the same Rep4Rep problem is not repeated for this long
const MAX_REASONS = 5;
const MAX_ACCOUNTS_SHOWN = 15;
const TOKEN_THRESHOLDS = [14, 7, 3, 1]; // days before a login token expires when a warning is sent

// ---------- Telegram ----------

function scrub(text, secret) {
    let out = String(text === undefined || text === null ? '' : text);
    if (secret) out = out.split(secret).join('<token>');
    return out.replace(/bot\d{5,15}:[A-Za-z0-9_-]{20,}/g, 'bot<token>').slice(0, 200);
}

// Text is sent as Telegram HTML: every dynamic part is escaped by the code below.
// send(text) resolves { ok: true } or { ok: false, error }; it never throws and the error never contains the bot token.
function createTelegram({ botToken, chatId, fetchFn = fetch, timeoutMs = 15000 }) {
    async function send(text) {
        let shown = String(text);
        if (shown.length > MAX_TEXT) shown = shown.slice(0, Math.max(shown.lastIndexOf('\n', MAX_TEXT), 1)); // cut at a line end: tags never span lines
        const body = JSON.stringify({ chat_id: String(chatId), text: shown, parse_mode: 'HTML', disable_web_page_preview: true });
        try {
            const res = await fetchFn(TELEGRAM_API + '/bot' + botToken + '/sendMessage', {
                method: 'POST',
                redirect: 'manual',
                headers: { 'Content-Type': 'application/json' },
                body,
                signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined
            });
            if (res.status === 200) return { ok: true };

            let description = '';
            try {
                const json = await res.json();
                description = json && typeof json.description === 'string' ? json.description : '';
            } catch (err) { /* no readable answer */ }
            return { ok: false, error: scrub('Telegram answered HTTP ' + res.status + (description ? ': ' + description : ''), botToken) };
        } catch (err) {
            return { ok: false, error: scrub(err && err.message ? err.message : 'network error', botToken) };
        }
    }

    // Sends one file (the encrypted backup) to the configured conversation. Never throws; the error never holds the token.
    async function sendFile(data, filename, caption) {
        if (!Buffer.isBuffer(data) || data.length === 0) return { ok: false, error: 'the file is empty' };
        if (data.length > MAX_FILE_BYTES) return { ok: false, error: 'the file is larger than 45 MB, Telegram does not accept it' };
        try {
            const form = new FormData();
            form.append('chat_id', String(chatId));
            if (caption) { form.append('caption', String(caption).slice(0, 900)); form.append('parse_mode', 'HTML'); }
            form.append('document', new Blob([data], { type: 'application/octet-stream' }), String(filename).replace(/[^A-Za-z0-9._ -]/g, '_').slice(0, 80));
            const res = await fetchFn(TELEGRAM_API + '/bot' + botToken + '/sendDocument', {
                method: 'POST',
                redirect: 'manual',
                body: form,
                signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(Math.max(timeoutMs, 120000)) : undefined
            });
            if (res.status === 200) return { ok: true };
            let description = '';
            try {
                const json = await res.json();
                description = json && typeof json.description === 'string' ? json.description : '';
            } catch (err) { /* no readable answer */ }
            return { ok: false, error: scrub('Telegram answered HTTP ' + res.status + (description ? ': ' + description : ''), botToken) };
        } catch (err) {
            return { ok: false, error: scrub(err && err.message ? err.message : 'network error', botToken) };
        }
    }

    return { send, sendFile };
}

// ---------- texts ----------

const esc = (value) => String(value === undefined || value === null ? '' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const b = (value) => '<b>' + esc(value) + '</b>';

// "• name" per line for up to 12 accounts, then "… and N more" (the names are the masked ones or the public profile names).
const GROUP_AT = 3;
const GROUP_LIST = 12;
function nameLines(names, total, more) {
    const lines = names.slice(0, GROUP_LIST).map((n) => '• ' + esc(n));
    if (total > lines.length) lines.push(esc(more(total - lines.length)));
    return lines.join('\n');
}

function number(n, language) {
    const text = String(n);
    return language === 'pl' ? text.replace('.', ',') : text;
}

function hoursText(minutes, language) {
    return number((Math.round((minutes || 0) / 6) / 10).toString(), language);
}

function durationText(ms) {
    const minutes = Math.max(1, Math.round(ms / 60000));
    return minutes >= 60 ? Math.floor(minutes / 60) + ' h ' + (minutes % 60) + ' min' : minutes + ' min';
}

const TEXTS = {
    en: {
        started: (n, version) => '🟢 ' + b('vsa-idle ' + version) + ' started\nAccounts: ' + b(n),
        signedOut: (name) => '🔴 ' + b(name) + ' is signed out\nSteam no longer accepts the saved login. Sign the account in again (panel: Add account, or "vsa-idle login").',
        offline: (name, minutes) => '🟠 ' + b(name) + ' has not been online for ' + minutes + ' min',
        back: (name) => '🟢 ' + b(name) + ' is online again',
        signedOutMany: (names, total) => '🔴 ' + b(total + ' accounts are signed out') + '\n' + nameLines(names, total, (n) => '… and ' + n + ' more') + '\nSteam no longer accepts their saved logins. Sign them in again (panel: Add account, or "vsa-idle login").',
        offlineMany: (names, total, minutes) => '🟠 ' + b(total + ' accounts have not been online for ' + minutes + ' min') + '\n' + nameLines(names, total, (n) => '… and ' + n + ' more') + '\nWhen many accounts drop together, Steam or the network is usually the cause.',
        backMany: (names, total) => '🟢 ' + b(total + ' accounts are online again') + '\n' + nameLines(names, total, (n) => '… and ' + n + ' more'),
        farmDone: (name, info) => '🃏 ' + b(name) + ': all cards farmed\nNo card drops left' + (info.start ? ' (there were ' + info.start + ')' : '') + (info.duration ? ' after ' + info.duration : '') + '.\nThe account now idles normally.',
        summaryTitle: (day) => '📊 ' + b('Daily summary') + ', ' + esc(day),
        online: (n, total) => '🟢 Connected: ' + b(n + ' of ' + total),
        attention: (list) => '⚠️ Need attention: ' + esc(list),
        hours: (today, yesterday) => '🎮 Game hours today so far: ' + b(today + ' h') + ' · yesterday: ' + yesterday + ' h',
        top: (list) => '🏆 Most hours today: ' + esc(list),
        drops: (n) => '🃏 Card drops left: ' + b(n),
        signedOutTag: 'signed out',
        offlineTag: 'offline',
        test: '✅ Telegram notifications work.',
        panel: 'Open the panel',
        tokenSoon: (list) => '🔑 ' + b('Login expires soon') + '\n' + list.map((x) => '• ' + b(x.name) + ': ' + (x.days <= 1 ? 'tomorrow or sooner' : 'in ' + x.days + ' days')).join('\n') + '\nSign the account in again before it expires (panel: Add account, QR code).',
        goalReached: (name, game, hours) => '🎯 ' + b(name) + ': goal reached\n' + esc(game) + ': ' + b(hours + ' h') + '. This game is no longer idled on this account.',
        accountLimit: (name, hours) => '⏹ ' + b(name) + ': hour limit reached\n' + b(hours + ' h') + ' of idling. The account is stopped (still signed in). Raise or remove the limit in the panel to continue.',
        backupFailed: (reason) => '⚠️ ' + b('Automatic backup failed') + '\n' + esc(reason),
        backupStale: (days, day) => '⚠️ ' + b('No backup for ' + days + ' days') + '\nThe last one was sent on ' + esc(day) + '. Check the Telegram settings and the disk, then use "Send backup to Telegram now" in the panel.',
        backupSent: (name) => '💾 ' + b('Encrypted backup') + '\n' + esc(name) + '\nThe passphrase is NOT in this chat: it is the backup passphrase from config.json, which you keep outside Telegram. Restore on a machine with vsa-core: "vsa-idle restore FILE". This message is the only copy: the file is deleted from the server after sending.',
        diskLow: (percent, gb) => '💽 ' + b('Disk almost full') + '\nFree: ' + b(percent + '%') + ' (' + gb + ' GB). Clean up the server or enlarge the disk.',
        freeGame: (g) => '🎁 ' + b('Free on Steam') + '\n' + esc(g.name) + '\n100% off' + (g.expires ? ' until ' + esc(g.expires) : '') + '\n' + esc(g.url) + '\nCheck on the store page whether it is free to keep or only free for a while.',
        r4rStale: (hours) => '⏳ ' + b('Rep4Rep: no comments') + '\nNothing was posted for ' + hours + ' h. Look at the bot (panel, Rep4Rep page).',
        failed: '🔴 ' + b('vsa-idle stopped') + '\nThe service failed and systemd gave up restarting it. Look at it with: journalctl -u vsa-idle -n 50',
        r4rTitle: '💬 ' + b('Rep4Rep: run finished'),
        r4rAborted: (reason) => '❌ ' + b('Rep4Rep: run aborted') + '\n' + esc(reason),
        r4rPosted: (n, today, daily, limit) => '✅ Comments posted: ' + b(n) + (daily ? ' (today ' + today + '/' + daily + ')' : '') + (limit ? ' · daily limit reached' : ''),
        r4rSkipped: (n) => '⛔ Not posted because of the comment filter: ' + b(n),
        r4rReasonMore: (n) => '   • and ' + n + ' more',
        r4rSession: '⚠️ Could not restore the Steam session, account skipped',
        r4rTasks: (message) => '⚠️ Could not fetch tasks: ' + esc(message),
        r4rRefused: (n) => '⚠️ Submission refused by Rep4Rep: ' + n,
        r4rFailed: (n) => '⚠️ Posting failed: ' + n,
        r4rRegistered: '➕ Registered on Rep4Rep',
        reason: (text) => {
            let m = /^contains "(.*)"$/.exec(text);
            if (m) return 'contains “' + esc(m[1]) + '”';
            m = /^longer than (\d+) characters$/.exec(text);
            if (m) return 'longer than ' + m[1] + ' characters';
            if (text === 'empty text') return 'empty text';
            return esc(text);
        }
    },
    pl: {
        started: (n, version) => '🟢 ' + b('vsa-idle ' + version) + ' wystartował\nKont: ' + b(n),
        signedOut: (name) => '🔴 ' + b(name) + ' jest wylogowane\nSteam nie przyjmuje już zapisanego logowania. Zaloguj konto ponownie (panel: Add account albo "vsa-idle login").',
        offline: (name, minutes) => '🟠 ' + b(name) + ' nie jest online od ' + minutes + ' min',
        back: (name) => '🟢 ' + b(name) + ' jest znowu online',
        signedOutMany: (names, total) => '🔴 ' + b(total + ' kont jest wylogowanych') + '\n' + nameLines(names, total, (n) => '… i ' + n + ' więcej') + '\nSteam nie przyjmuje już ich zapisanych logowań. Zaloguj je ponownie (panel: Add account albo "vsa-idle login").',
        offlineMany: (names, total, minutes) => '🟠 ' + b(total + ' kont nie jest online od ' + minutes + ' min') + '\n' + nameLines(names, total, (n) => '… i ' + n + ' więcej') + '\nGdy wypada wiele kont naraz, zwykle winny jest Steam albo sieć.',
        backMany: (names, total) => '🟢 ' + b(total + ' kont jest znowu online') + '\n' + nameLines(names, total, (n) => '… i ' + n + ' więcej'),
        farmDone: (name, info) => '🃏 ' + b(name) + ': wszystkie karty wyfarmione\nNie zostały żadne dropy kart' + (info.start ? ' (było ' + info.start + ')' : '') + (info.duration ? ' po ' + info.duration : '') + '.\nKonto idluje teraz zwykłe gry.',
        summaryTitle: (day) => '📊 ' + b('Podsumowanie dnia') + ', ' + esc(day),
        online: (n, total) => '🟢 Połączone: ' + b(n + ' z ' + total),
        attention: (list) => '⚠️ Wymagają uwagi: ' + esc(list),
        hours: (today, yesterday) => '🎮 Godziny gier dziś (do teraz): ' + b(today + ' h') + ' · wczoraj: ' + yesterday + ' h',
        top: (list) => '🏆 Najwięcej godzin dziś: ' + esc(list),
        drops: (n) => '🃏 Pozostałe dropy kart: ' + b(n),
        signedOutTag: 'wylogowane',
        offlineTag: 'offline',
        test: '✅ Powiadomienia Telegram działają.',
        panel: 'Otwórz panel',
        tokenSoon: (list) => '🔑 ' + b('Logowanie wkrótce wygasa') + '\n' + list.map((x) => '• ' + b(x.name) + ': ' + (x.days <= 1 ? 'jutro lub wcześniej' : 'za ' + x.days + ' dni')).join('\n') + '\nZaloguj konto ponownie przed wygaśnięciem (panel: Add account, kod QR).',
        goalReached: (name, game, hours) => '🎯 ' + b(name) + ': cel osiągnięty\n' + esc(game) + ': ' + b(hours + ' h') + '. Ta gra nie jest już idlowana na tym koncie.',
        accountLimit: (name, hours) => '⏹ ' + b(name) + ': osiągnięto limit godzin\n' + b(hours + ' h') + ' idlowania. Konto jest zatrzymane (nadal zalogowane). Podnieś lub usuń limit w panelu, aby kontynuować.',
        backupFailed: (reason) => '⚠️ ' + b('Automatyczny backup się nie udał') + '\n' + esc(reason),
        backupStale: (days, day) => '⚠️ ' + b('Brak backupu od ' + days + ' dni') + '\nOstatni poszedł ' + esc(day) + '. Sprawdź ustawienia Telegrama i dysk, potem użyj "Send backup to Telegram now" w panelu.',
        backupSent: (name) => '💾 ' + b('Zaszyfrowany backup') + '\n' + esc(name) + '\nHasła NIE ma w tym czacie: to hasło backupu z config.json, które trzymasz poza Telegramem. Przywracanie na maszynie z vsa-core: "vsa-idle restore PLIK". Ta wiadomość to jedyna kopia: plik jest kasowany z serwera po wysłaniu.',
        diskLow: (percent, gb) => '💽 ' + b('Dysk prawie pełny') + '\nWolne: ' + b(percent + '%') + ' (' + gb + ' GB). Posprzątaj serwer albo powiększ dysk.',
        freeGame: (g) => '🎁 ' + b('Za darmo na Steamie') + '\n' + esc(g.name) + '\n-100%' + (g.expires ? ' do ' + esc(g.expires) : '') + '\n' + esc(g.url) + '\nSprawdź na stronie sklepu, czy to gra na stałe, czy tylko na jakiś czas.',
        r4rStale: (hours) => '⏳ ' + b('Rep4Rep: brak komentarzy') + '\nPrzez ' + hours + ' h nic nie wysłano. Sprawdź bota (panel, strona Rep4Rep).',
        failed: '🔴 ' + b('vsa-idle przestał działać') + '\nUsługa zakończyła się błędem, a systemd przestał ją restartować. Sprawdź: journalctl -u vsa-idle -n 50',
        r4rTitle: '💬 ' + b('Rep4Rep: przebieg zakończony'),
        r4rAborted: (reason) => '❌ ' + b('Rep4Rep: przebieg przerwany') + '\n' + esc(reason),
        r4rPosted: (n, today, daily, limit) => '✅ Wysłane komentarze: ' + b(n) + (daily ? ' (dziś ' + today + '/' + daily + ')' : '') + (limit ? ' · osiągnięto dzienny limit' : ''),
        r4rSkipped: (n) => '⛔ Niewysłane przez filtr komentarzy: ' + b(n),
        r4rReasonMore: (n) => '   • i ' + n + ' więcej',
        r4rSession: '⚠️ Nie udało się przywrócić sesji Steam, konto pominięte',
        r4rTasks: (message) => '⚠️ Nie udało się pobrać zadań: ' + esc(message),
        r4rRefused: (n) => '⚠️ Zgłoszenie odrzucone przez Rep4Rep: ' + n,
        r4rFailed: (n) => '⚠️ Nie udało się wysłać komentarza: ' + n,
        r4rRegistered: '➕ Zarejestrowano na Rep4Rep',
        reason: (text) => {
            let m = /^contains "(.*)"$/.exec(text);
            if (m) return 'zawiera „' + esc(m[1]) + '”';
            m = /^longer than (\d+) characters$/.exec(text);
            if (m) return 'dłuższy niż ' + m[1] + ' znaków';
            if (text === 'empty text') return 'pusty tekst';
            return esc(text);
        }
    }
};

function textsFor(language) {
    return TEXTS[language] || TEXTS.en;
}

// Every message ends with the link to the panel, when "panelUrl" is set.
function withLink(body, settings, t) {
    if (!settings.panelUrl) return body;
    return body + '\n\n🔗 <a href="' + esc(settings.panelUrl).replace(/"/g, '&quot;') + '">' + esc(t.panel) + '</a>';
}

// ---------- time ----------

function localParts(ms, zone) {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: zone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(new Date(ms));
    const get = (type) => parts.find((p) => p.type === type).value;
    return { day: get('year') + '-' + get('month') + '-' + get('day'), minutes: Number(get('hour')) * 60 + Number(get('minute')) };
}

function clockMinutes(hhmm) {
    const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(hhmm || ''));
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

// ---------- Rep4Rep run report ----------

function nameOf(entry, settings) {
    return settings.profileNames && entry.name ? entry.name : entry.label;
}

function hasEvents(entry) {
    return entry.posted > 0 || entry.skipped.length > 0 || entry.failed > 0 || entry.refused > 0 ||
        entry.sessionLost || Boolean(entry.tasksError) || entry.registered;
}

// report: { error, accounts: [{ label, name, posted, submitted, refused, failed, skipped: [reason], sessionLost,
// tasksError, limitReached, limitToday, limitDaily, registered }] }, made by r4r/src/run.js.
// Returns { text, signature, posted } or null when there is nothing worth a message (the usual hourly pass).
function formatR4rReport(report, { settings, language = 'en' }) {
    const t = textsFor(language);

    if (report.error) {
        const reason = scrub(report.error, '');
        return { text: withLink(t.r4rAborted(reason), settings, t), signature: 'error:' + reason, posted: 0 };
    }

    const active = report.accounts.filter(hasEvents);
    if (active.length === 0) return null;

    const blocks = [];
    const signature = [];
    let posted = 0;

    for (const entry of active.slice(0, MAX_ACCOUNTS_SHOWN)) {
        const lines = ['👤 ' + b(nameOf(entry, settings))];
        posted += entry.posted;

        if (entry.posted > 0) lines.push(t.r4rPosted(entry.posted, (entry.limitToday || 0) + entry.posted, entry.limitDaily, entry.limitReached));
        if (entry.registered) lines.push(t.r4rRegistered);

        if (entry.skipped.length > 0) {
            lines.push(t.r4rSkipped(entry.skipped.length));
            const counts = new Map();
            entry.skipped.forEach((reason) => counts.set(reason, (counts.get(reason) || 0) + 1));
            const sorted = [...counts.entries()].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1));
            sorted.slice(0, MAX_REASONS).forEach(([reason, n]) => lines.push('   • ' + t.reason(reason) + (n > 1 ? ' ×' + n : '')));
            if (sorted.length > MAX_REASONS) lines.push(t.r4rReasonMore(sorted.length - MAX_REASONS));
        }

        if (entry.sessionLost) lines.push(t.r4rSession);
        if (entry.tasksError) lines.push(t.r4rTasks(scrub(entry.tasksError, '').slice(0, 120)));
        if (entry.refused > 0) lines.push(t.r4rRefused(entry.refused));
        if (entry.failed > 0) lines.push(t.r4rFailed(entry.failed));

        blocks.push(lines.join('\n'));
        signature.push([entry.label, entry.sessionLost, entry.tasksError || '', entry.skipped.slice().sort().join('|'), entry.failed > 0, entry.refused > 0, entry.registered].join(':'));
    }

    if (active.length > MAX_ACCOUNTS_SHOWN) blocks.push('… +' + (active.length - MAX_ACCOUNTS_SHOWN));

    return { text: withLink(t.r4rTitle + '\n\n' + blocks.join('\n\n'), settings, t), signature: 'run:' + signature.join(';'), posted };
}

// For the Rep4Rep bot, which runs as its own short-lived process: reads the same config.json and sends one report
// per run when something happened. The same problem is not repeated for 6 hours; a run that posted comments is
// always reported. Returns null when Telegram messages are off (nothing to do).
function createR4rReporter({ dir, fetchFn = fetch, now = Date.now, log = { warn() {} } }) {
    let settings;
    let language = 'en';
    try {
        const config = validate(JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8')));
        settings = config.notify.telegram;
        language = config.ui.language;
    } catch (err) {
        return null; // no or unreadable config: stay silent
    }
    if (!settings.enabled || !settings.rep4rep) return null;

    const stateFile = path.join(dir, 'notify-state.json');
    const telegram = createTelegram({ botToken: settings.botToken, chatId: settings.chatId, fetchFn });

    function readState() {
        try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')) || {}; } catch (err) { return {}; }
    }

    function writeState(patch) {
        try {
            const next = Object.assign(readState(), patch);
            fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
            fs.writeFileSync(stateFile, JSON.stringify(next) + '\n', { encoding: 'utf8', mode: 0o600 });
        } catch (err) { /* best effort */ }
    }

    // "No comments for N hours": counted from the last run that posted something. The first run only starts the clock.
    // A run that ended with an error (Rep4Rep down, bad key) is reported by its own message and does not count.
    async function checkStale(run) {
        const limitHours = settings.rep4repStaleHours;
        if (!limitHours || run.error) return;
        const posted = run.accounts.reduce((n, a) => n + (a.posted || 0), 0);
        const state = readState();
        const at = now();
        if (posted > 0 || !Number.isFinite(state.lastPostedAt)) { writeState({ lastPostedAt: at, staleSentAt: null }); return; }
        const silentHours = Math.floor((at - state.lastPostedAt) / 3600000);
        if (silentHours < limitHours) return;
        if (Number.isFinite(state.staleSentAt) && at - state.staleSentAt < 24 * 3600000) return;
        const t = textsFor(language);
        const result = await telegram.send(withLink(t.r4rStale(silentHours), settings, t));
        if (result.ok) writeState({ staleSentAt: at });
        else log.warn('Telegram message not sent (' + result.error + ').');
    }

    return async function report(run) {
        try { await checkStale(run); } catch (err) { /* never breaks the run */ }
        const formatted = formatR4rReport(run, { settings, language });
        if (!formatted) {
            writeState({ r4r: null }); // a quiet run: the next problem is announced again
            return;
        }

        const state = readState().r4r;
        if (formatted.posted === 0 && state && state.signature === formatted.signature && now() - state.at < REPEAT_QUIET_MS) return;

        const result = await telegram.send(formatted.text);
        if (result.ok) writeState({ r4r: { signature: formatted.signature, at: now() } });
        else log.warn('Telegram message not sent (' + result.error + ').');
    };
}

// ---------- service failure (run by systemd OnFailure=, a separate short process) ----------

// Sends one message "the service stopped". Returns { ok, error } or null when Telegram messages are off.
async function sendServiceFailed({ settings, language = 'en', fetchFn = fetch }) {
    if (!settings.enabled || !settings.problems) return null;
    const t = textsFor(language);
    const telegram = createTelegram({ botToken: settings.botToken, chatId: settings.chatId, fetchFn });
    return telegram.send(withLink(t.failed, settings, t));
}

// ---------- the notifier ----------

// settings: the validated "notify.telegram" block. send: from createTelegram (or a fake in tests).
// getAccounts(): the idlers' snapshots. getStats(): the stats object or null.
const BACKUP_PASSPHRASE_MIN = require('./backup').MIN_PASSPHRASE;

function createNotifier({
    settings, send, sendFile = null, makeBackup = null, discardBackup = null, backupPassphrase = () => '', getAccounts, getStats = () => null, now = Date.now, timeZone = () => null, language = () => 'en',
    getExpiries = () => [], stateFile = null, channels = null, log = { info() {}, warn() {} }, version = '', timers = { setTimeout, setInterval, clearTimeout, clearInterval }
}) {
    const tracks = new Map();      // label -> { signedOutSent, badSince, offlineSent, farming, farmStart, startDrops }
    const sentAt = [];             // timestamps of messages sent in the last hour
    let lastSummaryDay = null;
    let lastBackupDay = null;
    let lastBackupAt = null;
    let backupError = null;
    let backupFail = { day: null, n: 0, at: 0 };
    let backupBusy = false;
    let tokenWarn = {};            // label -> smallest threshold (days) already announced
    let busy = false;
    let interval = null;
    let first = null;
    let warnedAt = 0;

    try {
        if (stateFile) {
            const raw = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
            if (raw && typeof raw.lastSummaryDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.lastSummaryDay)) lastSummaryDay = raw.lastSummaryDay;
            if (raw && typeof raw.lastBackupDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.lastBackupDay)) lastBackupDay = raw.lastBackupDay;
            if (raw && Number.isFinite(raw.lastBackupAt)) lastBackupAt = raw.lastBackupAt;
            if (raw && raw.tokenWarn && typeof raw.tokenWarn === 'object') {
                for (const [label, days] of Object.entries(raw.tokenWarn).slice(0, 64)) {
                    if (TOKEN_THRESHOLDS.includes(days)) tokenWarn[label] = days;
                }
            }
        }
    } catch (err) { /* first run or unreadable: no summary was sent yet */ }

    function saveState() {
        if (!stateFile) return;
        try {
            let existing = {};
            try { existing = JSON.parse(fs.readFileSync(stateFile, 'utf8')) || {}; } catch (err) { /* none yet */ }
            fs.mkdirSync(path.dirname(stateFile), { recursive: true, mode: 0o700 });
            fs.writeFileSync(stateFile, JSON.stringify(Object.assign(existing, { lastSummaryDay, lastBackupDay, lastBackupAt, tokenWarn })) + '\n', { encoding: 'utf8', mode: 0o600 });
        } catch (err) { /* best effort: the worst case is one extra summary after a restart */ }
    }

    const name = (snap) => (settings.profileNames && snap.name ? snap.name : snap.account);

    function withinLimit() {
        const cutoff = now() - 3600000;
        while (sentAt.length && sentAt[0] < cutoff) sentAt.shift();
        return sentAt.length < MAX_MESSAGES_PER_HOUR;
    }

    // Returns true when the message went out (or was dropped by the hourly limit, so it is not retried in a loop).
    async function deliver(body, kind = 'problems') {
        if (!withinLimit()) return true;
        const text = withLink(body, settings, textsFor(language()));
        // other channels (src/notify-channels.js): they never decide whether a message counts as delivered; Telegram does, as before
        if (channels) channels.send(kind, text).catch(() => {});
        const result = await send(text);
        if (result.ok) {
            sentAt.push(now());
            return true;
        }
        if (now() - warnedAt > 600000) {
            warnedAt = now();
            log.warn('Telegram message not sent (' + result.error + '). Will try again.');
        }
        return false;
    }

    function track(label) {
        let entry = tracks.get(label);
        if (!entry) {
            entry = { signedOutSent: false, badSince: null, offlineSent: false, farming: false, farmStart: null, startDrops: null };
            tracks.set(label, entry);
        }
        return entry;
    }

    // Sends one message per account, or one message listing them when GROUP_AT or more accounts changed in the same pass
    // (a Steam outage must not become twenty messages). The flag of an account is set only after its message went out.
    async function flush(list, mark, single, many) {
        if (list.length === 0) return true;
        if (list.length >= GROUP_AT) {
            if (!(await deliver(many(list)))) return false;
            list.forEach(mark);
            return true;
        }
        for (const item of list) {
            if (!(await deliver(single(item)))) return false;
            mark(item);
        }
        return true;
    }

    async function checkProblems(snapshots) {
        const t = textsFor(language());
        const offlineMs = settings.offlineMinutes * 60000;
        const signedOut = [];
        const offline = [];
        const back = [];

        for (const snap of snapshots) {
            const entry = track(snap.account);

            if (snap.status === 'needs-login') {
                if (!entry.signedOutSent) signedOut.push({ entry, snap });
                entry.badSince = null;
                continue;
            }
            entry.signedOutSent = false;

            if (snap.status === 'connecting' || snap.status === 'reconnecting') {
                if (entry.badSince === null) entry.badSince = now();
                if (!entry.offlineSent && now() - entry.badSince >= offlineMs) offline.push({ entry, snap, minutes: Math.round((now() - entry.badSince) / 60000) });
                continue;
            }

            if (entry.offlineSent) back.push({ entry, snap });
            entry.badSince = null;
        }

        const names = (list) => list.map((x) => name(x.snap));
        if (!(await flush(signedOut, (x) => { x.entry.signedOutSent = true; }, (x) => t.signedOut(name(x.snap)), (l) => t.signedOutMany(names(l), l.length)))) return false;
        if (!(await flush(offline, (x) => { x.entry.offlineSent = true; }, (x) => t.offline(name(x.snap), x.minutes), (l) => t.offlineMany(names(l), l.length, Math.max(...l.map((x) => x.minutes)))))) return false;
        if (!(await flush(back, (x) => { x.entry.offlineSent = false; }, (x) => t.back(name(x.snap)), (l) => t.backMany(names(l), l.length)))) return false;
        return true;
    }

    // "All cards farmed": an account that was farming has no card drops left (the drops were read without error
    // and card farming is still on for it). Switching farming off, or a read error, is not reported.
    async function checkFarmDone(snapshots) {
        const t = textsFor(language());

        for (const snap of snapshots) {
            const entry = track(snap.account);

            if (snap.mode === 'farming') {
                if (!entry.farming) {
                    entry.farming = true;
                    entry.farmStart = now();
                    entry.startDrops = null;
                }
                if (Number.isInteger(snap.dropsLeft) && snap.dropsLeft > 0 && (entry.startDrops === null || snap.dropsLeft > entry.startDrops)) entry.startDrops = snap.dropsLeft;
                continue;
            }

            if (!entry.farming) continue;

            const farm = snap.farm || {};
            const finished = snap.status === 'online' && farm.enabled === true && !farm.error && Array.isArray(farm.games) && farm.games.length === 0;
            if (finished) {
                const info = { start: entry.startDrops, duration: entry.farmStart ? durationText(now() - entry.farmStart) : null };
                if (!(await deliver(t.farmDone(name(snap), info), 'farm'))) return false;
            }
            entry.farming = false;
            entry.farmStart = null;
            entry.startDrops = null;
        }
        return true;
    }

    function summaryText(snapshots, day) {
        const lang = language();
        const t = textsFor(lang);
        const connected = snapshots.filter((s) => s.status === 'online' || s.status === 'blocked' || s.status === 'paused').length;
        const lines = [t.summaryTitle(day), '', t.online(connected, snapshots.length)];

        const attention = snapshots
            .filter((s) => s.status === 'needs-login' || s.status === 'connecting' || s.status === 'reconnecting')
            .map((s) => name(s) + ' (' + (s.status === 'needs-login' ? t.signedOutTag : t.offlineTag) + ')');
        if (attention.length) lines.push(t.attention(attention.join(', ')));

        const stats = getStats();
        if (stats) {
            const days = stats.summary(2).days;
            const minutes = (d) => (d && d.gameMinutes) || 0;
            lines.push(t.hours(hoursText(minutes(days[days.length - 1]), lang), hoursText(days.length > 1 ? minutes(days[days.length - 2]) : 0, lang)));

            const byLabel = new Map(snapshots.map((s) => [s.account, name(s)]));
            const top = (stats.summary(1).accounts || []).filter((a) => a.gameMinutes > 0).slice(0, 3)
                .map((a) => (byLabel.get(a.account) || a.account) + ' ' + hoursText(a.gameMinutes, lang) + ' h');
            if (top.length) lines.push(t.top(top.join(', ')));
        }

        const drops = snapshots.reduce((sum, s) => sum + (Number.isInteger(s.dropsLeft) && s.dropsLeft > 0 ? s.dropsLeft : 0), 0);
        if (drops > 0) lines.push(t.drops(drops));
        return lines.join('\n');
    }

    async function checkSummary(snapshots) {
        const at = clockMinutes(settings.dailySummary);
        if (at === null) return true;
        const local = localParts(now(), timeZone());
        if (local.minutes < at || lastSummaryDay === local.day) return true;
        if (!(await deliver(summaryText(snapshots, local.day), 'summary'))) return false;
        lastSummaryDay = local.day;
        saveState();
        return true;
    }

    // Login tokens that expire soon: one message for everything that crossed a new threshold (14, 7, 3, 1 days).
    // getExpiries() returns [{ account (masked label), name, daysLeft }]. A renewed token (more than 14 days left) is forgotten.
    async function checkTokenExpiry() {
        const t = textsFor(language());
        const due = [];
        const next = {};
        let changed = false;

        for (const item of getExpiries()) {
            if (!item || !Number.isFinite(item.daysLeft)) continue;
            const days = Math.max(0, Math.ceil(item.daysLeft));
            const threshold = TOKEN_THRESHOLDS.filter((x) => days <= x).sort((x, y) => x - y)[0];
            if (threshold === undefined || item.daysLeft <= 0) continue; // far away, or already expired (the signed-out message covers it)
            const known = tokenWarn[item.account];
            if (known === undefined || threshold < known) due.push({ label: item.account, name: name({ account: item.account, name: item.name }), days, threshold });
            else next[item.account] = known;
        }

        if (due.length) {
            if (!(await deliver(t.tokenSoon(due.slice(0, MAX_ACCOUNTS_SHOWN).map((x) => ({ name: x.name, days: x.days })))))) return false;
            due.forEach((x) => { next[x.label] = x.threshold; });
        }
        if (JSON.stringify(next) !== JSON.stringify(tokenWarn)) changed = true;
        tokenWarn = next;
        if (changed) saveState();
        return true;
    }

    // "Goal reached": called by the program when a game reached its goal hours on an account.
    async function sendGoalReached(snap, gameName, hours) {
        if (!settings.goals) return;
        await deliver(textsFor(language()).goalReached(name(snap), gameName, hours), 'goals');
    }

    // Sends one encrypted backup file (nothing else: only a file called vsa-backup-YYYYMMDD-HHMM.vsabak) to your own
    // conversation. The password is never sent: not in the caption, not in another message (a spoiler is not a second channel).
    // Resolves { ok, error }.
    async function sendBackupFile(file) {
        if (!sendFile || typeof file !== 'string') return { ok: false, error: 'Telegram is not set up' };
        const base = path.basename(file);
        if (!/^vsa-backup-\d{8}-\d{4}\.vsabak$/.test(base)) return { ok: false, error: 'not a backup file' };
        let data;
        try { data = fs.readFileSync(file); } catch (err) { return { ok: false, error: 'the backup file could not be read (' + (err && err.code ? err.code : 'error') + ')' }; }
        const result = await sendFile(data, base, textsFor(language()).backupSent(base));
        if (!result.ok) return { ok: false, error: scrub(result.error, settings.botToken) };
        sentAt.push(now());
        return { ok: true };
    }

    // One backup now: make it, send it, delete it from this machine (also when the sending failed: the file is only
    // a snapshot, and a leftover copy on the disk is what the deletion is for). Used by the daily schedule,
    // the panel button and "vsa-idle notify-backup". Resolves { ok } or { ok: false, error }; never throws.
    async function sendBackupNow() {
        if (!makeBackup || !sendFile) return { ok: false, error: 'Telegram backups are not available here.' };
        // The file is encrypted with a passphrase that stays with you. Without one, nothing is sent: a passphrase in the same chat as the file would be no protection.
        const phrase = String(backupPassphrase() || '');
        if (phrase.length < BACKUP_PASSPHRASE_MIN) return { ok: false, error: 'Telegram backups are off: set the backup passphrase in the "backup" section of config.json (at least ' + BACKUP_PASSPHRASE_MIN + ' characters, kept outside Telegram). It is never sent.' };
        if (backupBusy) return { ok: false, error: 'A backup is already being sent.' };
        backupBusy = true;
        let made = null;
        try {
            try { made = makeBackup(); } catch (err) { return { ok: false, error: scrub(err && err.code === 'EEXIST' ? 'a backup with this minute already exists, try again in a minute' : (err && err.message), settings.botToken) }; }
            const result = await sendBackupFile(made.file);
            if (result.ok) {
                lastBackupAt = now();
                backupError = null;
                log.info('Telegram: an encrypted backup was sent to your conversation and deleted from this machine.');
                saveState();
            } else {
                backupError = result.error;
                log.warn('Telegram: the backup was not sent (' + result.error + ').');
            }
            return result;
        } finally {
            if (made && discardBackup) { try { discardBackup(made.file); } catch (err) { /* the folder is pruned later */ } }
            backupBusy = false;
        }
    }

    // The last backup that reached Telegram is two or more days old: say so once a day (not after a first start, when there is none yet).
    let staleWarnDay = null;
    async function warnStaleBackup(today) {
        if (!settings.system || staleWarnDay === today) return;
        const days = Math.round((Date.parse(today + 'T00:00:00Z') - Date.parse(lastBackupDay + 'T00:00:00Z')) / 86400000);
        if (!(days >= 2)) return;
        staleWarnDay = today;
        await deliver(textsFor(language()).backupStale(days, lastBackupDay), 'system');
    }

    // Once a day at backupAt (panel time zone). A failure is retried after 30 minutes, three times a day at most.
    async function checkBackup() {
        const at = clockMinutes(settings.backupAt);
        if (at === null || !makeBackup) return;
        const local = localParts(now(), timeZone());
        if (local.minutes >= at && lastBackupDay && lastBackupDay !== local.day) await warnStaleBackup(local.day);
        if (local.minutes < at || lastBackupDay === local.day) return;
        if (backupFail.day === local.day && (backupFail.n >= 3 || now() - backupFail.at < 30 * 60000)) return;
        const result = await sendBackupNow();
        if (result.ok) {
            lastBackupDay = local.day;
            backupFail = { day: null, n: 0, at: 0 };
            saveState();
            return;
        }
        backupFail = { day: local.day, n: backupFail.day === local.day ? backupFail.n + 1 : 1, at: now() };
        if (backupFail.n === 3 && settings.system) await deliver(textsFor(language()).backupFailed(scrub(String(result.error || ''), settings.botToken).slice(0, 200)), 'system');
    }

    function backupStatus() {
        return { enabled: Boolean(settings.sendBackup), at: settings.backupAt || null, lastAt: lastBackupAt, error: backupError };
    }

    async function sendBackupFailed(reason) {
        if (!settings.system) return;
        await deliver(textsFor(language()).backupFailed(scrub(String(reason || ''), settings.botToken).slice(0, 200)), 'system');
    }

    // Once a day at most while the disk stays almost full.
    let diskWarnAt = 0;
    async function sendDiskLow(sys) {
        if (!settings.system || !sys || !sys.disk || now() - diskWarnAt < 86400000) return;
        diskWarnAt = now();
        await deliver(textsFor(language()).diskLow(sys.disk.freePercent, Math.round(sys.disk.freeBytes / 1073741824 * 10) / 10), 'system');
    }

    // game: { name, url, expires } (expires is text or null)
    async function sendFreeGame(game) {
        if (!settings.freeGames) return;
        await deliver(textsFor(language()).freeGame(game), 'system');
    }

    async function sendAccountLimit(snap, hours) {
        if (!settings.goals) return;
        await deliver(textsFor(language()).accountLimit(name(snap), hours), 'goals');
    }

    // One pass: problems, finished farming, then the summary when it is due. Never throws.
    async function tick() {
        if (busy) return;
        busy = true;
        try {
            const snapshots = getAccounts();
            if (settings.problems && !(await checkProblems(snapshots))) return;
            if (settings.farmDone && !(await checkFarmDone(snapshots))) return;
            if (settings.tokenExpiry && !(await checkTokenExpiry())) return;
            await checkSummary(snapshots);
            if (settings.sendBackup) await checkBackup();
        } catch (err) {
            log.warn('Telegram notifications: unexpected error (' + scrub(err && err.message, '') + ').');
        } finally {
            busy = false;
        }
    }

    async function sendStartup(count) {
        if (!settings.startup) return;
        await deliver(textsFor(language()).started(count, version), 'system');
    }

    async function sendTest() {
        const t = textsFor(language());
        const text = withLink(t.test, settings, t);
        if (channels) channels.send('test', text).catch(() => {});
        return send(text);
    }

    function start() {
        first = timers.setTimeout(() => { tick(); }, FIRST_TICK_MS);
        interval = timers.setInterval(() => { tick(); }, TICK_MS);
        if (first && first.unref) first.unref();
        if (interval && interval.unref) interval.unref();
    }

    function stop() {
        if (first) timers.clearTimeout(first);
        if (interval) timers.clearInterval(interval);
        first = null;
        interval = null;
    }

    return { start, stop, tick, sendStartup, sendTest, sendGoalReached, sendAccountLimit, sendBackupFailed, sendBackupFile, sendBackupNow, backupStatus, sendDiskLow, sendFreeGame, summaryText };
}

module.exports = { sendServiceFailed, TOKEN_THRESHOLDS, createTelegram, createNotifier, createR4rReporter, formatR4rReport, scrub, clockMinutes, localParts, MAX_MESSAGES_PER_HOUR };
