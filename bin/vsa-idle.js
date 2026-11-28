#!/usr/bin/env node
/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const path = require('path');
const { dataDir } = require('../src/paths');
const { createStore } = require('../src/store');
const { loadConfig, applyEnv } = require('../src/config');
const { updateIdleSettings, updateFarmSettings, updatePersona, updateUi, updateAccountSettings } = require('../src/settings');
const { effective, changes } = require('../src/account-settings');
const { createLogger, createRing } = require('../src/log');
const pkg = require('../package.json');
const { tokenExpiry } = require('../src/jwt');
const { maskLogin } = require('../src/privacy');
const { promptLine, promptHidden } = require('../src/prompt');

const USAGE = [
    'vsa-idle - privacy-first Steam game idler for headless servers',
    '',
    'Usage: vsa-idle <command> [options]',
    '',
    'Commands:',
    '  login [ACCOUNT] [--guard-file FILE]',
    '                     sign in once and save a login token (the password is NOT stored);',
    '                     with --guard-file the Steam Guard code is made from the file',
    '  login-all --passwords-file FILE --guard-file FILE [--only A,B] [--delay S] [--force]',
    '                     sign in many accounts from the R4R bot\'s password and Guard files (nothing is stored but the login tokens)',
    '  login-qr           sign in by scanning a QR code with the Steam mobile app (nothing is typed)',
    '  run [--dry-run]    idle games for all saved accounts (--dry-run: connect, show the plan, exit)',
    '  farm-check ACCOUNT [--save-html FILE]',
    '                     read the card drops of one account and print what was found (plays nothing)',
    '  web-token [--new]  print the access token of the web panel (--new replaces it)',
    '  web-password [--remove]',
    '  notify-test                  send one test message to your Telegram bot (needs notify.telegram in config.json)',
    '  notify-backup                make one encrypted backup, send it to your Telegram bot and delete it from this machine',
    '                     set a user name and password for the web panel instead of the token',
    '  free-games                   print the games that are 100% off on the Steam store right now (reads one public page)',
    '  backup [--out FILE]          one encrypted file with logins, settings and the Rep4Rep data (asks for a password)',
    '  backup-verify FILE           check that a backup file opens with its password and list what is inside (writes nothing)',
    '  restore FILE [--yes]         put a backup back (stop the service first; old files are kept as *.before-restore)',
    '  notify-failure               send the "service stopped" message (used by the systemd OnFailure unit)',
    '  status             show saved accounts, token expiry and rotation state',
    '  doctor [--offline] check the setup: Node, files, config, logins, Steam and picture servers',
    '  module list|enable|disable NAME',
    '                     turn a bundled panel module on or off (r4r or twofa, for example: module enable twofa)',
    '  logout ACCOUNT     delete the saved login token of an account',
    '  purge --yes        delete every file vsa-idle created (tokens and state)',
    '  help               show this help',
    '',
    'Files live in: ' + dataDir()
].join('\n');

const EXIT_NEEDS_LOGIN = 78;

function fail(message, code = 1) {
    console.error('[ERROR] ' + message);
    process.exit(code);
}

// Sign in without typing anything: scan the QR code with the Steam mobile app and approve.
async function cmdLoginQr(args, store) {
    if (args.length) fail('Usage: vsa-idle login-qr', 2);
    const { qrLogin, createRealSession, renderQr } = require('../src/qr-login');

    console.log('Starting a QR login. Open the Steam mobile app, tap the shield (Steam Guard), then "Sign in with QR code", and scan the code below.');
    console.log('Nothing is typed here: no password and no Steam Guard code.\n');

    const { accountName, refreshToken } = await qrLogin({
        createSession: createRealSession,
        onChallenge: (url) => {
            if (!renderQr(url)) console.log('\n(The QR library is not installed: run "npm install" and try again. The address above is the code\'s content.)');
            console.log('\nWaiting for you to approve in the app (about 3 minutes)...');
        },
        onScanned: () => console.log('Scanned. Approve the login in the app.')
    });

    store.setToken(accountName, refreshToken);
    console.log('Signed in as ' + maskLogin(accountName) + '. The login token is saved in ' + store.dir + ' (mode 600). No password was stored.');
    console.log('Restart vsa-idle run to start idling with this account.');
}

const LOGIN_ALL_USAGE = 'Usage: vsa-idle login-all --passwords-file FILE --guard-file FILE [--only LOGIN,LOGIN] [--delay SECONDS] [--force]';

// Signs in many accounts from files that already exist on this machine (the R4R bot's steam-passwords.json
// and steam-2fa.json). Passwords and secrets are used for one login each and are not stored or printed.
async function cmdLoginAll(args, store) {
    const { interactiveLogin, enums } = require('../src/steam');
    const guard = require('../src/guard');
    const { readPasswords, planLogins, secretLookup, isRateLimit } = require('../src/login-all');

    let passwordsFile = null;
    let guardFile = null;
    let only = null;
    let delay = 30;
    let force = false;
    for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a === '--passwords-file') passwordsFile = args[++i];
        else if (a === '--guard-file') guardFile = args[++i];
        else if (a === '--only') only = String(args[++i] || '').split(',').map((s) => s.trim()).filter(Boolean);
        else if (a === '--delay') delay = Number(args[++i]);
        else if (a === '--force') force = true;
        else fail('Unknown option ' + a + '. ' + LOGIN_ALL_USAGE, 2);
    }
    if (!passwordsFile || !guardFile) fail(LOGIN_ALL_USAGE, 2);
    if (!Number.isFinite(delay) || delay < 5 || delay > 600) fail('--delay must be between 5 and 600 seconds.', 2);
    if (only && only.length === 0) fail('--only needs at least one login name.', 2);

    let passwords;
    try { passwords = readPasswords(passwordsFile); } catch (err) { fail(err.message, 2); }
    for (const file of [passwordsFile, guardFile]) {
        const warning = guard.permissionWarning(file);
        if (warning) console.error('[WARN] ' + warning.replace('Guard file', 'File'));
    }

    const { todo, skipped } = planLogins({
        logins: [...passwords.keys()],
        only,
        force,
        hasToken: (login) => Boolean(store.getToken(login)),
        hasSecret: secretLookup(guardFile)
    });

    skipped.forEach((s) => console.log(maskLogin(s.login) + ': skipped (' + s.reason + ').'));
    console.log(todo.length + ' account(s) to sign in, ' + delay + ' s between logins. Passwords are not stored.');

    let saved = 0;
    let failed = 0;
    let stoppedEarly = false;

    for (let i = 0; i < todo.length; i++) {
        const login = todo[i];
        const label = maskLogin(login);
        if (i > 0) await new Promise((resolve) => setTimeout(resolve, delay * 1000));
        process.stdout.write(label + ': signing in... ');

        let secret = guard.readSharedSecret(guardFile, login);
        try {
            const token = await interactiveLogin({
                account: login,
                password: passwords.get(login),
                askCode: (domain, wrong) => {
                    if (domain) throw new Error('this account uses e-mail Steam Guard, sign in with "login" instead');
                    if (wrong) throw new Error('Steam rejected the code from the Guard file (check this machine\'s clock and that the file belongs to this account)');
                    return guard.generateCode(secret);
                }
            });
            store.setToken(login, token);
            const exp = tokenExpiry(token);
            console.log('saved' + (exp ? ' (valid until ' + exp.toISOString().slice(0, 10) + ')' : '') + '.');
            saved++;
        } catch (err) {
            failed++;
            console.log('failed (' + (err && err.message ? err.message : 'unknown error') + ').');
            if (isRateLimit(err, enums.EResult)) {
                console.log('Steam asks for a pause. Stopping here: wait about 30 minutes, then run the same command again (accounts that are already signed in are skipped).');
                stoppedEarly = true;
                break;
            }
        } finally {
            secret = null;
        }
    }

    console.log('Done: ' + saved + ' saved, ' + failed + ' failed, ' + skipped.length + ' skipped' + (stoppedEarly ? ', stopped early' : '') + '.');
    process.exit(failed > 0 ? 1 : 0);
}

async function cmdLogin(args, store) {
    const { interactiveLogin } = require('../src/steam');
    const guard = require('../src/guard');

    let guardFile = null;
    const rest = [];
    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--guard-file') {
            guardFile = args[++i];
            if (!guardFile) fail('Usage: vsa-idle login [ACCOUNT] [--guard-file FILE]', 2);
        } else if (args[i].startsWith('--')) {
            fail('Unknown option ' + args[i] + '. Usage: vsa-idle login [ACCOUNT] [--guard-file FILE]', 2);
        } else {
            rest.push(args[i]);
        }
    }
    if (rest.length > 1) fail('Usage: vsa-idle login [ACCOUNT] [--guard-file FILE]', 2);

    const account = rest[0] || await promptLine('Steam login name: ');
    if (!account) fail('A login name is required.', 2);

    // Read the secret once, up front, so a wrong file fails before the password is asked for.
    let sharedSecret = null;
    if (guardFile) {
        try { sharedSecret = guard.readSharedSecret(guardFile, account); } catch (err) { fail(err.message, 2); }
        const warning = guard.permissionWarning(guardFile);
        if (warning) console.error('[WARN] ' + warning);
        try { guard.generateCode(sharedSecret); } catch (err) { fail('Guard file: ' + err.message, 2); }
    }

    const password = await promptHidden('Password (not stored): ');
    if (!password) fail('A password is required.', 2);

    console.log('Signing in...');

    const token = await interactiveLogin({
        account,
        password,
        askCode: (domain, wrong) => {
            // The file only holds the authenticator secret. An e-mail code (domain set) is still typed by hand.
            if (sharedSecret && !domain) {
                if (wrong) throw new Error('Steam rejected the code made from the Guard file. Check that this computer\'s clock is correct and that the file belongs to this account.');
                console.log('Using the Steam Guard code from the Guard file (the secret is not stored).');
                return guard.generateCode(sharedSecret);
            }
            return promptLine(
                (wrong ? 'That code was wrong. ' : '') +
                (domain ? 'Steam Guard code from your email (' + domain + '): ' : 'Steam Guard code from your authenticator app: ')
            );
        }
    });
    sharedSecret = null;

    store.setToken(account, token);

    const exp = tokenExpiry(token);
    console.log('Login saved' + (exp ? ' (valid until ' + exp.toISOString().slice(0, 10) + ')' : '') + '. The password was not stored.');
    process.exit(0);
}

function cmdStatus(store) {
    const accounts = store.listAccounts();
    console.log('Data directory: ' + store.dir);

    try {
        loadConfig(path.join(store.dir, 'config.json'));
        console.log('Config: OK');
    } catch (err) {
        console.log('Config: ' + err.message);
    }

    if (accounts.length === 0) {
        console.log('No saved logins. Run: vsa-idle login');
        return;
    }

    for (const name of accounts) {
        const exp = tokenExpiry(store.getToken(name));
        const state = store.getState(name);
        let line = maskLogin(name) + ': ';

        if (exp) {
            const days = Math.floor((exp.getTime() - Date.now()) / 86400000);
            line += days < 0 ? 'login EXPIRED, run login again' : 'login valid for ' + days + ' more day(s)' + (days < 14 ? ' (renew soon)' : '');
        } else {
            line += 'login saved (expiry unknown)';
        }

        if (state) line += '; batch ' + (state.batchIndex + 1) + ' since ' + new Date(state.rotatedAt).toISOString();
        console.log(line);
    }
}

async function cmdDoctor(args, store) {
    const { runChecks, format } = require('../src/doctor');
    const results = await runChecks({
        store,
        loadConfig,
        configFile: path.join(store.dir, 'config.json'),
        offline: args.includes('--offline')
    });
    console.log(format(results));
    const failed = results.filter((r) => r.status === 'fail').length;
    const warned = results.filter((r) => r.status === 'warn').length;
    console.log('\n' + (failed ? failed + ' problem(s) found.' : 'No problems found.') + (warned ? ' ' + warned + ' warning(s).' : ''));
    process.exit(failed ? 1 : 0);
}

function cmdRun(args, store) {
    const dryRun = args.includes('--dry-run');
    const config = applyEnv(loadConfig(path.join(store.dir, 'config.json')));
    const ring = createRing(200);
    const log = createLogger((line) => { console.log(line); ring.push(line); });
    const saved = store.listAccounts();
    const accounts = (config.accounts || saved).filter((a) => saved.includes(a));

    // With the web panel on, a first account can be added from the panel (Add account), so an empty start is allowed.
    if (accounts.length === 0 && !(config.web.enabled && !dryRun)) {
        fail('No saved logins to use. Run: vsa-idle login', 2);
    }

    const { createClient, enums } = require('../src/steam');
    const { Idler } = require('../src/idler');
    const { fetchBadges } = require('../src/badges');
    const { createStats } = require('../src/stats');

    const active = new Set(accounts);
    const pending = new Set(accounts); // dry run: accounts that have not shown their plan yet
    const idlers = [];

    // Local statistics for the panel and the daily summary (counters only, see src/stats.js). Only collected when the panel or Telegram messages are on.
    const notifyOn = config.notify.telegram.enabled && !dryRun;
    const stats = (config.web.enabled || notifyOn) && !dryRun
        ? createStats({ file: path.join(store.dir, 'stats.json'), timeZone: () => config.ui.timeZone })
        : null;

    // Goal hours (idle a game until N hours, then stop) and active hours. Counters stay on this machine (goals.json).
    const { createGoals } = require('../src/goals');
    const { inWindow } = require('../src/schedule');
    const goals = dryRun ? null : createGoals({ file: path.join(store.dir, 'goals.json') });

    // The config one account really uses: global settings, its own overrides and the games whose goal is reached.
    const effectiveFor = (account) => {
        const own = config.accountSettings[account];
        return effective(config, own, goals && own && own.goals ? goals.completed(maskLogin(account), own.goals) : []);
    };

    // Gives one idler the config that belongs to it and tells it only about the parts that changed.
    const reapply = (idler) => {
        const next = effectiveFor(idler.account);
        const diff = changes(idler.config, next);
        if (diff.persona) idler.setPersona(next.persona);
        if (diff.farm) idler.applyFarm(next.farm);
        if (diff.idle) idler.applySettings(next.idle);
    };

    // Days left on each login token (read from the token itself), cached for a minute.
    let expiryCache = { at: 0, list: [] };
    const expiries = () => {
        if (Date.now() - expiryCache.at < 60000) return expiryCache.list;
        const list = [];
        for (const idler of idlers) {
            if (idler.stopped || idler.status === 'needs-login') continue;
            let token = null;
            try { token = store.getToken(idler.account); } catch (err) { /* unreadable: skip */ }
            const exp = token ? tokenExpiry(token) : null;
            if (exp) list.push({ account: idler.label, name: idler.personaName || idler.label, daysLeft: (exp.getTime() - Date.now()) / 86400000 });
        }
        expiryCache = { at: Date.now(), list };
        return list;
    };

    let notifier = null;

    const stopAll = (code) => {
        if (notifier) notifier.stop();
        if (stats) stats.save();
        if (goals) goals.save();
        idlers.forEach((i) => i.stop());
        setTimeout(() => process.exit(code), 500);
    };

    // One idler for one saved login. Also used to start an account that is added while the program runs.
    const makeIdler = (account) => new Idler({
        account,
        client: createClient(),
        enums,
        config: effectiveFor(account),
        store,
        log,
        dryRun,
        fetchBadges,
        getToken: () => store.getToken(account),
        onPlanned: (name) => {
            pending.delete(name);
            if (dryRun && pending.size === 0) stopAll(0);
        },
        onNeedsLogin: (name) => {
            active.delete(name);
            pending.delete(name);
            if (active.size === 0 && !webAdds) stopAll(EXIT_NEEDS_LOGIN);
            else if (dryRun && pending.size === 0) stopAll(0);
        }
    });

    // With the panel on, the program keeps running even when every login has expired, so a new login
    // can be added from the panel (Add account). Without the panel it still stops, as before.
    const webAdds = config.web.enabled && !dryRun;

    for (const account of accounts) idlers.push(makeIdler(account));

    // Called by the panel after a QR sign-in saved a token. A new account is started at once; an account
    // that is already running keeps running and uses the new token the next time it signs in; an account
    // that had stopped because its login expired is replaced by a fresh one.
    const addAccount = (account) => {
        const index = idlers.findIndex((i) => i.account === account);
        if (index >= 0 && idlers[index].status !== 'needs-login') {
            return { added: false, note: 'renewed' };
        }
        const idler = makeIdler(account);
        if (index >= 0) idlers[index] = idler; else idlers.push(idler);
        active.add(account);
        log.info(maskLogin(account) + ': added from the web panel');
        idler.start();
        const listed = config.accounts === null || config.accounts === undefined || config.accounts.includes(account);
        return { added: true, note: listed ? '' : 'not-listed' };
    };

    // Once a minute: active hours (pause outside them), goal hours (count, stop finished games, tell Telegram).
    // Idling that was paused by hand is never resumed by the schedule.
    // Automatic backup, free offers on the Steam store and the disk check (all off or local; see README).
    const { createAutoBackup } = require('../src/autobackup');
    const { createFreeGames } = require('../src/freegames');
    const { readSystem, diskIsLow } = require('../src/sysmon');
    const autoBackup = dryRun ? null : createAutoBackup({ settings: config.backup, dirs: () => backupDirs(store), defaultDir: path.join(store.dir, 'backups'), timeZone: () => config.ui.timeZone, log });
    const freeGames = dryRun ? null : createFreeGames({ settings: config.freeGames, file: path.join(store.dir, 'freegames.json'), log, onNew: (game) => (notifier ? notifier.sendFreeGame(game) : null) });
    let diskCheckedAt = 0;

    const minuteTick = () => {
        for (const idler of idlers.slice()) {
            const own = config.accountSettings[idler.account] || {};
            const window = own.activeHours === undefined ? config.idle.activeHours : own.activeHours;
            const open = inWindow(window, Date.now(), config.ui.timeZone);

            // Hour limit for the whole account: counted while it is online and playing, then it stops (stays signed in).
            let limitReached = false;
            if (goals && own.stopAfterHours) {
                const snapNow = idler.snapshot();
                const whole = { '*': own.stopAfterHours };
                if (snapNow.status === 'online' && snapNow.playing.length) goals.add(snapNow.account, whole, ['*'], 1);
                limitReached = goals.played(snapNow.account, '*') >= own.stopAfterHours * 60;
                if (goals.takeNewlyCompleted(snapNow.account, whole).length) {
                    log.info(idler.who + ': hour limit of ' + own.stopAfterHours + ' h reached, the account is stopped.');
                    if (notifier) notifier.sendAccountLimit(snapNow, own.stopAfterHours).catch(() => {});
                }
            }
            if (limitReached) idler.pause('limit');
            else if (idler.paused && idler.pausedBy === 'limit') idler.resume();

            if (limitReached) { /* the limit outranks the active hours */ }
            else if (!open && !idler.paused) idler.pause('schedule');
            else if (open && idler.paused && idler.pausedBy === 'schedule') idler.resume();

            if (goals && own.goals) {
                const snap = idler.snapshot();
                if (snap.status === 'online' && snap.playing.length) goals.add(snap.account, own.goals, snap.playing, 1);
                const fresh = goals.takeNewlyCompleted(snap.account, own.goals);
                if (fresh.length || JSON.stringify(idler.config.idle.excludeApps) !== JSON.stringify(effectiveFor(idler.account).idle.excludeApps)) reapply(idler);
                if (notifier) {
                    let names = [];
                    try { names = idler.library(); } catch (err) { /* names are optional */ }
                    fresh.forEach((appid) => {
                        const game = (names.find((g) => g.appid === appid) || {}).name || ('app ' + appid);
                        log.info(idler.who + ': goal reached for app ' + appid + ' (' + own.goals[String(appid)] + ' h), no longer idled on this account.');
                        notifier.sendGoalReached(snap, game, own.goals[String(appid)]).catch(() => {});
                    });
                } else {
                    fresh.forEach((appid) => log.info(idler.who + ': goal reached for app ' + appid + ' (' + own.goals[String(appid)] + ' h), no longer idled on this account.'));
                }
            }
        }
        if (goals) goals.save();

        // With "notify.telegram.sendBackup" the backup is made, sent and deleted once a day by the notifier instead.
        if (autoBackup && !config.notify.telegram.sendBackup) {
            const made = autoBackup.tick();
            if (made && !made.ok && notifier) notifier.sendBackupFailed(made.error).catch(() => {});
        }
        if (freeGames) freeGames.check().catch(() => {});
        if (notifier && Date.now() - diskCheckedAt > 600000) {
            diskCheckedAt = Date.now();
            const sys = readSystem(store.dir);
            if (diskIsLow(sys)) notifier.sendDiskLow(sys).catch(() => {});
        }
    };
    if (!dryRun) {
        minuteTick();
        setInterval(minuteTick, 60000).unref();
    }

    if (stats) {
        const sample = () => idlers.forEach((i) => {
            const s = i.snapshot();
            stats.record(s.account, s.status === 'online', s.playingCount, 1);
        });
        setInterval(sample, 60000).unref();
        setInterval(() => stats.save(), 300000).unref();
    }

    // Removes an account completely: stops it, deletes its saved login and its settings and goal counters.
    // The panel passes the masked name as well, so a stale page cannot remove a different account.
    const removeAccount = (id, label) => {
        const idler = idlers[id];
        if (!idler || idler.label !== label) throw new Error('Invalid config: no such account (the page may be out of date, reload it).');
        idler.stop();
        idlers.splice(id, 1);
        active.delete(idler.account);
        pending.delete(idler.account);
        store.removeToken(idler.account);
        if (goals) { goals.forget(idler.label); goals.save(); }
        if (config.accountSettings[idler.account]) {
            const keys = {};
            Object.keys(config.accountSettings[idler.account]).forEach((k) => { keys[k] = null; });
            try { updateAccountSettings(path.join(store.dir, 'config.json'), idler.account, keys); } catch (err) { /* settings stay, harmless */ }
            delete config.accountSettings[idler.account];
        }
        expiryCache = { at: 0, list: [] };
        log.info(idler.who + ': removed from the web panel (saved login deleted from this machine)');
        return true;
    };

    if (config.web.enabled && !dryRun) startPanel({ config, store, log, ring, idlers, stats, addAccount, removeAccount, reapply, goals, expiries, autoBackup, freeGames, getNotifier: () => notifier, afterChange: minuteTick });

    if (accounts.length === 0) log.info('no saved logins yet: open the web panel and use "Add account"');
    else log.info('starting ' + accounts.length + ' account(s)' + (dryRun ? ' (dry run)' : '') + ': ' + accounts.map(maskLogin).join(', '));
    idlers.forEach((i) => i.start());

    // Optional Telegram messages to your own bot (off by default, see the README).
    if (notifyOn) {
        const { createTelegram, createNotifier } = require('../src/notify');
        const tg = config.notify.telegram;
        const telegram = createTelegram({ botToken: tg.botToken, chatId: tg.chatId });
        notifier = createNotifier({
            settings: tg,
            send: telegram.send,
            sendFile: telegram.sendFile,
            makeBackup: autoBackup && config.backup.password ? () => autoBackup.run() : null,
            discardBackup: autoBackup ? (file) => autoBackup.discard(file) : null,
            backupPassphrase: () => config.backup.password,
            getAccounts: () => idlers.map((i) => i.snapshot()),
            getStats: () => stats,
            getExpiries: expiries,
            timeZone: () => config.ui.timeZone,
            language: () => config.ui.language,
            stateFile: path.join(store.dir, 'notify-state.json'),
            log,
            version: pkg.version
        });
        log.info('Telegram messages are on (' + [tg.problems ? 'problems' : null, tg.dailySummary ? 'daily summary at ' + tg.dailySummary : null].filter(Boolean).join(', ') + '). Only masked account names, counts and hours are sent.' + (tg.sendBackup ? ' An encrypted backup is sent at ' + tg.backupAt + ' every day and deleted from this machine right after.' : ''));
        notifier.start();
        notifier.sendStartup(accounts.length).catch(() => {});
    }

    process.on('SIGINT', () => stopAll(0));
    process.on('SIGTERM', () => stopAll(0));

    if (dryRun) setTimeout(() => stopAll(1), 120000).unref();
}

// Reads the card drops once and prints a summary. Used to check that the badge
// page can be read before turning farming on. Plays nothing; only app IDs are
// printed. --save-html writes the raw first page (mode 600) so the parsing can
// be checked; it can contain your profile name, do not share it unredacted.
function cmdFarmCheck(args, store) {
    let account = null;
    let saveFile = null;

    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--save-html') {
            saveFile = args[++i];
            if (!saveFile) fail('--save-html needs a file name.', 2);
        } else if (!account && !args[i].startsWith('--')) {
            account = args[i];
        } else {
            fail('Usage: vsa-idle farm-check ACCOUNT [--save-html FILE]', 2);
        }
    }

    if (!account) fail('Usage: vsa-idle farm-check ACCOUNT [--save-html FILE]', 2);

    const token = store.getToken(account);
    if (!token) fail('No saved login for that account. Run: vsa-idle login', 2);

    const fs = require('fs');
    const { createClient, enums } = require('../src/steam');
    const { fetchBadges } = require('../src/badges');
    const { planFarm, totalDrops } = require('../src/farm');
    const client = createClient();
    const label = maskLogin(account);
    let firstPage = null;
    let owned = null;
    let done = false;

    const finish = (code) => {
        if (done) return;
        done = true;
        try { client.logOff(); } catch (e) { /* not connected */ }
        setTimeout(() => process.exit(code), 300);
    };

    client.on('loggedOn', () => client.setPersona(enums.EPersonaState.Invisible));
    client.on('ownershipCached', () => { owned = client.getOwnedApps(); });
    client.on('error', (err) => {
        console.error('[ERROR] ' + label + ': ' + (err && err.message ? err.message : 'connection error'));
        finish(1);
    });

    client.on('webSession', async (sessionId, cookies) => {
        if (done) return;
        try {
            const result = await fetchBadges({
                steamId: String(client.steamID.getSteamID64()),
                cookies,
                onPage: (page, html) => { if (page === 1) firstPage = html; }
            });

            if (saveFile && firstPage !== null) {
                fs.writeFileSync(saveFile, firstPage, { mode: 0o600 });
                console.log('Saved the raw first badge page to ' + saveFile + ' (private, may contain your profile name).');
            }

            const withDrops = result.badges.filter((b) => b.dropsRemaining > 0);
            console.log(label + ': read ' + result.pages + ' page(s), ' + result.rows + ' game row(s).');
            console.log(label + ': ' + withDrops.length + ' game(s) with card drops left, ' + totalDrops(result.badges) + ' drops in total.');

            if (result.rows === 0) {
                console.log('No game rows were found. Either the library is empty, the profile is private, or Steam changed the page. Re-run with --save-html and check the file.');
                finish(3);
                return;
            }

            const plan = planFarm(result.badges, { owned, simultaneous: 32 });
            console.log('Would play now (app IDs): ' + (plan.length ? plan.join(', ') : 'nothing'));
            finish(0);
        } catch (err) {
            console.error('[ERROR] ' + label + ': ' + (err && err.code === 'SESSION'
                ? 'Steam did not accept the web session.'
                : err && err.message ? err.message : 'could not read the badge page'));
            finish(1);
        }
    });

    console.log('Connecting as ' + label + '...');
    client.logOn({ refreshToken: token });
    setTimeout(() => { console.error('[ERROR] Timed out after 90 s.'); finish(1); }, 90000).unref();
}

// Starts the web panel next to the idlers. A panel that cannot start (port in
// use, bad address) is reported but does not stop the idling.
function startPanel({ config, store, log, ring, idlers, stats, addAccount, removeAccount, reapply, goals, expiries, autoBackup, freeGames, getNotifier, afterChange }) {
    const { createWebServer, isLoopbackHost } = require('../src/web/server');
    const { createArtwork } = require('../src/artwork');
    const { createAvatars } = require('../src/avatars');
    const startedAt = Date.now();
    const artwork = config.web.artwork ? createArtwork({ dir: path.join(store.dir, 'artwork'), log }) : null;
    const avatars = config.web.artwork ? createAvatars({ dir: path.join(store.dir, 'artwork'), log }) : null;

    // Sign-in for the panel: a user name and password if you set them (web-password), otherwise the access token.
    // The token is new for every start unless web.rotateToken is false.
    const webAuth = store.getWebAuth();
    const token = store.getWebToken({ rotate: !webAuth && config.web.rotateToken });

    const { loadModules } = require('../src/web/modules');
    const loaded = loadModules(config.modules, {
        log,
        dataDir: store.dir,
        // login -> public Steam profile name, for the accounts of this process that Steam has already named
        profileNames: () => new Map(idlers.filter((idler) => idler.personaName).map((idler) => [idler.account, idler.personaName]))
    });

    // Sign in by QR code from the panel: the page only gets the picture (as squares), the progress and a masked name.
    const { createQrFlow, createRealSession } = require('../src/qr-login');
    const qr = createQrFlow({
        createSession: createRealSession,
        maskName: maskLogin,
        onSignedIn: ({ accountName, refreshToken }) => {
            store.setToken(accountName, refreshToken);
            log.info(maskLogin(accountName) + ': signed in by QR code from the web panel (token saved, no password stored)');
            return addAccount(accountName);
        }
    });

    // Whole days left on each login, by masked name (for the panel).
    const loginDays = () => new Map(expiries().map((e) => [e.account, Math.floor(e.daysLeft)]));

    const controller = {
        qrStart: () => qr.start(),
        qrState: () => qr.state(),
        qrCancel: () => qr.cancel(),
        snapshot: () => {
            const days = loginDays();
            return {
                version: pkg.version,
                startedAt,
                accounts: idlers.map((idler, id) => Object.assign({ id, loginDaysLeft: days.has(idler.label) ? days.get(idler.label) : null, group: (config.accountSettings[idler.account] || {}).group || null, note: (config.accountSettings[idler.account] || {}).note || null }, idler.snapshot()))
            };
        },
        removeAccount: (id, label) => removeAccount(id, label),
        pause: (id) => (idlers[id] ? idlers[id].pause() : null),
        resume: (id) => (idlers[id] ? idlers[id].resume() : null),
        logs: () => ring.lines(),
        library: (id) => (idlers[id] ? idlers[id].library() : null),
        art: artwork ? (appid) => artwork.get(appid) : null,
        avatar: avatars ? (id) => (idlers[id] && idlers[id].avatarHash ? avatars.get(idlers[id].avatarHash) : null) : null,
        // One backup now, sent to your Telegram conversation and deleted from this machine (the panel's button).
        sendBackupNow: async () => {
            const n = getNotifier();
            if (!n) throw new Error('Telegram is not set up (see the README, "Telegram messages").');
            if (!config.backup.password) throw new Error('Set "backup.password" in config.json first: the backup file is encrypted with it.');
            const result = await n.sendBackupNow();
            if (!result.ok) throw new Error(result.error);
            return { ok: true };
        },
        // Load of this machine, the automatic backup and the free offers, for the panel's Stats page.
        system: () => ({
            system: require('../src/sysmon').readSystem(store.dir),
            backup: autoBackup ? Object.assign(autoBackup.status(), { telegram: getNotifier() ? getNotifier().backupStatus() : null }) : null,
            freeGames: freeGames ? freeGames.view() : null
        }),
        stats: (days) => {
            const summary = stats ? stats.summary(days) : { days: [], accounts: [] };
            // Counters are stored under the masked login; the panel shows the Steam profile name when it is known.
            const names = new Map(idlers.map((idler) => [idler.label, idler.personaName]));
            return Object.assign({}, summary, { accounts: summary.accounts.map((a) => Object.assign({}, a, { name: names.get(a.account) || a.account })) });
        },
        settings: () => ({
            ui: config.ui,
            persona: config.persona,
            artwork: Boolean(artwork),
            idle: config.idle,
            farm: { enabled: config.farm.enabled, simultaneous: config.farm.simultaneous, recheckMinutes: config.farm.recheckMinutes }
        }),
        updateUi: (patch) => {
            const ui = updateUi(path.join(store.dir, 'config.json'), patch);
            config.ui = ui;
            log.info('panel language / time zone changed from the web panel: ' + ui.language + ', ' + ui.timeZone);
            return ui;
        },
        // Per-account overrides, shown in the panel's Settings page. Accounts are addressed by their position.
        accountSettings: () => idlers.map((idler, id) => ({ id, account: idler.label, name: idler.personaName || idler.label, avatar: idler.avatarHash ? idler.avatarHash.slice(0, 12) : null, override: config.accountSettings[idler.account] || {}, progress: goals ? goals.progress(idler.label, (config.accountSettings[idler.account] || {}).goals) : [], accountPlayedHours: goals ? Math.round(goals.played(idler.label, '*') / 6) / 10 : 0 })),
        updateAccountSettings: (id, patch) => {
            if (!idlers[id]) throw new Error('Invalid config: no such account.');
            const login = idlers[id].account;
            const saved = updateAccountSettings(path.join(store.dir, 'config.json'), login, patch);
            if (Object.keys(saved).length) config.accountSettings[login] = saved; else delete config.accountSettings[login];
            // removing the hour limit starts the count from zero the next time one is set
            if (patch && patch.stopAfterHours === null && goals) { goals.reset(idlers[id].label, '*'); goals.save(); }
            reapply(idlers[id]);
            afterChange();
            log.info(idlers[id].who + ': account settings changed from the web panel');
            return saved;
        },
        setPersona: (persona) => {
            const saved = updatePersona(path.join(store.dir, 'config.json'), persona);
            config.persona = saved;
            idlers.forEach(reapply);
            log.info('Steam status changed from the web panel: ' + saved);
            return saved;
        },
        updateFarm: (patch) => {
            const farm = updateFarmSettings(path.join(store.dir, 'config.json'), patch);
            config.farm = farm;
            idlers.forEach(reapply);
            log.info('card farming changed from the web panel: ' + (farm.enabled ? 'on' : 'off') + ', up to ' + farm.simultaneous + ' game(s), drops checked every ' + farm.recheckMinutes + ' min');
            return farm;
        },
        updateSettings: (patch) => {
            const idle = updateIdleSettings(path.join(store.dir, 'config.json'), patch);
            config.idle = idle;
            idlers.forEach(reapply);
            afterChange();
            log.info('settings changed from the web panel: ' + idle.mode + ', ' +
                (idle.mode === 'selected' ? idle.selectedApps.length + ' game(s), ' : '') +
                'batch of ' + idle.batchSize + ', rotation every ' + idle.rotateHours + ' h');
            return idle;
        }
    };

    const panel = createWebServer({
        controller,
        token,
        auth: webAuth,
        modules: loaded.modules,
        host: config.web.host,
        port: config.web.port,
        allowedHosts: config.web.allowedHosts,
        secureCookie: config.web.secureCookie,
        iconDir: store.dir,
        log
    });

    if (!isLoopbackHost(config.web.host)) {
        log.warn('web panel: "' + config.web.host + '" is not a loopback address. The panel speaks plain HTTP; put TLS in front of it or use an SSH tunnel instead.');
    }

    panel.listen().then((addr) => {
        const shown = addr.family === 'IPv6' ? '[' + addr.address + ']' : addr.address;
        log.info('web panel: http://' + shown + ':' + addr.port + '/ (' + (webAuth ? 'sign in as ' + webAuth.username : 'access token: vsa-idle web-token') + ')');
        // The token goes to this terminal only, never into the log that the panel shows, and not into a pipe or a service journal.
        if (!webAuth && process.stdout.isTTY) console.log('Access token for this run: ' + token);
    }).catch((err) => {
        log.error('web panel could not start (' + (err && err.code ? err.code : err.message) + '). Idling continues without it.');
    });

    process.on('exit', () => { try { panel.server.close(); } catch (e) { /* already closed */ } });
}

async function cmdWebPassword(args, store) {
    const { checkUsername, checkPassword } = require('../src/web/auth');
    const unknown = args.filter((a) => a !== '--remove');
    if (unknown.length) fail('Usage: vsa-idle web-password [--remove]', 2);

    if (args.includes('--remove')) {
        console.log(store.clearWebAuth() ? 'The panel user name and password were removed. The panel uses the access token again.' : 'No panel user name and password were set.');
        return;
    }

    const current = store.getWebAuth();
    const username = await promptLine('Panel user name' + (current ? ' [' + current.username + ']' : '') + ': ') || (current && current.username);
    try { checkUsername(username); } catch (err) { fail(err.message, 2); }

    const password = await promptHidden('Panel password (this is NOT your Steam password): ');
    try { checkPassword(password); } catch (err) { fail(err.message, 2); }
    const again = await promptHidden('Repeat the password: ');
    if (again !== password) fail('The two passwords are not the same.', 2);

    store.setWebAuth(username, password);
    console.log('Saved (as a salted hash). Restart vsa-idle; the panel then asks for this user name and password instead of the token.');
}

function cmdWebToken(args, store) {
    const rotate = args.includes('--new');
    const unknown = args.filter((a) => a !== '--new');
    if (unknown.length) fail('Usage: vsa-idle web-token [--new]', 2);

    console.log(store.getWebToken({ rotate }));
    if (rotate) console.error('A new token was created. Restart vsa-idle so the panel uses it; old browser sessions stay valid until the restart.');
}

function cmdLogout(args, store) {
    if (!args[0]) fail('Usage: vsa-idle logout ACCOUNT', 2);
    const removed = store.removeToken(args[0]);
    console.log(removed
        ? 'Saved login removed from this machine. To end the session on Steam\'s side, use "Sign out of all other devices" in Steam account settings.'
        : 'No saved login for that account.');
}

function cmdModule(args, store) {
    const bundled = require('../src/bundled-modules');
    const [action, name] = args;

    if (action === 'list' || action === undefined) {
        for (const n of bundled.names()) {
            console.log(n.padEnd(8) + (bundled.isEnabled(path.join(store.dir, 'config.json'), n) ? 'enabled' : 'disabled') + '  ' + bundled.folderOf(n));
        }
        return;
    }

    if ((action !== 'enable' && action !== 'disable') || !name) fail('Usage: vsa-idle module list | enable NAME | disable NAME  (NAME: ' + bundled.names().join(', ') + ')', 2);

    try {
        const result = bundled.setBundled(path.join(store.dir, 'config.json'), name, action === 'enable');
        console.log(name + ': ' + (result.changed ? (action === 'enable' ? 'enabled' : 'disabled') : 'already ' + action + 'd') + '. Restart "run" for the change to apply.');
    } catch (err) {
        fail(err.message);
    }
}

async function cmdNotifyTest(args, store) {
    if (args.length) fail('Usage: vsa-idle notify-test', 2);
    const config = loadConfig(path.join(store.dir, 'config.json'));
    const tg = config.notify.telegram;
    if (!tg.botToken || !tg.chatId) fail('Set "notify.telegram.botToken" and "notify.telegram.chatId" in config.json first (see the README).', 2);

    const { createTelegram, createNotifier } = require('../src/notify');
    const notifier = createNotifier({
        settings: tg, send: createTelegram({ botToken: tg.botToken, chatId: tg.chatId }).send,
        getAccounts: () => [], language: () => config.ui.language
    });
    const result = await notifier.sendTest();
    if (result.ok) console.log('Sent. Check your Telegram conversation with the bot.');
    else fail('Not sent: ' + result.error + '\nCheck the token, and that you pressed Start in the conversation with your bot.');
}

// Makes one encrypted backup, sends it to your own Telegram bot and deletes it from this machine (the same as the panel button).
async function cmdNotifyBackup(args, store) {
    if (args.length) fail('Usage: vsa-idle notify-backup', 2);
    const config = loadConfig(path.join(store.dir, 'config.json'));
    const tg = config.notify.telegram;
    if (!tg.botToken || !tg.chatId) fail('Set "notify.telegram.botToken" and "notify.telegram.chatId" in config.json first (see the README).', 2);
    if (!config.backup.password) fail('Set "backup.password" in config.json first: the backup file is encrypted with it.', 2);
    const { createAutoBackup } = require('../src/autobackup');
    const auto = createAutoBackup({ settings: config.backup, dirs: () => backupDirs(store), defaultDir: path.join(store.dir, 'backups'), timeZone: () => config.ui.timeZone });
    const { createTelegram, createNotifier } = require('../src/notify');
    const telegram = createTelegram({ botToken: tg.botToken, chatId: tg.chatId });
    const notifier = createNotifier({
        settings: tg, send: telegram.send, sendFile: telegram.sendFile,
        makeBackup: () => auto.run(), discardBackup: (file) => auto.discard(file), backupPassphrase: () => config.backup.password,
        getAccounts: () => [], language: () => config.ui.language
    });
    const result = await notifier.sendBackupNow();
    if (result.ok) console.log('Sent. Check your Telegram conversation with the bot; the file was deleted from this machine.');
    else fail('Not sent: ' + result.error);
}

async function cmdNotifyFailure(args, store) {
    if (args.length) fail('Usage: vsa-idle notify-failure', 2);
    let config;
    try { config = loadConfig(path.join(store.dir, 'config.json')); } catch (err) { fail('Config: ' + err.message); }
    const { sendServiceFailed } = require('../src/notify');
    const result = await sendServiceFailed({ settings: config.notify.telegram, language: config.ui.language });
    if (result === null) { console.log('Telegram messages are off (or "problems" is off): nothing sent.'); return; }
    if (result.ok) console.log('Sent.');
    else fail('Not sent: ' + result.error);
}

function backupDirs(store) {
    // The Rep4Rep secrets live next to the vsa-idle folder (~/.config/r4r); its profile database and settings live in the app folder.
    return { vsa: store.dir, r4rConfig: path.join(path.dirname(store.dir), 'r4r'), r4rApp: path.join(__dirname, '..', 'r4r') };
}

// Prints the 100% off offers of the Steam store once (checks that the page can be read; sends nothing anywhere).
async function cmdFreeGames(args, store) {
    if (args.length) fail('Usage: vsa-idle free-games', 2);
    const { fetchSpecials } = require('../src/freegames');
    let config;
    try { config = loadConfig(path.join(store.dir, 'config.json')); } catch (err) { fail('Config: ' + err.message); }
    const result = await fetchSpecials({ country: config.freeGames.country });
    if (!result.ok) fail('Could not read the offers: ' + result.error, 1);
    if (result.games.length === 0) { console.log('No game is 100% off right now.'); return; }
    result.games.forEach((g) => console.log(g.name + '  ' + g.url + (g.expires ? '  until ' + g.expires : '')));
}

async function cmdBackup(args, store) {
    const fs = require('fs');
    const backup = require('../src/backup');
    let out = null;
    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--out') { out = args[++i]; if (!out) fail('--out needs a file name.', 2); } else fail('Usage: vsa-idle backup [--out FILE]', 2);
    }
    if (!out) {
        const d = new Date();
        const p2 = (n) => String(n).padStart(2, '0');
        out = 'vsa-backup-' + d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '-' + p2(d.getHours()) + p2(d.getMinutes()) + '.vsabak';
    }

    const found = backup.collect(backupDirs(store));
    if (found.length === 0) fail('Nothing to back up was found in ' + store.dir + '.', 2);
    const count = (tag) => found.filter((f) => f.path.startsWith(tag + '/')).length;
    console.log('Backing up: ' + count('vsa') + ' file(s) of vsa-idle, ' + count('r4r-config') + ' of the Rep4Rep secrets, ' + count('r4r-app') + ' of the Rep4Rep bot.');

    const password = await promptHidden('Backup password (at least ' + backup.MIN_PASSWORD + ' characters, you need it to restore): ');
    try { backup.seal([{ path: found[0].path, data: Buffer.alloc(0) }], password); } catch (err) { fail(err.message, 2); }
    if (await promptHidden('Repeat the password: ') !== password) fail('The two passwords are not the same.', 2);

    let file;
    try {
        file = backup.seal(found.map((f) => ({ path: f.path, data: fs.readFileSync(f.abs) })), password);
    } catch (err) { fail(err.message); }
    try { fs.writeFileSync(out, file, { flag: 'wx', mode: 0o600 }); } catch (err) { fail(err.code === 'EEXIST' ? out + ' already exists, choose another name with --out.' : 'Could not write ' + out + ' (' + err.code + ').'); }
    console.log('Saved ' + path.resolve(out) + ' (' + file.length + ' bytes, encrypted). Keep it somewhere safe; without the password it cannot be opened.');
}

async function cmdRestore(args, store) {
    const fs = require('fs');
    const backup = require('../src/backup');
    const yes = args.includes('--yes');
    const rest = args.filter((a) => a !== '--yes');
    if (rest.length !== 1) fail('Usage: vsa-idle restore FILE [--yes]', 2);

    let buffer;
    try { buffer = fs.readFileSync(rest[0]); } catch (err) { fail('Cannot read ' + rest[0] + ' (' + err.code + ').', 2); }
    const password = await promptHidden('Backup password: ');
    let opened;
    try { opened = backup.open(buffer, password); } catch (err) { fail(err.message, 2); }

    let planned;
    try { planned = backup.plan(opened.files, backupDirs(store)); } catch (err) { fail(err.message); }
    console.log('Backup made ' + (opened.createdAt || 'at an unknown time') + ', ' + planned.length + ' file(s):');
    planned.forEach((p) => console.log('  ' + p.path + (p.exists ? '  (exists, the old one is kept as .before-restore)' : '')));

    if (!yes) {
        console.log('\nNothing was changed. Stop the service first (sudo systemctl stop vsa-idle r4r-bot.timer), then run again with --yes.');
        return;
    }
    const written = backup.apply(opened.files, planned);
    console.log('Restored ' + written + ' file(s). Start the service again (sudo systemctl start vsa-idle r4r-bot.timer).');
}

// Opens a backup with its password and prints what is inside. Nothing is written and nothing is restored.
async function cmdBackupVerify(args) {
    const fs = require('fs');
    const backup = require('../src/backup');
    if (args.length !== 1) fail('Usage: vsa-idle backup-verify FILE', 2);

    let buffer;
    try { buffer = fs.readFileSync(args[0]); } catch (err) { fail('Cannot read ' + args[0] + ' (' + err.code + ').', 2); }
    const password = await promptHidden('Backup password: ');
    let info;
    try { info = backup.summarize(backup.open(buffer, password)); } catch (err) { fail(err.message, 2); }

    console.log('OK: the file opens with this password and is not damaged.');
    console.log('Made ' + (info.createdAt || 'at an unknown time') + ', ' + info.count + ' file(s), ' + info.bytes + ' bytes after unpacking:');
    info.paths.forEach((p) => console.log('  ' + p));
    console.log('\nNothing was written. To put it back, stop the service and use: vsa-idle restore FILE --yes');
}

function cmdPurge(args, store) {
    if (!args.includes('--yes')) fail('This deletes all saved logins and state. Run again with --yes to confirm.', 2);
    console.log('Removed ' + store.purge() + ' file(s) from ' + store.dir + '. config.json was left in place.');
}

async function main() {
    const [command, ...args] = process.argv.slice(2);
    const store = createStore(dataDir());

    switch (command) {
        case 'login': return cmdLogin(args, store);
        case 'login-qr': return cmdLoginQr(args, store);
        case 'login-all': return cmdLoginAll(args, store);
        case 'run': return cmdRun(args, store);
        case 'farm-check': return cmdFarmCheck(args, store);
        case 'web-token': return cmdWebToken(args, store);
        case 'web-password': return cmdWebPassword(args, store);
        case 'status': return cmdStatus(store);
        case 'doctor': return cmdDoctor(args, store);
        case 'logout': return cmdLogout(args, store);
        case 'module': return cmdModule(args, store);
        case 'purge': return cmdPurge(args, store);
        case 'notify-test': return cmdNotifyTest(args, store);
        case 'notify-backup': return cmdNotifyBackup(args, store);
        case 'notify-failure': return cmdNotifyFailure(args, store);
        case 'backup': return cmdBackup(args, store);
        case 'free-games': return cmdFreeGames(args, store);
        case 'backup-verify': return cmdBackupVerify(args);
        case 'restore': return cmdRestore(args, store);
        case undefined:
        case 'help':
        case '--help':
        case '-h':
            console.log(USAGE);
            return;
        default:
            fail('Unknown command: ' + command + '\n\n' + USAGE, 2);
    }
}

main().catch((err) => fail(err.message));
