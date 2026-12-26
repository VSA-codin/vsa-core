#!/usr/bin/env node
/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Before anything else: a signal must not be able to open the Node debugger of this process (src/sigusr1-guard.js).
require('../src/sigusr1-guard').install();

const fs = require('fs');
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
    '  account-security [--json]   local login state and key recovery copy of each account (read-only; does not know your Steam account security settings)',
    '  inbox [list|read|remove|clear|status|settings|set]\n                     notification inbox (events from the program; outward delivery only through your own channels)',
    '  groups [list|presets|show NAME|diff NAME PRESET|apply NAME PRESET [--yes]|export|import --file FILE [--yes]]',
    '                     account groups and presets: shows the differences first; writes config.json only with --yes',
    '  fuzz [--seed N] [--iterations N] [--target NAME] [--list] [--json]',
    '                     Fuzzing Lab: seeded mutation tests of the parsers and importers; exit 1 on a finding',
    '  chaos [--scenario ID] [--list] [--json]',
    '                     Chaos Testing: injected faults (full disk, no internet, clock jump, ...) with a verdict each; lists what is not run',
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
    '  notify-test [ntfy|discord|webhook]   send one test message to your Telegram bot (needs notify.telegram in config.json), or to one of the other channels (notify.channels.NAME)',
    '  notify-backup                make one encrypted backup, send it to your Telegram bot and delete it from this machine',
    '                     set a user name and password for the web panel instead of the token',
    '  free-games                   print the games that are 100% off on the Steam store right now (reads one public page)',
    '  backup [--out FILE]          one encrypted file with logins, settings and the Rep4Rep data (asks for a password)',
    '  backup-verify FILE           check that a backup file opens with its password and list what is inside (writes nothing)',
    '  restore FILE [--yes]         put a backup back (stop the service first; old files are kept as *.before-restore)',
    '  notify-failure               send the "service stopped" message (used by the systemd OnFailure unit)',
    '  collections [list | export FILE | import FILE [--replace] [--apply]]\n                     the game collections (favorites, to play / to finish / to watch, tags, notes) as one JSON file without secrets; import shows a preview first',
    '  r4r key [--clear] | status | insights [--json|--clear --yes] | import-old | purge-old [--yes]',
    '                     the built-in Rep4Rep bot: set its API key (hidden input), show its state, take over accounts and key of the old bot',
    '  group set LINK | show | clear',
    '                     the Steam group of the project: set its link once, then pick accounts in the panel (Steam group page) to join it',
    '  acl check | acl fix          check (or, on Windows, repair) who can open the folders with tokens and keys',
    '  sandbox check               tell whether this machine can run modules from outside (system-level sandbox) and why not',
    '  vault init                   create the two encryption keys if they do not exist yet (deploy.sh does this)',
    '  vault status                 where the two encryption keys come from (sessions, guard) and whether they are safe',
    '  vault recovery status|create [--out FILE]|check FILE|restore FILE [--force]',
    '                     an offline copy of the two keys, locked with a recovery key that is shown once and never stored here',
    '  vault seal [--delete-leftovers]',
    '                     encrypt the secret files that are still plain text (old copies are listed, or deleted with the flag)',
    '  vault unseal NAME            write one secret file back as plain text for a hand edit (run vault seal afterwards)',
    '  vault seal-config [--dry-run]',
    '                     seal the Telegram bot token and the backup password inside config.json (a copy of the old file is kept first)',
    '  vault rotate sessions|guard [--dry-run] [--service-stopped] [--resume] [--abandon]',
    '                     re-encrypt every secret of one key domain with a new key (stop the service first)',
    '  status             show saved accounts, token expiry and rotation state',
    '  accounts list | security audit | privacy report | backup verify FILE | modules list | modules permissions   grouped names for status / audit verify / data check / backup-verify / module list / module-sim for every shipped module',
    '  forget ACCOUNT [--yes] [--keep LIST]  show and delete everything this machine holds for one account (program stopped; use the panel while it runs)',
    '  doctor [--offline] [--report] [--deep]  check the setup: Node, files, config, logins, Steam and picture servers;',
    '                     --report prints the result anonymized, with how certain each line is (nothing is sent)',
    '  lockdown [--reason TEXT] | status | release   Emergency Lockdown: close the panel, the API, the modules and the tokens at once (release only on this machine)',
    '  safe-mode [--restore-config] [--disable-module KEY] [--json]   diagnose without starting anything; run --safe starts the minimal service',
    '  ops [list [N] | unknown | checked ID [NOTE]]   what the account operation engine recorded: results, refusals and operations with an unknown outcome',
    '  resources [status | profile conservative|balanced|performance] [--json]   how much new work may start (accounts, module requests); new work is held under memory / load / disk pressure, running work is not touched',
    '  evidence [list|show ID|verify [ID]|report [--sign] [--out FILE]|key create|check-report FILE]   security claims with the mechanism, the tests, the last result and the limits; a state report of this installation (no secrets), optionally signed with your own key',
    '  scan-secrets [--path DIR] [--canary VALUE]   look for plain-text secrets, crash dumps and a planted canary value in the data folder and temporary folders',
    '  support-bundle [--show NAME | --out FOLDER --yes | inspect FOLDER]   a redacted diagnostic folder made only here: preview, scan, write, re-inspect',
    '  uninstall [plan | export FOLDER | remove --items LIST --yes]   show everything this program leaves, take your data out, delete chosen items',
    '  data [map|show NAME|flows|changes FROM [TO]|check]   what data the program keeps (class, protection, backup, retention), where it goes, what changed per version, and a check of the real data folder',
    '  time [--json]   the system clock against the monotonic clock: jumps seen, the latest time recorded, the newest version that ran here (rollback mark)',
    '  policy [status|check|explain RULE|set RULE MODE|history|rollback]   the global policy: which rules hold on this machine, what is enforced, what is only reported',
    '  config preview|apply FILE | history | rollback [ID]   see what an edited config.json would change BEFORE it is written; apply with a copy, validation, atomic write and an undo',
    '  incident list | show TYPE   guided procedures for a leaked token, a taken-over panel, a bad module, a damaged backup, a lost key, a bad update, a failed integrity check (containment, evidence, diagnosis, recovery, review)',
    '  module create FOLDER [options] | module pack FOLDER OUT.zip [--key PEM] | module verify-pack FILE.zip [--extract DIR]   make a module project with NO permissions, pack it with a digest (and an optional Ed25519 signature), check a package before you add it',
    '  module-kit new ID FOLDER | module-kit check FOLDER [--run] [--maintainer]   make and check a module offline with invented accounts (--run loads YOUR code in this process, not in the sandbox)',
    '  conformance [--json] | conformance run ID|all   contract tests (vault, broker, capabilities, revocation, backup, update, privacy exports): PASS / FAIL / NOT RUN with version and environment; not a certificate',
    '  profile list | show NAME | check NAME | diff NAME   deployment profiles (home-desktop, secure-linux, rootless-docker, windows-restricted, macos-secure, low-resource, test-environment): what this host can and cannot do; nothing is applied',
    '  compat-report [--out FILE]   a compatibility report you export by hand and read before sharing (no logins, IDs, tokens, names, paths; nothing is sent)',
    '  migrate-asf FOLDER [--json]   read ArchiSteamFarm bot files and PROPOSE settings (games, online status); no passwords or tokens are read; accounts sign in again by QR',
    '  farm status | history [LABEL] [--csv|--json]   readings of the badge page and changes of drops left, from farm-history.json (no secrets; no finishing-time estimate)',
    '  capacity [--profile NAME] [--json]   measured memory/load/disk next to the limits of a resource profile; no promise about account counts',
    '  module-sim FOLDER|NAME [--json]   what a module could do on THIS machine (policy + sandbox level); runs nothing of it; not a proof',
    '  module-matrix [--json]   compatibility / maintenance table of shipped and installed modules (declared fields; "unknown" stays unknown)',
    '  privacy-lab [--json]   plant made-up secrets and look for them in logs, bundles, audit entries, replay exports (synthetic only)',
    '  isolation check FILE   instances.json: [{name, env:{VSA_IDLE_DIR,VSA_KEY_DIR,R4R_2FA_DIR}, port, user}] -> shared folders, keys, ports',
    '  release-log verify [--anchor HASH] [--json]   check the chain of release-log.json; --anchor is the last entry hash you got from another place',
    '  scorecard [--json] | scorecard run AREA|all   separate results per area (integrity, backup-restore, privacy, compatibility, dependencies, modules, updates): date, version, scope; no total',
    '  supply graph [--json] | sbom [--out FILE] | licenses [--json] | notices [--out FILE] | impact NAME   what the program is built from (from package-lock.json; nothing is downloaded)',
    '  vuln import FILE | vuln check [--json]   compare the components with an OSV-format advisory file YOU imported (nothing is downloaded; without a file: NOT RUN)',
    '  module-conflicts [--json]    look at all module manifests together: same id, shared write path, forbidden needs, competing sessions, shared network budget',
    '  steam registry [ID] [--json]  every Steam address and library path the program uses: what it reads, why, how often, limits, parser, and what is verified',
    '  drill FILE [--json]          try a backup: open it, restore it into a temporary folder, read it back, delete the folder (live data is not touched)',
    '  replay export [--out FILE] [--at TIME] [--hours N] [--note TEXT] | replay run FILE   make / run an anonymous schedule scenario (acct1, acct2 ...)',
    '  shadow schedule [--at TIME] [--hours N] [--config FILE]   SIMULATE the schedule decisions (nothing is executed)',
    '  trace [--limit N] [--sim|--real]   why the program decided what it did: event, rule, permission, decision, result',
    '  exceptions [--json]   the security exceptions registry: what is knowingly accepted, why, who owns it, the risk in words, and when it expires (an expired one fails the release check)',
    '  risks [FEATURE] [--json]   feature risk cards: data, access, network, impact, safeguards, tests, limits (no numeric scores)',
    '  scope [status | allow MODULE LOGIN[,LOGIN...] | allow MODULE --none | reset MODULE | default all|none]   which accounts a module may see (saved as opaque ids, no logins)',
    '  account-keys [status | create LOGIN | rotate LOGIN | drop-retired LOGIN | destroy LOGIN --yes | export LOGIN FILE | import FILE [--replace]]   per-account data keys wrapped by the Vault key',
    '  db-repair [--apply --yes] [--only ID,ID] [--json]   a repair PLAN for what db-check finds (default: dry run, nothing changes); --apply (service stopped) backs up, journals, applies only the safe automatic steps and reads each back',
    '  migrate [status|simulate|run] [--json]   data format of the state files: what a migration would change (simulated on a copy), or run the waiting ones (service stopped; backup first, rollback on failure)',
    '  update-check FILE.zip [--sha256 HASH] [--allow-downgrade] [--json]   examine a release zip you brought by hand BEFORE installing: hash, structure, manifest, version, changes (installs nothing, runs nothing, no network)',
    '  recovery-plan [--json]   what you have and what is missing for each way things go wrong (lost machine, damaged disk, lost key, bad update, damaged Vault, taken-over panel, bad module), with the steps',
    '  clean-room [status | start [--drop-logins] [--drop-panel-login] [--allow-unverified] [--yes] | release]   after a restore on a new machine or a break-in: revoke tokens, keep community modules off until you release them',
    '  control-api [--json]   the interface between the panel and the engine: version, the methods the panel may call, what is checked, and what it does NOT separate',
    '  hardening [--json]   what the operating system really enforces around the service and around this shell: user, privileges, capabilities, system-call filter, AppArmor, read-only folders, memory/process/CPU limits, container',
    '  db-check [--json] [--clean-old-temp]   read every state file in the data folder: whole, damaged, sealed, leftovers of cut-off writes, permissions (nothing is changed unless --clean-old-temp)',
    '  journal [list [N] | open | recover | resolve ID [NOTE]]   operations that change several files are written down before each step; after a crash they are put back',
    '  quarantine [list | add LABEL [--reason TEXT] | release LABEL]   isolate one account: work stopped, modules cannot see it, released only by hand',
    '  decommission ACCOUNT [--export-stats FILE] [--keep LIST] [--yes]   remove one account from this machine in order, check it, write a report (service stopped)',
    '  release-gate [--all] [--json]   how far this version may be released (spec 34, 39): channel, verdict per area, every item not PASS (reads files only; exit 0 only for Stable)',
    '  destination list | add NAME URL --events E[,E] [--allow-private] --yes | remove NAME | test NAME --yes   where modules you granted "deliver" may send signed messages (address sealed)',
    '  audit [verify [--anchor COUNT:HEAD] | anchor | list [N] | export FILE]   the tamper-evident log of security operations',
    '  baseline [status | approve] [--no-sandbox-test] [--json]   what is really enforced here, and what changed since the settings you approved',
    '  integrity [--json]  compare the program files with the manifest of this version (modules that differ are not started)',
    '  data-flow          the data classes (Public to Secret) and what may leave this machine, through which door',
    '  web-user list | add NAME --role ROLE [--accounts LIST] | set NAME ... | remove NAME',
    '                     other people for the panel: administrator, operator, viewer or auditor (the owner is the web-password user)',
    '  module list|observe|enable|disable NAME',
    '                     turn a panel module on or off (for example: module enable farm-insights; see: module list)',
    '  module scan NAME|FOLDER [--json]',
    '                     the safety check on a module, without starting it (every module is checked again at each start)',
    '  module add FOLDER [--grant a,b] [--update] [--yes]',
    '                     add a module of your own: it is checked, you read the result and type yes, then it is copied and approved',
    '  module approve ID [--grant LIST] | module revoke ID [--grant LIST] | module receipts [ID] | module remove ID [--purge]',
    '                     approve the current files of a module you added again after a change, or take a module away',
    '  api token create LABEL [--days N] | list | revoke ID',
    '  api openapi        tokens for the local read-only API (/api/v1) and its OpenAPI description; a token is shown once',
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
        onChallenge: (url, host) => {
            console.log('This code belongs to Steam (' + host + '). Scan it only with the official Steam mobile app.');
            if (!renderQr(url)) console.log('\n(The QR library is not installed: run "npm install" and try again. The address above is the code\'s content.)');
            console.log('\nWaiting for you to approve in the app (about 3 minutes)...');
        },
        onScanned: () => console.log('Scanned. Approve the login in the app.')
    });

    store.setToken(accountName, refreshToken);
    console.log('Signed in as ' + maskLogin(accountName) + '. The login token is saved in ' + store.dir + ' (mode 600). No password was stored.');
    console.log('Restart vsa-idle run to start idling with this account.');
}

// The Notification Center of the running program, set when it starts and read by the panel's Oversight page (startPanel is a different function).
let inboxCenter = null;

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

// Doctor rows for the integrity monitor and the audit log (src/integrity.js, src/audit-log.js).
// Transaction journal (src/journal.js): the handlers that can put an operation back after a crash.
const journalOf = (store) => require('../src/journal').createJournal({ dir: store.dir });
const journalHandlers = () => ({ restore: require('../src/backup').restoreJournalHandler, 'update-check': require('../src/airgap-update').stagingHandler, migrate: require('../src/migration-engine').journalHandler, repair: require('../src/repair-planner').journalHandler });
// Data format migrations (src/migration-engine.js, src/migrations.js).
const migrationEngineOf = (store) => {
    const m = require('../src/migrations');
    return require('../src/migration-engine').createEngine({ dir: store.dir, migrations: m.MIGRATIONS, current: m.CURRENT_FORMAT, journal: journalOf(store), appVersion: pkg.version, holder: () => require('../src/run-lock').holder(store.dir) });
};
// At the start of the service (lock held, journal recovered): data from a newer program stops the start; old data is migrated in phases
// with a backup and a rollback; data with no marker gets one. A failed migration stops the start: nothing runs on half-migrated data.
function prepareDataFormat(store, log) {
    const eng = migrationEngineOf(store);
    const s = eng.status();
    if (s.state === 'ahead') fail('The data folder is format ' + s.dataFormat + ', written by a newer program than this one (format ' + s.current + '). Nothing was started. Install the newer version again, or restore a backup made by this version (vsa-idle restore).', 3);
    if (s.state === 'unreadable') fail('The data format marker (data-format.json) cannot be read (' + s.marker.reason + '). Nothing was started. Look at it: vsa-idle migrate status', 3);
    if (s.state === 'unmarked') { try { eng.adopt(); } catch (err) { log.warn('data format: marker not written (' + String(err.message).slice(0, 80) + ')'); } return; }
    if (s.state !== 'pending') return;
    log.info('data format ' + s.dataFormat + ' -> ' + s.current + ': migrating (' + s.pending.join(', ') + '); a backup is made first');
    const r = eng.run();
    try { auditOf(store).append(r.ok ? 'migrate.done' : 'migrate.failed', 'system', { from: s.dataFormat, to: s.current, phase: r.phase }); } catch (err) { /* best effort */ }
    if (!r.ok) fail('The data migration stopped at "' + r.phase + '": ' + r.reason + (r.rolledBack ? ' The files were put back.' : '') + ' Nothing was started. Details: vsa-idle migrate status' + (r.backup ? ' (backup: ' + r.backup + ')' : ''), 3);
    log.info('data format migrated; backup kept in ' + r.backup);
}
function cmdMigrate(args, store) {
    const sub = args[0] && !args[0].startsWith('--') ? args[0] : 'status';
    const json = args.includes('--json');
    const eng = migrationEngineOf(store);
    if (sub === 'status') {
        const s = eng.status();
        if (json) { console.log(JSON.stringify(s, null, 2)); return; }
        const say = { current: 'up to date', pending: 'migration(s) waiting: ' + s.pending.join(', '), ahead: 'the data is NEWER than this program understands', unmarked: 'no marker yet (written at the next start; nothing to migrate)', unreadable: 'the marker cannot be read (' + (s.marker.reason || '?') + ')' };
        console.log('Data format: program ' + s.current + ', data ' + (s.dataFormat || '?') + ' - ' + say[s.state] + '.');
        if (s.marker.history && s.marker.history.length) for (const h of s.marker.history.slice(-5)) console.log('  ' + (h.at || '') + ' ' + (h.note || (h.applied ? 'migrated ' + h.from + ' -> ' + h.to + ' (' + h.applied.join(', ') + ')' : '')));
        if (s.state === 'ahead' || s.state === 'unreadable') process.exitCode = 3;
        return;
    }
    if (sub === 'simulate') {
        const r = eng.simulate();
        if (json) { console.log(JSON.stringify(r, null, 2)); if (!r.ok) process.exitCode = 3; return; }
        console.log('Simulation on a copy (the live files are not touched): format ' + r.plan.from + ' -> ' + r.plan.to);
        console.log('  migrations: ' + (r.plan.applied.join(', ') || 'none') + '; new ' + r.plan.added.length + ', changed ' + r.plan.changed.length + ', removed ' + r.plan.removed.length + (r.plan.changed.length ? ' [' + r.plan.changed.slice(0, 10).join(', ') + ']' : ''));
        console.log(r.ok ? '  [PASS] validate, trial, schema, secrets, paths, permissions.' : '  [FAIL] at "' + r.phase + '": ' + r.reason);
        if (!r.ok) process.exitCode = 3;
        return;
    }
    if (sub === 'run') {
        recoverJournal(store, null);
        const r = eng.run();
        if (json) { console.log(JSON.stringify(r, null, 2)); if (!r.ok) process.exitCode = 3; return; }
        if (r.ok) { console.log('Migrated format ' + r.plan.from + ' -> ' + r.plan.to + '. Backup of the old files: ' + r.backup); return; }
        console.log('Migration stopped at "' + r.phase + '": ' + r.reason + (r.rolledBack ? ' The files were put back.' : ''));
        if (r.backup) console.log('Backup: ' + r.backup);
        process.exitCode = 3;
        return;
    }
    fail('Usage: vsa-idle migrate [status | simulate | run] [--json]', 2);
}
// Called only while this process holds the service lock or after the lock was checked: an operation that never ended is put back or marked.
function recoverJournal(store, log) {
    let results = [];
    try { results = journalOf(store).recover({ handlers: journalHandlers() }); } catch (err) { if (log) log.warn('transaction journal: ' + String(err.message).slice(0, 120)); return results; }
    for (const r of results) {
        const text = 'an earlier ' + r.op + ' was cut off; ' + r.outcome + ' (' + r.note + ')';
        if (log) (r.outcome === 'interrupted' ? log.warn : log.info).call(log, 'transaction journal: ' + text);
        try { auditOf(store).append('journal.' + r.outcome, 'system', { op: r.op, id: r.id }); } catch (err) { /* the journal line is the record */ }
    }
    return results;
}

// Host hardening (src/host-hardening.js). The service writes what the kernel enforces around IT at start; a shell command shows both.
function hardeningNow(store) {
    const hh = require('../src/host-hardening');
    let aclInspect = null;
    if (process.platform === 'win32') { try { aclInspect = require('../src/winacl').inspect(store.dir); } catch (err) { aclInspect = { ok: false, error: String(err.message).slice(0, 100) }; } }
    return hh.assess({ aclInspect });
}

// One resource governor per process (src/resource-governor.js): the profile lives in resources.json, the load is read locally.
let governorSingleton = null;
function governorOf(store, log) {
    if (!governorSingleton) governorSingleton = require('../src/resource-governor').createGovernor({ dir: store.dir, log });
    return governorSingleton;
}

function securityRows(store) {
    const rows = [];
    try {
        const r = require('../src/integrity').verify(path.join(__dirname, '..'));
        if (r.version && r.createdAt) { try { require('../src/trusted-time').noteRunning(store.dir, { version: r.version, createdAt: r.createdAt }); } catch (err) { /* optional */ } }
        if (r.state === 'ok') rows.push({ status: 'ok', name: 'Program files', detail: r.checked + ' files match the manifest of version ' + r.version + ' (the manifest is not signed yet: it finds accidents and partial updates, not an administrator of this machine)' });
        else if (r.state === 'differs') rows.push({ status: 'fail', name: 'Program files', detail: r.differences.length + ' file(s) differ from the shipped version; see: vsa-idle integrity' });
        else rows.push({ status: 'warn', name: 'Program files', detail: r.state === 'no-manifest' ? 'no integrity manifest in this copy (a packed release has one), so nothing was compared' : 'the integrity manifest cannot be used (' + r.reason + ')' });
    } catch (err) { rows.push({ status: 'warn', name: 'Program files', detail: 'could not be checked: ' + String(err.message).slice(0, 80) }); }
    try {
        for (const r of require('../src/db-integrity').rows(require('../src/db-integrity').check(store.dir))) rows.push(r);
    } catch (err) { /* not readable */ }
    try {
        const se = require('../src/security-exceptions');
        const sr = se.load(path.join(__dirname, '..'));
        const bl = se.blockers(sr);
        const soon = sr.exceptions.filter((e) => e.status === 'expiring');
        rows.push({ status: bl.length ? 'fail' : soon.length ? 'warn' : 'ok', name: 'Security exceptions', detail: sr.exceptions.length + ' registered' + (bl.length ? '; ' + bl.slice(0, 2).join('; ') : soon.length ? '; ' + soon.length + ' expire within ' + se.SOON_DAYS + ' days' : ', none expired') + ' (vsa-idle exceptions)' });
    } catch (err) { /* not readable */ }
    try {
        const dg = require('../src/data-governance');
        const gv = dg.load(path.join(__dirname, '..'));
        const sc = dg.scan(store.dir, gv.inventory);
        const bad = sc.plainSecrets.length || sc.tooOpen.length;
        rows.push({ status: bad ? 'fail' : sc.unclassified.length || gv.problems.length ? 'warn' : 'ok', name: 'Data classification', detail: sc.rows.length + ' item(s) classified' + (sc.plainSecrets.length ? '; PLAIN secret file(s): ' + sc.plainSecrets.join(', ') : '') + (sc.tooOpen.length ? '; readable by others: ' + sc.tooOpen.join(', ') : '') + (sc.unclassified.length ? '; not in the inventory: ' + sc.unclassified.slice(0, 3).join(', ') : '') + (gv.problems.length ? '; inventory problem: ' + gv.problems[0] : '') + ' (vsa-idle data check)' });
    } catch (err) { /* not readable */ }
    try {
        const ds = require('../src/recovery-drill').status(store.dir);
        rows.push({ status: ds.state === 'ok' ? 'ok' : 'warn', name: 'Recovery drill', detail: ds.state === 'never' ? 'never run: try a backup once with: vsa-idle drill FILE' : ds.state === 'failed' ? 'the last drill FAILED (' + ds.last.at.slice(0, 10) + '): make a new backup and run vsa-idle drill again' : ds.state === 'due' ? 'last passed ' + ds.daysSince + ' days ago: run vsa-idle drill FILE again' : 'last passed ' + ds.daysSince + ' day(s) ago' });
    } catch (err) { /* not readable */ }
    try {
        const st = require('../src/trusted-time').createClock({ dir: store.dir }).status();
        const recent = st.events.filter((e) => Date.now() - Date.parse(e.at) < 7 * 86400000);
        rows.push({ status: st.behindMs > 120000 ? 'warn' : recent.length ? 'warn' : 'ok', name: 'System clock', detail: st.behindMs > 120000 ? 'about ' + Math.round(st.behindMs / 1000) + ' s EARLIER than a time already seen on this machine; dates may be wrong (vsa-idle time)' : recent.length ? recent.length + ' clock jump(s) in the last 7 days (vsa-idle time)' : 'no jump seen; timeouts use a monotonic clock' });
    } catch (err) { /* not readable */ }
    try {
        const pe = require('../src/policy-engine');
        const cur = pe.read(store.dir);
        const ev = pe.evaluate(cur.policy, policyFacts(store));
        const detail = 'revision ' + cur.policy.rev + ' (' + cur.source + '): ' + (ev.blocking.length ? ev.blocking.length + ' blocking violation(s): ' + ev.blocking.map((x) => x.id).join(', ') : ev.violations.length ? ev.violations.length + ' warning(s): ' + ev.violations.map((x) => x.id).join(', ') : 'all checked rules hold') + (ev.unknown.length ? '; ' + ev.unknown.length + ' not checkable here' : '') + ' (vsa-idle policy)';
        rows.push({ status: ev.blocking.length || cur.problems.length ? 'fail' : ev.violations.length ? 'warn' : 'ok', name: 'Policy', detail });
    } catch (err) { /* not readable */ }
    try {
        const ms = migrationEngineOf(store).status();
        const bad = ms.state === 'ahead' || ms.state === 'unreadable';
        rows.push({ status: bad ? 'fail' : ms.state === 'pending' ? 'warn' : 'ok', name: 'Data format', detail: 'program ' + ms.current + ', data ' + (ms.dataFormat || '?') + ' (' + ms.state + (ms.pending.length ? ': ' + ms.pending.join(', ') : '') + ')' + (ms.state === 'ahead' ? '; the service will not start on newer data' : '') });
    } catch (err) { /* not readable */ }
    try {
        const unk = require('../src/account-ops').readHistory(store.dir, 500).filter((r) => r.status === 'unknown');
        if (unk.length) rows.push({ status: 'warn', name: 'Account operations', detail: unk.length + ' operation(s) ended with an UNKNOWN outcome and were not repeated: vsa-idle ops unknown' });
    } catch (err) { /* no history yet */ }
    try {
        const crs = require('../src/clean-room').createCleanRoom({ dir: store.dir }).read();
        if (crs) rows.push({ status: 'warn', name: 'Clean room', detail: 'ON' + (crs.since ? ' since ' + crs.since : '') + ': modules you installed are not started until: vsa-idle clean-room release' });
    } catch (err) { /* none */ }
    try {
        const hh = require('../src/host-hardening');
        const snap = hh.readRuntime(store.dir);
        const holder = require('../src/run-lock').holder(store.dir);
        const live = Boolean(snap && holder && holder.pid === snap.pid);
        const res = live ? snap.result : hardeningNow(store);
        const open = res.controls.filter((c) => c.status !== hh.S.ENFORCED);
        rows.push({ status: hh.worst(res.controls), name: 'Host hardening', detail: (live ? 'the running service' : 'this shell (the service is not running)') + ': ' + (res.controls.length - open.length) + ' of ' + res.controls.length + ' controls enforced' + (open.length ? '; not enforced: ' + open.slice(0, 5).map((c) => c.name + ' [' + c.status + ']').join(', ') : '') + ' (vsa-idle hardening)' });
    } catch (err) { /* not readable */ }
    try {
        const st = governorOf(store, null).sample();
        rows.push({ status: st.paused ? 'warn' : 'ok', name: 'Resources', detail: 'profile ' + st.profile + (st.paused ? '; NEW WORK IS HELD: ' + st.reason : '; new work may start') + ' (vsa-idle resources)' });
    } catch (err) { /* not readable */ }
    try {
        const bl = require('../src/baseline');
        const bs = bl.createBaselineStore({ dir: store.dir }).read();
        if (!bs) rows.push({ status: 'warn', name: 'Security baseline', detail: 'none approved yet; approve the settings you chose: vsa-idle baseline approve' });
        else if (bs.damaged) rows.push({ status: 'warn', name: 'Security baseline', detail: 'the approved file is damaged; check the settings and approve again' });
        else {
            const diff = bl.compare(bl.assess(gatherSecurity(store)), bs);
            const low = diff.changes.filter((c) => c.lowers).length + diff.worse.length;
            rows.push(low ? { status: 'fail', name: 'Security baseline', detail: low + ' change(s) LOWER protection since ' + bs.approvedAt + ': vsa-idle baseline' } : diff.changes.length ? { status: 'warn', name: 'Security baseline', detail: diff.changes.length + ' setting(s) differ from the approved ones (none lowers protection): vsa-idle baseline' } : { status: 'ok', name: 'Security baseline', detail: 'matches the approved settings from ' + bs.approvedAt });
        }
    } catch (err) { rows.push({ status: 'warn', name: 'Security baseline', detail: 'could not be checked: ' + String(err.message).slice(0, 80) }); }
    try {
        const v = auditOf(store).verify();
        if (v.entries === 0) rows.push({ status: 'ok', name: 'Audit log', detail: 'empty so far' });
        else if (v.problems.length) rows.push({ status: 'fail', name: 'Audit log', detail: 'the chain is broken: ' + v.problems[0].reason + (v.problems[0].line ? ' (line ' + v.problems[0].line + ')' : '') + '. vsa-idle audit verify' });
        else if (v.unverifiable) rows.push({ status: 'warn', name: 'Audit log', detail: v.unverifiable + ' entries could not be checked because the Vault key cannot be read' });
        else rows.push({ status: 'ok', name: 'Audit log', detail: v.entries + ' entries, chain intact (' + v.modes.join('+') + '); a cut-off end only shows against an anchor: vsa-idle audit anchor' });
    } catch (err) { rows.push({ status: 'warn', name: 'Audit log', detail: 'could not be read: ' + String(err.message).slice(0, 80) }); }
    return rows;
}

// Gathers the facts for src/baseline.js. Reads only; the sandbox self-test runs only when asked for (it starts a real bubblewrap, up to 15 s).
function gatherSecurity(store, { sandbox = false } = {}) {
    const { getVault } = require('../src/vault');
    const vault = getVault();
    let config = null;
    try { config = loadConfig(path.join(store.dir, 'config.json')); } catch (err) { config = null; }
    let plain = [];
    try { plain = require('../src/config-secrets').inspect(JSON.parse(fs.readFileSync(path.join(store.dir, 'config.json'), 'utf8'))).plain; } catch (err) { /* none */ }
    let integrity = null;
    try { integrity = require('../src/integrity').verify(path.join(__dirname, '..')); } catch (err) { /* not tested */ }
    let audit = null;
    try { audit = auditOf(store).verify(); } catch (err) { /* not tested */ }
    let mode = null;
    try { mode = fs.statSync(store.dir).mode; } catch (err) { /* no folder yet */ }
    let people = 0;
    try { people = require('../src/web/users').normalize(store.getWebUsers()).length; } catch (err) { /* none */ }
    let tokens = 0;
    try { tokens = require('../src/api-tokens').createApiTokens({ dir: store.dir }).list().length; } catch (err) { /* none */ }
    const cfg = config || {};
    return {
        config: cfg, hasPanelPassword: Boolean(store.getWebAuth()), peopleCount: people,
        keyRows: vault.status({ dataDirs: [store.dir, backupDirs(store).r4rConfig] }), keyDir: vault.keyDir(), dataDir: store.dir, plainSecrets: plain,
        sealedData: require('../src/safe-mode').sealedDataPresent(store.dir),
        sandbox: sandbox ? require('../src/sandbox-provider').detect() : null, integrity, audit, dataDirMode: mode, platform: process.platform,
        strictOffline: Boolean(cfg.strictOffline || process.env.VSA_STRICT_OFFLINE === '1'), apiTokenCount: tokens
    };
}

function cmdBaseline(args, store) {
    const bl = require('../src/baseline');
    const sub = args[0] && !args[0].startsWith('--') ? args[0] : 'status';
    if (!['status', 'approve'].includes(sub)) fail('Usage: vsa-idle baseline [status | approve] [--no-sandbox-test] [--json]', 2);
    const current = bl.assess(gatherSecurity(store, { sandbox: !args.includes('--no-sandbox-test') }));
    const bstore = bl.createBaselineStore({ dir: store.dir });
    if (sub === 'approve') {
        bstore.write(bl.toFile(current, { version: pkg.version }));
        auditOf(store).append('baseline.approve', 'cli', { settings: Object.keys(current.settings).length });
        console.log('Baseline approved: ' + Object.keys(current.settings).length + ' settings and ' + current.controls.length + ' controls as they are now. Later changes are shown against it: vsa-idle baseline');
        return;
    }
    const approved = bstore.read();
    const diff = bl.compare(current, approved && !approved.damaged ? approved : null);
    if (args.includes('--json')) { console.log(JSON.stringify({ controls: current.controls, settings: current.settings, approved: diff.approved, changes: diff.changes, worse: diff.worse }, null, 2)); if (diff.lowered) process.exitCode = 3; return; }
    console.log('Controls (what is actually checked here; "Enforced" needs evidence, a setting alone is not evidence):');
    for (const c of current.controls) console.log('  ' + c.status.padEnd(11) + ' ' + c.title + ': ' + c.detail);
    if (approved && approved.damaged) console.log('\nThe approved baseline file is damaged. Approve again once you checked the settings: vsa-idle baseline approve');
    else if (!diff.approved) console.log('\nNo baseline is approved yet, so no change can be shown. Approve what you have now: vsa-idle baseline approve');
    else {
        console.log('\nAgainst the baseline approved ' + approved.approvedAt + ' (version ' + approved.version + '):');
        if (!diff.changes.length && !diff.worse.length) console.log('  no difference.');
        for (const c of diff.changes) console.log('  ' + (c.lowers ? '[LOWERS PROTECTION] ' : '[changed] ') + c.key + ': ' + JSON.stringify(c.from) + ' -> ' + JSON.stringify(c.to) + (c.kind === 'added' ? ' (new setting)' : c.kind === 'removed' ? ' (setting gone)' : ''));
        for (const w of diff.worse) console.log('  [LOWERS PROTECTION] control ' + w.id + ': ' + w.from + ' -> ' + w.to);
        if (diff.changes.length || diff.worse.length) console.log('If you made these changes on purpose: vsa-idle baseline approve');
    }
    if (diff.lowered) process.exitCode = 3;
}

function cmdIntegrity(args) {
    const integrity = require('../src/integrity');
    const r = integrity.verify(path.join(__dirname, '..'));
    if (args.includes('--json')) { console.log(JSON.stringify(r, null, 2)); if (r.state === 'differs') process.exitCode = 3; return; }
    if (r.state === 'no-manifest') { console.log('This copy has no integrity manifest (integrity-manifest.json), so nothing can be compared. A packed release has one; in a development tree run: npm run manifest'); return; }
    if (r.state === 'manifest-unusable') { console.log('The integrity manifest cannot be used (' + r.reason + '). Reinstall this version.'); process.exitCode = 3; return; }
    console.log('Integrity of the program files against the manifest of version ' + r.version + ' (made ' + r.createdAt + '): ' + r.checked + ' files checked.');
    if (r.state === 'ok') { console.log('  [ok] no difference. The manifest is not signed: this does not protect against someone who controls this machine.'); return; }
    for (const d of r.differences.slice(0, 40)) console.log('  [' + d.kind.toUpperCase() + '] ' + d.file + '  (' + d.component + ')');
    if (r.differences.length > 40) console.log('  ... and ' + (r.differences.length - 40) + ' more');
    for (const kind of [...new Set(r.differences.map((d) => d.componentKind))]) console.log('Meaning (' + kind + '): ' + integrity.IMPACT[kind]);
    console.log('A difference is not proof of an attack (an unfinished update looks the same). To fix: reinstall this version with deploy.sh, or approve a module you changed yourself.');
    process.exitCode = 3;
}

async function cmdDoctor(args, store) {
    const { runChecks, format } = require('../src/doctor');
    const { getVault } = require('../src/vault');
    const results = await runChecks({
        store,
        loadConfig,
        configFile: path.join(store.dir, 'config.json'),
        offline: args.includes('--offline'),
        vault: getVault(),
        dataDirs: [store.dir, getVault().keyDir(), backupDirs(store).r4rConfig],
        aclInspect: process.platform === 'win32' ? (dir) => require('../src/winacl').inspect(dir) : null
    });
    for (const row of securityRows(store)) results.push(row);
    if (args.includes('--report')) {
        // the anonymized report: built here, printed here, sent nowhere; read it before you share it
        console.log(require('../src/report').doctorReport(results, { version: pkg.version, nodeVersion: process.versions.node, platform: process.platform }));
        return;
    }
    console.log(format(results));
    const failed = results.filter((r) => r.status === 'fail').length;
    const warned = results.filter((r) => r.status === 'warn').length;
    console.log('\n' + (failed ? failed + ' problem(s) found.' : 'No problems found.') + (warned ? ' ' + warned + ' warning(s).' : ''));
    let deepFailed = 0;
    if (args.includes('--deep')) deepFailed = await runDeepChecks(store);
    process.exit(failed || deepFailed ? 1 : 0);
}

// "doctor --deep": the slower checks one after another, each with its own heading and verdict. A check that stops the program (fail/process.exit) is
// caught here so the next one still runs. Nothing is changed by any of them; each one is also available as its own command.
async function runDeepChecks(store) {
    const realExit = process.exit; let failures = 0;
    const steps = [
        ['State files (db-check)', () => cmdDbCheck([], store)],
        ['Audit log chain (audit verify)', () => cmdAudit(['verify'], store)],
        ['Privacy regression lab (privacy-lab)', () => cmdPrivacyLab([])],
        ['Security contracts (conformance run all)', () => cmdConformance(['run', 'all'], store)],
        ['Release log (release-log verify)', () => cmdReleaseLog(['verify'])]
    ];
    for (const [title, fn] of steps) {
        console.log('\n=== ' + title + ' ===');
        process.exitCode = 0;
        process.exit = (code) => { throw Object.assign(new Error('exit'), { exitCode: code === undefined ? 0 : code, isExit: true }); };
        let code = 0;
        try { await fn(); code = Number(process.exitCode) || 0; } catch (err) { if (err && err.isExit) code = err.exitCode; else { code = 1; console.log('[ERROR] ' + String(err && err.message).slice(0, 200)); } } finally { process.exit = realExit; }
        process.exitCode = 0;
        console.log(code ? '-> ' + title + ': PROBLEM (exit ' + code + ')' : '-> ' + title + ': ok');
        if (code) failures++;
    }
    console.log('\n' + (failures ? failures + ' deep check(s) reported a problem.' : 'All deep checks passed. That means these checks found nothing, not that the system is safe.'));
    return failures;
}

// A config.json that was damaged (or edited into something invalid) must not leave the service in a restart loop:
// the last version that loaded fine is kept as config.json.last-good and used instead; the broken file is kept aside.
function loadConfigSelfHealing(file) {
    try {
        const loaded = loadConfig(file);
        try {
            if (fs.existsSync(file)) { fs.copyFileSync(file, file + '.last-good'); fs.chmodSync(file + '.last-good', 0o600); }
        } catch (err) { /* the copy is a bonus */ }
        return { config: loaded, repaired: null };
    } catch (err) {
        const good = file + '.last-good';
        if (!fs.existsSync(good)) throw err;
        const loaded = loadConfig(good);
        try {
            fs.renameSync(file, file + '.broken-' + Date.now());
            fs.copyFileSync(good, file);
            fs.chmodSync(file, 0o600);
        } catch (e) { /* the loaded settings are still used for this run */ }
        return { config: loaded, repaired: String(err.message || err).slice(0, 200) };
    }
}

function cmdRun(args, store) {
    const dryRun = args.includes('--dry-run');
    const healed = loadConfigSelfHealing(path.join(store.dir, 'config.json'));
    const config = applyEnv(healed.config);
    const ring = createRing(200);
    const log = createLogger((line) => { console.log(line); ring.push(line); });
    // Strict Offline: from here no connection to anything outside the machine is possible in this process or in a module's process.
    // Safe Mode: no account, no module, no integration, no automatic backup or free-games check, no outside connection (spec 12.2).
    const safe = args.includes('--safe');
    if (safe) config.safeMode = true;
    const strict = safe || require('../src/offline').wanted(config, args);
    if (strict) {
        require('../src/offline').install();
        process.env.VSA_STRICT_OFFLINE = '1';
        config.notify.telegram.enabled = false;
        config.notify.telegram.sendBackup = false;
        if (config.notify.channels) for (const c of Object.values(config.notify.channels)) c.enabled = false;
        config.freeGames.enabled = false;
        log.warn('STRICT OFFLINE is on: no connection to anything outside this machine. No account is started (Steam is off), Telegram, the free-games check, Rep4Rep and the Network Broker are off. The panel, statistics, backups to a folder and diagnostics work.');
    }
    if (safe) {
        // Safe Mode never makes a new key next to data that an old key sealed.
        const { getVault } = require('../src/vault');
        const missing = getVault().status({ dataDirs: [store.dir] }).filter((k) => !k.ok && !k.kid);
        if (missing.length && require('../src/safe-mode').sealedDataPresent(store.dir)) {
            fail('Safe Mode: the key for ' + missing.map((k) => k.domain).join(', ') + ' is missing or unreadable, and this data folder already holds sealed data. Nothing was started and no key was created. Run "vsa-idle safe-mode" for the details and "vsa-idle vault recovery restore FILE" if you have a recovery copy.', 3);
        }
    }
    if (!dryRun) {
        // One service per data folder; "restore" refuses to run under a running service (src/run-lock.js).
        try {
            const lock = require('../src/run-lock').acquire(store.dir);
            process.on('exit', () => lock.release());
        } catch (err) { fail(err.message + ' Stop it first (for example: sudo systemctl stop vsa-idle).'); }
        recoverJournal(store, log);
        prepareDataFormat(store, log);
        try {
            const hh = require('../src/host-hardening');
            const res = hardeningNow(store);
            hh.writeRuntime(store.dir, res);
            const bad = res.controls.filter((c) => c.status === hh.S.FAILED);
            if (bad.length) log.warn('host hardening: ' + bad.map((c) => c.name + ' (' + c.evidence + ')').join('; ') + '. See: vsa-idle hardening');
        } catch (err) { /* diagnostics only */ }
    }
    if (!require('../src/steam-user-patch').installedIsPatched()) log.warn('steam-user is not fixed for apps without data (it is done by "npm install"); some accounts may stay on "Nothing to play yet". Run: npm install');
    {
        // Secrets at rest: the keys must be usable, and on Windows the folders must be closed to other accounts.
        const { getVault } = require('../src/vault');
        for (const k of getVault().status({ dataDirs: [store.dir, backupDirs(store).r4rConfig] })) {
            if (!k.ok && k.kid) log.warn('encryption key (' + k.domain + '): ' + k.problems.join(' '));
        }
        {
            const minPass = require('../src/backup').MIN_PASSPHRASE;
            const pw = config.backup.password;
            if (config.notify.telegram.sendBackup && !(pw && pw.length >= minPass)) log.warn('Telegram backup is OFF: set a backup passphrase of at least ' + minPass + ' characters in the "backup" section of config.json (it stays with you and is never sent to Telegram).');
            if (config.backup.auto && !(pw && pw.length >= minPass)) log.warn('automatic backup is OFF: the backup passphrase in config.json must have at least ' + minPass + ' characters (format 2).');
        }
        if (process.platform === 'win32') {
            const acl = require('../src/winacl');
            for (const dir of [store.dir, getVault().keyDir()].filter((d) => fs.existsSync(d))) {
                const r = acl.inspect(dir);
                if (!r.ok) log.warn('folder permissions: ' + dir + ' ' + (r.error || r.problems.join(' ')) + (r.error ? '' : ' Run: vsa-idle acl fix'));
            }
        }
    }
    if (healed.repaired) log.warn('config.json could not be read (' + healed.repaired + '). The last working version was put back; the broken file was kept as config.json.broken-TIME.');

    // A bug in one place must not take down every account: log it and carry on. A truly fatal error still ends the process, and systemd starts it again.
    // A failure nobody caught is logged and the program goes on. The first few of each kind come with where they happened
    // (three stack lines), so the cause can be found; a burst of the same error is then counted instead of repeated.
    const seenErrors = new Map();
    process.on('unhandledRejection', (reason) => {
        const message = String(reason && reason.message ? reason.message : reason).slice(0, 300);
        const count = (seenErrors.get(message) || 0) + 1;
        if (seenErrors.size < 50) seenErrors.set(message, count);
        if (count <= 3) {
            const where = reason && reason.stack ? String(reason.stack).split('\n').filter((l) => /^\s+at /.test(l)).slice(0, 3).map((l) => l.trim()).join(' | ') : '';
            log.warn('unexpected error (continuing): ' + message + (where ? ' [' + where.slice(0, 400) + ']' : ''));
        } else if (count % 100 === 0) {
            log.warn('unexpected error (continuing), seen ' + count + ' times: ' + message);
        }
    });
    process.on('uncaughtException', (err) => { log.error('fatal error, restarting: ' + String(err && err.message ? err.message : err).slice(0, 300)); setTimeout(() => process.exit(1), 200).unref(); });
    const saved = store.listAccounts();
    // logins are hidden wherever they appear in a log line (src/redact.js); profile names are learned when Steam reports them
    saved.forEach((name) => require('../src/redact').learn(name, 'account'));
    const accounts = strict ? [] : (config.accounts || saved).filter((a) => saved.includes(a));

    // With the web panel on, a first account can be added from the panel (Add account), so an empty start is allowed.
    if (accounts.length === 0 && !strict && !(config.web.enabled && !dryRun)) {
        fail('No saved logins to use. Run: vsa-idle login', 2);
    }

    const { createClient, enums } = require('../src/steam');
    const { Idler } = require('../src/idler');
    const { createStartQueue } = require('../src/start-queue');
    const { fetchBadges } = require('../src/badges');
    const { createStats } = require('../src/stats');

    const active = new Set(accounts);
    const pending = new Set(accounts); // dry run: accounts that have not shown their plan yet
    const idlers = [];

    // Local statistics for the panel and the daily summary (counters only, see src/stats.js). Only collected when the panel or Telegram messages are on.
    // other channels (ntfy, Discord, webhook; src/notify-channels.js) are off unless you set them up; Telegram stays optional as before
    const notifyChannels = config.notify.channels ? require('../src/notify-channels').createChannels({ channels: config.notify.channels }) : null;
    const notifyOn = (config.notify.telegram.enabled || Boolean(notifyChannels && notifyChannels.any())) && !dryRun;
    const stats = (config.web.enabled || notifyOn) && !dryRun
        ? createStats({ file: path.join(store.dir, 'stats.json'), timeZone: () => config.ui.timeZone })
        : null;

    // History of badge-page readings (counts and app ids per masked label, see src/farm-history.js); kept only when farming can run for real.
    const farmHistory = dryRun ? null : require('../src/farm-history').createFarmHistory({ dir: store.dir });
    const eventBus = require('../src/event-bus').createEventBus(); // local, in memory only (spec 24.1)
    // the resource governor tells the event bus when it holds new work back (spec 24.1: resource.threshold.exceeded); only a metric name and a level travel
    governorOf(store, log).setEventSink(({ metric, level }) => { try { eventBus.publish('resource.threshold.exceeded', { source: 'governor', data: { metric, level } }); } catch (err) { /* schema refused: dropped */ } });
    // Notification Center (spec 21.5): one inbox fed by the event bus; outward delivery only through the channels you already set up.
    if (!dryRun) {
        const NCenter = require('../src/notification-center');
        const localMinutes = () => {
            try { const p = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: config.ui.timeZone || undefined }).formatToParts(new Date()); return Number(p.find((x) => x.type === 'hour').value) * 60 + Number(p.find((x) => x.type === 'minute').value); } catch (err) { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); }
        };
        const center = NCenter.createNotificationCenter({ dir: store.dir, broker: notifyChannels && notifyChannels.any() ? require('../src/notification-broker').createBroker({ channels: notifyChannels }) : null, localMinutes });
        NCenter.attachToEventBus(center, eventBus);
        inboxCenter = center;
    }

    // Goal hours (idle a game until N hours, then stop) and active hours. Counters stay on this machine (goals.json).
    const { createGoals } = require('../src/goals');
    const { inWindow } = require('../src/schedule');
    const goals = dryRun ? null : createGoals({ file: path.join(store.dir, 'goals.json') });

    // The config one account really uses: global settings, its own overrides and the games whose goal is reached.
    const effectiveFor = (account) => {
        const own = require('../src/groups').overrideFor(config.groups, config.accountSettings[account]);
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

    // The Rep4Rep comment bot is part of the program: it uses the running (QR-signed) accounts, nothing else is stored for it.
    let rep4rep = null;
    if (!dryRun) {
        const { createRep4rep } = require('../src/rep4rep');
        let reporter = null;
        try { reporter = require('../src/notify').createR4rReporter({ dir: store.dir, log }); } catch (err) { /* messages are optional */ }
        rep4rep = createRep4rep({ dir: store.dir, idlers, config, log, onReport: reporter, insights: require('../src/rep4rep-insights').createRep4repInsights({ dir: store.dir }) });
    }

    const stopAll = (code) => {
        if (rep4rep) rep4rep.stop();
        if (notifier) notifier.stop();
        if (stats) stats.save();
        if (farmHistory) farmHistory.save();
        if (goals) goals.save();
        idlers.forEach((i) => i.stop());
        setTimeout(() => process.exit(code), 500);
    };

    // One idler for one saved login. Also used to start an account that is added while the program runs.
    // Accounts sign in one after another: the next one starts when the library of the one before is complete (src/start-queue.js).
    const governor = governorOf(store, log);
    const startQueue = createStartQueue({ log, gate: () => governor.allow('start'), gapMs: () => governor.limits().startGapMs });
    const makeIdler = (account) => new Idler({
        account,
        client: createClient(),
        enums,
        config: effectiveFor(account),
        store,
        log,
        dryRun,
        fetchBadges, farmHistory, events: eventBus,
        getToken: () => store.getToken(account),
        onPlanned: (name) => {
            pending.delete(name);
            if (dryRun && pending.size === 0) stopAll(0);
        },
        onSettled: (name) => startQueue.settled(name),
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
        if (strict) return { added: false, note: 'offline' };
        const index = idlers.findIndex((i) => i.account === account);
        if (index >= 0 && idlers[index].status !== 'needs-login') {
            return { added: false, note: 'renewed' };
        }
        const idler = makeIdler(account);
        if (index >= 0) idlers[index] = idler; else idlers.push(idler);
        active.add(account);
        log.info(maskLogin(account) + ': added from the web panel');
        startQueue.add(idler);
        const listed = config.accounts === null || config.accounts === undefined || config.accounts.includes(account);
        return { added: true, note: listed ? '' : 'not-listed' };
    };

    // Once a minute: active hours (pause outside them), goal hours (count, stop finished games, tell Telegram).
    // Idling that was paused by hand is never resumed by the schedule.
    // Automatic backup, free offers on the Steam store and the disk check (all off or local; see README).
    const { createAutoBackup } = require('../src/autobackup');
    const { createFreeGames } = require('../src/freegames');
    const { readSystem, diskIsLow } = require('../src/sysmon');
    const autoBackup = dryRun || safe ? null : createAutoBackup({ settings: config.backup, dirs: () => backupDirs(store), defaultDir: path.join(store.dir, 'backups'), timeZone: () => config.ui.timeZone, log });
    const freeGames = dryRun || strict || safe ? null : createFreeGames({ settings: config.freeGames, file: path.join(store.dir, 'freegames.json'), log, onNew: (game) => (notifier ? notifier.sendFreeGame(game) : null) });
    let diskCheckedAt = 0;

    // Decision Trace: a short line for every change the schedule or the hour limit makes (masked account label, no secrets). Never stops the tick.
    let tracer = null;
    const traceDecision = (idler, decision, rule) => {
        if (dryRun) return;
        try {
            if (!tracer) tracer = require('../src/decision-trace').createTrace({ dir: store.dir });
            tracer.record({ event: 'minute-tick', subject: maskLogin(idler.account), rule, permission: 'own settings (no module involved)', decision, result: decision === 'pause' ? 'account paused (stays signed in)' : 'account resumed' });
        } catch (err) { /* the trace is optional */ }
    };

    const minuteTick = () => {
        for (const idler of idlers.slice()) {
            try { idler.checkStuck(); } catch (err) { /* never stops the tick */ }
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
            if (limitReached) { if (!(idler.paused && idler.pausedBy === 'limit')) traceDecision(idler, 'pause', 'hour limit ' + own.stopAfterHours + ' h reached'); idler.pause('limit'); }
            else if (idler.paused && idler.pausedBy === 'limit') { traceDecision(idler, 'resume', 'hour limit no longer reached'); idler.resume(); }

            if (limitReached) { /* the limit outranks the active hours */ }
            else if (!open && !idler.paused) { traceDecision(idler, 'pause', window ? 'outside active hours ' + window.from + '-' + window.to : 'outside active hours'); idler.pause('schedule'); }
            else if (open && idler.paused && idler.pausedBy === 'schedule') { traceDecision(idler, 'resume', window ? 'inside active hours ' + window.from + '-' + window.to : 'inside active hours'); idler.resume(); }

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
            if (made && made.ok) { try { eventBus.publish('backup.verification.completed', { source: 'backup', data: { ok: made.verified === true } }); } catch (err) { /* a refused event must not stop the loop */ } }
            if (made && !made.ok && notifier) notifier.sendBackupFailed(made.error).catch(() => {});
        }
        if (freeGames) freeGames.check().catch(() => {});
        if (notifier && Date.now() - diskCheckedAt > 600000) {
            diskCheckedAt = Date.now();
            const sys = readSystem(store.dir);
            if (diskIsLow(sys)) notifier.sendDiskLow(sys).catch(() => {});
        }
    };
    // Clock watch (src/trusted-time.js): a jump of the system clock, or a clock earlier than one already seen, is logged and put in the audit log
    // and the decision trace. Nothing is "corrected"; timeouts and breaker windows use the monotonic clock and do not care.
    const clock = dryRun ? null : require('../src/trusted-time').createClock({ dir: store.dir });
    const watchClock = () => {
        if (!clock) return;
        try {
            for (const e of clock.observe().events) {
                log.warn('The system clock ' + (e.kind === 'jump-back' ? 'went back' : e.kind === 'jump-forward' ? 'jumped forward' : 'is earlier than a time already seen') + ' by about ' + e.seconds + ' s. Timeouts are not affected (they use a monotonic clock); dates shown may be off until the clock is right.');
                try { auditOf(store).append('time.' + e.kind, 'service', { seconds: e.seconds }); } catch (err) { /* optional */ }
                try { (tracer || (tracer = require('../src/decision-trace').createTrace({ dir: store.dir }))).record({ event: 'clock-watch', rule: e.kind + ' ' + e.seconds + ' s', permission: 'n/a', decision: 'none', result: 'reported, nothing changed' }); } catch (err) { /* optional */ }
            }
        } catch (err) { /* never stops the tick */ }
    };
    if (!dryRun) try { const im = require('../src/integrity').verify(path.join(__dirname, '..')); if (im.version && im.createdAt) require('../src/trusted-time').noteRunning(store.dir, { version: im.version, createdAt: im.createdAt }); } catch (err) { /* the mark is optional */ }
    if (!dryRun) {
        minuteTick();
        watchClock();
        setInterval(() => { watchClock(); minuteTick(); }, 60000).unref();
    }
    // Quarantine (src/quarantine.js): the file is the truth; it is applied at start and about every second, so the command line works while this runs.
    const quarantine = require('../src/quarantine').createQuarantine({ dir: store.dir });
    const applyQuarantine = () => {
        const r = require('../src/quarantine').apply(quarantine, idlers);
        for (const label of r.changed) log.warn('quarantine changed for ' + label);
    };
    if (!dryRun) { setTimeout(applyQuarantine, 200).unref(); setInterval(applyQuarantine, 1000).unref(); }

    if (stats) {
        const sample = () => idlers.forEach((i) => {
            const s = i.snapshot();
            stats.record(s.account, s.status === 'online', s.playingCount, 1);
        });
        setInterval(sample, 60000).unref();
        setInterval(() => stats.save(), 300000).unref();
        if (farmHistory) setInterval(() => farmHistory.save(), 300000).unref();
    }

    // Removes an account completely: stops it, deletes its saved login and its settings and goal counters.
    // The panel passes the masked name as well, so a stale page cannot remove a different account.
    const removeAccount = (id, label) => {
        const idler = idlers[id];
        if (!idler || idler.label !== label) throw new Error('Invalid config: no such account (the page may be out of date, reload it).');
        dropIdler(id);
        store.removeToken(idler.account);
        if (goals) { goals.forget(idler.label); goals.save(); }
        clearAccountSettings(idler.account);
        log.info(idler.who + ': removed from the web panel (saved login deleted from this machine)');
        return true;
    };

    // Stops an account and takes it out of the running list (the saved data is the caller's business).
    function dropIdler(id) {
        const idler = idlers[id];
        idler.stop();
        idlers.splice(id, 1);
        active.delete(idler.account);
        pending.delete(idler.account);
        expiryCache = { at: 0, list: [] };
    }

    function clearAccountSettings(account) {
        if (!config.accountSettings[account]) return;
        const keys = {};
        Object.keys(config.accountSettings[account]).forEach((k) => { keys[k] = null; });
        try { updateAccountSettings(path.join(store.dir, 'config.json'), account, keys); } catch (err) { /* settings stay, harmless */ }
        delete config.accountSettings[account];
    }

    // "Forget account" (src/forget.js): everything this machine holds for one account, shown first and removed only on confirmation.
    const forgetService = require('../src/forget').createForgetService({
        store, dir: store.dir, getConfig: () => config, stats, goals, farmHistory,
        accountIdOf: require('../src/capabilities').accountIdFactory(store.dir),
        guardStore: require('../r4r/steam-2fa/src/store'),
        avatarsDir: path.join(store.dir, 'artwork'),
        runtime: { idlers, ring, get rep4rep() { return rep4rep; }, clearSettings: clearAccountSettings, dropIdler },
        redactor: require('../src/redact'), log
    });

    if (config.web.enabled && !dryRun) startPanel({ quarantine, applyQuarantine, config, store, log, ring, idlers, rep4rep, stats, addAccount, removeAccount, forgetService, reapply, goals, expiries, autoBackup, freeGames, events: eventBus, getNotifier: () => notifier, afterChange: minuteTick });

    if (strict) log.info('strict offline: no account is started');
    else if (accounts.length === 0) log.info('no saved logins yet: open the web panel and use "Add account"');
    else log.info('starting ' + accounts.length + ' account(s)' + (dryRun ? ' (dry run)' : '') + ': ' + accounts.map(maskLogin).join(', '));
    idlers.forEach((i) => startQueue.add(i));
    if (rep4rep && !strict) rep4rep.start();

    // systemd watchdog (only when the unit has WatchdogSec): a stuck service is restarted by systemd.
    if (!dryRun) {
        const { createWatchdog } = require('../src/watchdog');
        const dog = createWatchdog({ getHealth: () => idlers.map((i) => i.health()), log });
        if (dog.active) log.info('systemd watchdog is on (a signal every ' + Math.round(dog.everyMs / 1000) + ' s)');
    }

    // Optional Telegram messages to your own bot (off by default, see the README).
    if (notifyOn) {
        const { createTelegram, createNotifier } = require('../src/notify');
        const tg = config.notify.telegram;
        const telegram = createTelegram({ botToken: tg.botToken, chatId: tg.chatId });
        const noTelegram = async () => ({ ok: true }); // Telegram is off: the other channels still work and nothing is retried for Telegram
        notifier = createNotifier({
            settings: tg,
            send: tg.enabled ? telegram.send : noTelegram,
            sendFile: tg.enabled ? telegram.sendFile : null,
            channels: notifyChannels && notifyChannels.any() ? notifyChannels : null,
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
        if (tg.enabled) log.info('Telegram messages are on (' + [tg.problems ? 'problems' : null, tg.dailySummary ? 'daily summary at ' + tg.dailySummary : null].filter(Boolean).join(', ') + '). Only masked account names, counts and hours are sent.' + (tg.sendBackup ? ' An encrypted backup is sent at ' + tg.backupAt + ' every day and deleted from this machine right after.' : ''));
        if (notifyChannels && notifyChannels.any()) log.info('Notification channels are on: ' + notifyChannels.status().filter((c) => c.enabled).map((c) => c.name + ' (' + c.events.join(', ') + ')').join('; ') + '. The same masked text as Telegram is sent to the address you set; nothing else.');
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
function cmdMigrateAsf(args) {
    const target = args.find((a) => !a.startsWith('--'));
    if (!target) fail('Usage: vsa-idle migrate-asf FOLDER [--json]   (FOLDER = the "config" folder of ArchiSteamFarm)', 2);
    const asf = require('../src/asf-migrate');
    const scanned = asf.scanFolder(path.resolve(target));
    if (scanned.error) fail(scanned.error, 2);
    const p = asf.propose(scanned.bots);
    if (args.includes('--json')) { console.log(JSON.stringify({ proposal: p.config, needLogin: p.needLogin, notes: p.notes, skipped: scanned.skipped, skippedSecretFields: p.skippedSecretFields }, null, 2)); return; }
    console.log(scanned.bots.length + ' bot file(s) read; ' + p.needLogin.length + ' enabled account(s). Nothing was written.');
    console.log('Proposed additions for config.json (copy what you want):');
    console.log(JSON.stringify(p.config, null, 2));
    console.log('Sign these accounts in again (no ASF password, token or Guard file is read or copied): ' + (p.needLogin.join(', ') || 'none'));
    for (const n of p.notes) console.log('  note: ' + n);
    for (const n of scanned.skipped) console.log('  skipped: ' + n);
    if (p.skippedSecretFields) console.log('  ' + p.skippedSecretFields + ' secret field(s) in the ASF files were ignored on purpose.');
}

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
function startPanel({ quarantine = null, applyQuarantine = null, config, store, log, ring, idlers, rep4rep, stats, addAccount, removeAccount, forgetService, reapply, goals, expiries, autoBackup, freeGames, events = null, getNotifier, afterChange }) {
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
    const { buildCapabilities } = require('../src/capabilities');
    const moduleStore = require('../src/module-store').createModuleStore({ dir: store.dir, consent: require('../src/consent').createConsentLog({ dir: store.dir, coreVersion: pkg.version }) });
    const apiTokens = require('../src/api-tokens').createApiTokens({ dir: store.dir });
    try {
        const plainSecrets = require('../src/config-secrets').inspect(JSON.parse(fs.readFileSync(path.join(store.dir, 'config.json'), 'utf8'))).plain;
        if (plainSecrets.length) log.warn('config.json holds ' + plainSecrets.join(' and ') + ' as plain text. Seal it with: vsa-idle vault seal-config (it keeps a copy of the old file first).');
    } catch (err) { /* no config file yet */ }
    if (config.isolateModules === false) {
        log.warn('config.json has "isolateModules": false. Since 0.37.0 modules always run in their own sandboxed process, so NO module is started (this includes the 2FA page). Remove that line from config.json (or set it to true) and restart. Nothing else in config.json was changed.');
    }
    // One engine for every operation that changes one account (src/account-ops.js).
    const lockdown0 = require('../src/lockdown').createLockdown({ dir: store.dir });
    const opsEngine = require('../src/account-ops').createOperations({
        dir: store.dir,
        log,
        limits: { 'twofa.begin': { max: 3, windowMs: 3600000 }, 'twofa.finish': { max: 10, windowMs: 3600000 } },
        budget: { max: 30, windowMs: 60000 },
        isBlocked: (account, kind) => {
            if (lockdown0.active()) return 'lockdown';
            // forgetting or removing a quarantined account is allowed on purpose (spec 12.9); everything else is refused
            if (!require('../src/account-ops').DESTRUCTIVE.has(kind) && idlers.some((i) => i.label === account && i.quarantined)) return 'quarantine';
            return null;
        }
    });
    for (const o of opsEngine.recovered) {
        log.warn('operation ' + o.kind + ' on ' + o.account + ' was cut off by a stop of the program: ' + (o.status === 'unknown' ? 'its outcome is UNKNOWN, check the account (vsa-idle ops unknown)' : 'it did not start'));
    }
    if (opsEngine.recovered.some((o) => o.status === 'unknown')) auditOf(store).append('operation.unknown', 'service', { count: opsEngine.recovered.filter((o) => o.status === 'unknown').length });
    const jit = require('../src/jit').createJit();
    const lockdown = require('../src/lockdown').createLockdown({ dir: store.dir });
    const lockedAtStart = Boolean(lockdown.active());
    if (lockedAtStart) log.warn('EMERGENCY LOCKDOWN is on (vsa-idle lockdown status). No module is started and the panel refuses every request. End it on this machine: vsa-idle lockdown release');
    if (config.safeMode) log.warn('SAFE MODE: no module is started.');
    // Integrity (src/integrity.js): a module whose files differ from the shipped version is not started; a difference in the core is reported.
    const appRoot = path.join(__dirname, '..');
    const integrity = require('../src/integrity');
    const auditLog = auditOf(store);
    let integ = { state: 'no-manifest', differences: [], affectedModules: [], allModules: false };
    try { integ = integrity.verify(appRoot); } catch (err) { log.warn('integrity check could not run: ' + String(err.message).slice(0, 100)); }
    const reportIntegrity = (r) => {
        if (r.state !== 'differs') return;
        const parts = [...new Set(r.differences.map((d) => d.component))];
        log.warn('INTEGRITY: ' + r.differences.length + ' file(s) differ from the shipped version (' + parts.join(', ') + '). Details: vsa-idle integrity. ' + (r.differences.some((d) => d.componentKind === 'core') ? 'A core file differs: verify or reinstall this version. ' : '') + 'Affected modules are not started.');
        auditLog.append('integrity.differs', 'service', { files: r.differences.length, components: parts.slice(0, 10) });
    };
    reportIntegrity(integ);
    try {
        const bl = require('../src/baseline');
        const bs = bl.createBaselineStore({ dir: store.dir }).read();
        if (bs && !bs.damaged) {
            const diff = bl.compare(bl.assess(gatherSecurity(store)), bs);
            const low = diff.changes.filter((c) => c.lowers).map((c) => c.key).concat(diff.worse.map((w) => 'control:' + w.id));
            if (low.length) { log.warn('SECURITY BASELINE: ' + low.length + ' change(s) lower protection compared with what you approved (' + low.join(', ') + '). See: vsa-idle baseline'); auditLog.append('baseline.lowered', 'service', { keys: low.slice(0, 10) }); }
        }
    } catch (err) { /* the baseline is information, it never stops the start */ }
    let wanted = config.isolateModules === false ? [] : (lockedAtStart || config.safeMode ? [] : require('../src/bundled-modules').withBuiltins(config));
    const cleanRoomState = require('../src/clean-room').createCleanRoom({ dir: store.dir }).read();
    if (cleanRoomState && wanted.length) {
        const bm = require('../src/bundled-modules');
        const cr = require('../src/clean-room').onlyShipped(wanted, Object.values(bm.BUNDLED), bm.same);
        wanted = cr.keep;
        log.warn('CLEAN ROOM is on' + (cleanRoomState.since ? ' (since ' + cleanRoomState.since + ')' : '') + ': only the modules shipped with the program start' + (cr.skipped.length ? '; NOT started: ' + cr.skipped.join(', ') : '') + '. Review them, then: vsa-idle clean-room release');
    }
    const filtered = integrity.filterModules(wanted, integ, appRoot);
    for (const s of filtered.skipped) log.warn('module ' + path.basename(s.path) + ' was NOT started: ' + s.reason + '.');
    const loaded = loadModules(filtered.keep, {
        log, events, lazy: config.lazyModules === true,
        dataDir: store.dir,
        // every module is scanned before it starts; one you added also needs your approval of these exact files (module add / approve)
        store: moduleStore,
        jit,
        // Modules always run in their own sandboxed process; they get only the capabilities the owner granted (src/capabilities.js).
        caps: buildCapabilities({ idlers, store, stats, log, sender: senderOf(store, log, governorOf(store, log)), ops: opsEngine, fileBroker: fileBrokerOf(store, log), events, intelligence: () => intelligence, broker: require('../src/network-broker').createBroker({ log, gate: (k) => governorOf(store, log).allow(k), perMinute: () => governorOf(store, log).limits().brokerPerMinute }) })
    });
    for (const r of loaded.reports || []) {
        if (r.error) log.warn('module ' + r.id + ' was NOT started: ' + r.error);
        else if (r.report.verdict === 'warnings') log.info('module ' + r.id + ': safety check passed with ' + r.report.findings.filter((f) => f.level === 'warn').length + ' warning(s); see the Modules page');
    }
    const moduleCenter = require('../src/module-center').createModuleCenter({ configFile: path.join(store.dir, 'config.json'), store: moduleStore, getLoaded: () => loaded, log });
    const observatory = require('../src/module-observatory').createObservatory({ dir: store.dir });
    const intelligence = require('../src/shared-intelligence').createIntelligence({ idlers: () => idlers, bus: events });
    if (events) require('../src/module-observatory').attachToEventBus(observatory, events);
    try { observatory.record(moduleCenter.describe()); } catch (err) { log.warn('Could not record the module manifest history: ' + err.message); }
    // The same read-only data the module capabilities give, for the API (/api/v1): masked labels, statuses, counts. No login, token or cookie.
    const readCaps = buildCapabilities({ idlers, store, stats, ops: opsEngine })({});

    const projectGroup = require('../src/project-group').createProjectGroup({ dir: store.dir, idlers, log });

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

    const applyAccountPatch = (id, patch) => {
        if (!idlers[id]) throw new Error('Invalid config: no such account.');
        if (idlers[id].quarantined) throw new Error('This account is in quarantine: its settings cannot be changed until it is released.');
        const login = idlers[id].account;
        const saved = updateAccountSettings(path.join(store.dir, 'config.json'), login, patch);
        if (Object.keys(saved).length) config.accountSettings[login] = saved; else delete config.accountSettings[login];
        // removing the hour limit starts the count from zero the next time one is set
        if (patch && patch.stopAfterHours === null && goals) { goals.reset(idlers[id].label, '*'); goals.save(); }
        reapply(idlers[id]);
        afterChange();
        log.info(idlers[id].who + ': account settings changed from the web panel');
        return saved;
    };
    // Games library extras (spec 13.9): favorites, tags, saved filters, export, copying a selection (src/library-meta.js).
    const LM = require('../src/library-meta');
    const as400 = (fn) => (...a) => { try { return fn(...a); } catch (err) { if (err instanceof RangeError) err.status = 400; throw err; } }; // a refused input is the caller's mistake, not an engine fault
    const libraryMeta = LM.createLibraryMeta({ dir: store.dir });
    const libraryContext = (id) => {
        const idler = idlers[id];
        const meta = libraryMeta.get();
        const rd = idler.farmConfInput && idler.farmConfInput.result && Array.isArray(idler.farmConfInput.result.badges) ? idler.farmConfInput.result.badges : null;
        const drops = rd && !idler.farmError ? new Map(rd.filter((b) => b && Number.isInteger(b.appid) && Number.isInteger(b.dropsRemaining)).map((b) => [b.appid, b.dropsRemaining])) : null;
        const own = config.accountSettings[idler.account] || {};
        return { meta, ctx: { favorites: meta.favorites, tags: meta.tags, selected: own.mode === 'selected' ? (own.selectedApps || []) : [], excluded: config.idle.excludeApps, playing: idler.playing || [], drops } };
    };
    const moduleMetrics = () => { const m = new Map(); for (const x of (loaded && loaded.modules) || []) { if (typeof x.metrics !== 'function') continue; try { const v = x.metrics(); if (v) m.set(x.id, v); } catch (err) { /* not measured */ } } return m; };
    const controller = {
        moduleCenter: () => moduleCenter.snapshot(),
        moduleObservatory: () => observatory.view(moduleCenter.describe(), moduleMetrics()),
        // The Oversight page (panel): Notification Center inbox, Module Observatory and Account Security Monitor, all read-only except marking or removing inbox entries.
        oversight: async () => ({
            inbox: inboxCenter ? { status: inboxCenter.status(), entries: inboxCenter.list({ limit: 50 }) } : null,
            observatory: observatory.view(moduleCenter.describe(), moduleMetrics()),
            security: await controller.accountSecurity()
        }),
        inboxOp: (op, id) => {
            if (!inboxCenter) throw new Error('The inbox is not running here.');
            if (op === 'readall') return { marked: inboxCenter.markRead(null) };
            if (op === 'read') return { marked: inboxCenter.markRead(String(id)) };
            if (op === 'remove') { inboxCenter.remove(String(id)); return { ok: true }; }
            if (op === 'clear') return { removed: inboxCenter.clear() };
            throw new Error('Unknown operation.');
        },
        rep4repInsights: () => (rep4rep ? rep4rep.insightsView() : null),
        sharedIntelligence: () => intelligence.status(),
        sharedIntelligenceClear: (source) => ({ removed: intelligence.clear(source === undefined || source === null ? null : source) }),
        accountSecurity: async () => {
            const sec = require('../src/account-security'); const rec = require('../src/recovery-key');
            const days = loginDays();
            let twofa = null; try { twofa = (await readCaps.twofa.state()).accounts; } catch (err) { twofa = null; }
            let recovery = null;
            try { const vault = require('../src/vault').getVault(); const kids = {}; for (const d of rec.DOMAINS) { try { kids[d] = vault.keyFor(d).kid; } catch (err) { kids[d] = null; } } recovery = rec.statusOf(rec.readInfo(store.dir), kids).state; } catch (err) { recovery = null; }
            return sec.build({ accounts: idlers.map((i) => ({ label: i.label, status: i.status, lastErrorKind: i.lastErrorKind, lastErrorAt: i.lastErrorAt, reconnects: i.reconnects, loginDaysLeft: days.has(i.label) ? days.get(i.label) : null, quarantined: Boolean(i.quarantined) })), twofa, recovery });
        },
        moduleSet: (id, enabled) => moduleCenter.set(id, enabled),
        apiData: {
            status: () => ({ api: 'v1', version: pkg.version, startedAt: new Date(startedAt).toISOString(), uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000), accounts: idlers.length }),
            accounts: () => readCaps.accountStatusRead.list(),
            farming: () => readCaps.farmRead.list(),
            stats: (days) => readCaps.statsRead.summary({ days })
        },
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
        removeAccount: (id, label) => opsEngine.run({ account: label, kind: 'remove', sideEffects: true, fn: () => removeAccount(id, label) }),
        resources: () => governorOf(store, log).status(),
        setResourceProfile: (name) => governorOf(store, log).setProfile(name),
        operations: () => ({ pending: opsEngine.pending(), recent: opsEngine.recent(60), needsLook: opsEngine.needsLook() }),
        cancelOperation: (id) => opsEngine.cancel(String(id)),
        forgetPreview: (id, label) => forgetService.preview(id, label),
        forgetRun: (id, label, ids) => opsEngine.run({ account: label, kind: 'forget', sideEffects: true, fn: () => forgetService.run(id, label, ids) }),
        rep4rep: () => (rep4rep ? rep4rep.snapshot() : null),
        group: () => projectGroup.snapshot(),
        groupJoin: (picks) => projectGroup.join(picks),
        rep4repUpdate: (body) => {
            if (!rep4rep) throw new Error('Not available here.');
            if (typeof body.enabled !== 'boolean') throw new Error('"enabled" must be true or false.');
            if (body.id === undefined) rep4rep.setEnabled(body.enabled);
            else {
                if (!Number.isInteger(body.id)) throw new Error('"id" must be a whole number.');
                rep4rep.setAccount(body.id, body.enabled);
            }
            return rep4rep.snapshot();
        },
        rep4repRun: () => {
            if (!rep4rep) throw new Error('Not available here.');
            rep4rep.runPass().catch((err) => log.warn('Rep4Rep: ' + String(err.message).slice(0, 160)));
            return rep4rep.snapshot();
        },
        pause: (id) => (idlers[id] ? idlers[id].pause() : null),
        farmCheckNow: (id) => (idlers[id] ? idlers[id].checkNow() : null),
        resume: (id) => {
            if (idlers[id] && idlers[id].quarantined) throw new Error('This account is in quarantine. Release it first (Overview, the account, "Release") and resume it after you checked it.');
            return idlers[id] ? idlers[id].resume() : null;
        },
        quarantine: (id, on) => {
            if (!idlers[id] || !quarantine) return null;
            const label = idlers[id].label;
            const r = on ? quarantine.add(label, 'from the panel') : quarantine.release(label);
            auditOf(store).append(on ? 'account.quarantine' : 'account.quarantine.release', 'panel', { account: label });
            if (applyQuarantine) applyQuarantine();
            return r.changed;
        },
        logs: () => ring.lines(),
        report: () => require('../src/report').panelReport(ring.lines(), { version: pkg.version, nodeVersion: process.versions.node, platform: process.platform, uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000), accounts: idlers.length }),
        library: (id) => (idlers[id] ? idlers[id].library() : null),
        libraryMeta: () => libraryMeta.get(),
        libraryMetaOp: as400((body) => {
            const op = String(body.op || '');
            let r;
            if (op === 'favorite') r = libraryMeta.setFavorite(body.appids, body.on === true);
            else if (op === 'addTag') r = libraryMeta.addTag(body.appids, body.tag);
            else if (op === 'removeTag') r = libraryMeta.removeTag(body.appids, body.tag);
            else if (op === 'deleteTag') r = libraryMeta.deleteTag(body.tag);
            else if (op === 'saveFilter') r = libraryMeta.saveFilter(body.name, body.filter);
            else if (op === 'deleteFilter') r = libraryMeta.deleteFilter(body.name);
            else if (op === 'listAdd') r = libraryMeta.listAdd(body.name, body.appids);
            else if (op === 'listRemove') r = libraryMeta.listRemove(body.name, body.appids);
            else if (op === 'note') r = libraryMeta.setNote(body.appid, body.text);
            else if (op === 'collections') r = libraryMeta.collections({});
            else if (op === 'collectionsExport') r = libraryMeta.exportCollections();
            else if (op === 'collectionsImport') r = libraryMeta.importCollections(body.text, { apply: body.apply === true, mode: body.mode });
            else throw new RangeError('unknown operation');
            libraryMeta.save();
            return { result: r, meta: libraryMeta.get() };
        }),
        // the games of one account with their flags; filter: a saved filter name or an object (src/library-meta.js)
        libraryView: as400((id, filter) => {
            if (!idlers[id]) return null;
            const { meta, ctx } = libraryContext(id);
            const spec = typeof filter === 'string' && filter ? (Object.prototype.hasOwnProperty.call(meta.filters, filter) ? meta.filters[filter] : undefined) : filter;
            if (typeof filter === 'string' && filter && !spec) throw new RangeError('no such saved filter');
            const all = idlers[id].library();
            const list = spec ? LM.applyFilter(all, spec, ctx) : all;
            const fav = new Set(meta.favorites);
            return { total: all.length, dropsKnown: Boolean(ctx.drops), games: list.map((g) => ({ appid: g.appid, name: g.name, favorite: fav.has(g.appid), tags: libraryMeta.tagsOf(g.appid), selected: ctx.selected.includes(g.appid), excluded: ctx.excluded.includes(g.appid), playing: ctx.playing.includes(g.appid), drops: ctx.drops && ctx.drops.has(g.appid) ? ctx.drops.get(g.appid) : null })) };
        }),
        libraryExport: as400((id, format, filter) => {
            if (!idlers[id]) return null;
            const { meta, ctx } = libraryContext(id);
            const spec = filter ? (Object.prototype.hasOwnProperty.call(meta.filters, filter) ? meta.filters[filter] : undefined) : null;
            if (filter && !spec) throw new RangeError('no such saved filter');
            const all = idlers[id].library();
            return LM.exportGames(spec ? LM.applyFilter(all, spec, ctx) : all, format);
        }),
        // copies the "selected games" of one account to another; only games the target owns are kept
        copySelection: as400((fromId, toId) => {
            if (!idlers[fromId] || !idlers[toId]) throw new Error('Invalid config: no such account.');
            if (fromId === toId) throw new RangeError('choose two different accounts');
            const src = config.accountSettings[idlers[fromId].account];
            if (!src || src.mode !== 'selected' || !Array.isArray(src.selectedApps) || !src.selectedApps.length) throw new RangeError('the source account has no selected games');
            const r = LM.copySelection(src.selectedApps, idlers[toId].library().map((g) => g.appid));
            if (!r.apps.length) throw new RangeError('the target account owns none of those games');
            applyAccountPatch(toId, { mode: 'selected', selectedApps: r.apps });
            return { copied: r.copied, skipped: r.skipped.length };
        }),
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
        updateAccountSettings: (id, patch) => applyAccountPatch(id, patch),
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

    let webTls = null;
    if (config.web.tls) {
        try {
            webTls = { cert: fs.readFileSync(config.web.tls.cert), key: fs.readFileSync(config.web.tls.key) };
        } catch (err) {
            log.error('web panel: cannot read the TLS certificate or key (' + (err.code || 'error') + '). The panel stays off; idling continues.');
            return;
        }
    }

    const panel = createWebServer({
        controller,
        token,
        auth: webAuth,
        readAuth: () => store.getWebAuth(),
        readUsers: () => store.getWebUsers(),
        audit: require('../src/web/audit').createAudit({ dir: store.dir }),
        onAuthUpgrade: (hash) => store.renewWebAuthHash(hash),
        modules: loaded.modules,
        jit,
        lockdown,
        onLockdown: () => runLockdown(),
        securityLog: (ev, actor, data) => auditOf(store).append(ev, actor, data),
        host: config.web.host,
        port: config.web.port,
        allowedHosts: config.web.allowedHosts,
        secureCookie: config.web.secureCookie,
        tls: webTls,
        behindTlsProxy: config.web.behindTlsProxy,
        insecureHttp: config.web.insecureHttp,
        iconDir: store.dir,
        apiTokens,
        log
    });

    if (!isLoopbackHost(config.web.host)) {
        log.warn(webTls || config.web.behindTlsProxy
            ? 'web panel: "' + config.web.host + '" is not a loopback address; ' + (webTls ? 'it serves HTTPS itself.' : 'it only accepts requests that a local TLS proxy marks as HTTPS.')
            : 'web panel: "' + config.web.host + '" is not a loopback address and the panel speaks plain HTTP (web.insecureHttp is on). Prefer TLS or an SSH tunnel.');
    }

    // Every 10 minutes: a module whose files changed while running is stopped; a new difference is reported once.
    let lastIntegSig = integ.state === 'differs' ? JSON.stringify(integ.differences.map((d) => d.file + d.kind)) : '';
    setInterval(() => {
        let r;
        try { r = integrity.verify(appRoot); } catch (err) { return; }
        const sig = r.state === 'differs' ? JSON.stringify(r.differences.map((d) => d.file + d.kind)) : '';
        if (sig === lastIntegSig) return;
        lastIntegSig = sig;
        reportIntegrity(r);
        for (const m of loaded.modules) {
            if ((r.allModules || r.affectedModules.includes(m.id)) && typeof m.revoke === 'function') {
                m.revoke({ stop: true }).then(() => log.warn('module ' + m.id + ' was stopped: its files changed while it ran.')).catch(() => {});
            }
        }
    }, 600000).unref();

    // The lockdown flag is a file; the service applies it (once per lockdown) when it appears, whoever wrote it: the command line or the panel.
    let appliedSince = null;
    let applying = false;
    async function runLockdown() {
        if (applying) return;
        applying = true;
        try {
            const report = await require('../src/lockdown').applyLockdown({ modules: loaded.modules, jit, apiTokens, signOutAll: () => panel.signOutAll() });
            report.version = pkg.version;
            lockdown.saveReport(report);
            require('../src/audit-log').createAuditLog({ dir: store.dir, vault: require('../src/vault').getVault() }).append('lockdown.applied', 'service', { allConfirmed: report.allConfirmed, steps: report.steps.map((s) => s.step + '=' + s.status) });
            try { lockdown.writeIncident(report); } catch (err) { /* the report file exists anyway */ }
            appliedSince = (lockdown.active() || {}).since;
            log.warn('EMERGENCY LOCKDOWN applied: ' + report.steps.map((s) => s.step + '=' + s.status).join(', '));
        } catch (err) {
            log.error('lockdown could not be applied completely: ' + String(err.message).slice(0, 120));
        } finally { applying = false; }
    }
    setInterval(() => {
        const on = lockdown.active();
        if (on && on.since !== appliedSince) runLockdown();
        else if (!on) appliedSince = null;
    }, 1000).unref();
    if (lockedAtStart) runLockdown();

    panel.listen().then((addr) => {
        const shown = addr.family === 'IPv6' ? '[' + addr.address + ']' : addr.address;
        log.info('web panel: http://' + shown + ':' + addr.port + '/ (' + (webAuth ? 'sign in as ' + webAuth.username : 'access token: vsa-idle web-token') + ')');
        // The token goes to this terminal only, never into the log that the panel shows, and not into a pipe or a service journal.
        if (!webAuth && process.stdout.isTTY) console.log('Access token for this run: ' + token);
    }).catch((err) => {
        log.error('web panel could not start (' + (err && err.code ? err.code : err.message) + '). Idling continues without it.');
    });

    process.on('exit', () => {
        try { panel.server.close(); } catch (e) { /* already closed */ }
        loaded.modules.forEach((m) => { try { m.stop(); } catch (e) { /* already stopped */ } });
    });
}

async function cmdWebPassword(args, store) {
    const { checkUsername, checkPassword, passwordAdvice } = require('../src/web/auth');
    const unknown = args.filter((a) => a !== '--remove');
    if (unknown.length) fail('Usage: vsa-idle web-password [--remove]', 2);

    if (args.includes('--remove')) {
        auditOf(store).append('panel.password.remove', 'cli', {});
        console.log(store.clearWebAuth() ? 'The panel user name and password were removed. The panel uses the access token again.' : 'No panel user name and password were set.');
        return;
    }

    const current = store.getWebAuth();
    const username = await promptLine('Panel user name' + (current ? ' [' + current.username + ']' : '') + ': ') || (current && current.username);
    try { checkUsername(username); } catch (err) { fail(err.message, 2); }

    const password = await promptHidden('Panel password (this is NOT your Steam password): ');
    try { checkPassword(password, username); } catch (err) { fail(err.message, 2); }
    for (const tip of passwordAdvice(password, username)) console.log('Note: ' + tip + '.');
    const again = await promptHidden('Repeat the password: ');
    if (again !== password) fail('The two passwords are not the same.', 2);

    store.setWebAuth(username, password);
    auditOf(store).append('panel.password.set', 'cli', { user: username });
    console.log('Saved (as a salted hash). Restart vsa-idle; the panel then asks for this user name and password instead of the token.');
}

// Other people for the panel (spec 12.10): roles owner (the panel password user), administrator, operator, viewer, auditor.
async function cmdWebUser(args, store) {
    const usersLib = require('../src/web/users');
    const { checkPassword, passwordAdvice } = require('../src/web/auth');
    const sub = args[0];
    const owner = store.getWebAuth();
    const takeFlag = (name) => { const i = args.indexOf(name); return i === -1 ? null : (args[i + 1] || ''); };
    const list = store.getWebUsers();
    if (sub === 'list' || sub === undefined) {
        console.log('owner     ' + (owner ? owner.username : '(no panel password set: the panel uses the access token, and there are no other people)'));
        for (const u of list) console.log(u.role.padEnd(13) + u.username.padEnd(20) + 'accounts: ' + (u.accounts.length ? u.accounts.join(', ') : 'none yet') + '   since ' + (u.createdAt || '?'));
        if (!list.length) console.log('No other people. Add one: vsa-idle web-user add NAME --role viewer|operator|auditor|administrator [--accounts LABEL,LABEL | --accounts "*"]');
        return;
    }
    if (!owner) fail('Set the owner\'s panel user name and password first (vsa-idle web-password); other people sign in the same way.', 2);
    const name = args[1];
    if (!name || name.startsWith('--')) fail('Usage: vsa-idle web-user list | add NAME --role ROLE [--accounts LIST] | set NAME [--role ROLE] [--accounts LIST] [--password] | remove NAME', 2);
    const accounts = takeFlag('--accounts');
    const accountList = accounts === null ? undefined : accounts.split(',').map((x) => x.trim()).filter(Boolean);
    try {
        if (sub === 'add') {
            const role = takeFlag('--role');
            if (!role) fail('Give a role: --role ' + usersLib.ASSIGNABLE.join('|'), 2);
            const password = await promptHidden('Password for ' + name + ' (not a Steam password): ');
            try { checkPassword(password, name); } catch (err) { fail(err.message, 2); }
            for (const tip of passwordAdvice(password, name)) console.log('Note: ' + tip + '.');
            if ((await promptHidden('Repeat the password: ')) !== password) fail('The two passwords are not the same.', 2);
            store.setWebUsers(usersLib.add(list, { username: name, password, role, accounts: accountList || [], ownerName: owner.username }));
            auditOf(store).append('panel.user.add', 'cli', { user: name, role });
            console.log('Added ' + name + ' as ' + role + '. Accounts: ' + ((accountList || []).join(', ') || 'none yet (an operator or viewer sees nothing until accounts are assigned)') + '. The person is signed in as soon as the password is right; no restart is needed.');
            return;
        }
        if (sub === 'set') {
            const patch = {};
            const role = takeFlag('--role');
            if (role !== null) patch.role = role;
            if (accountList !== undefined) patch.accounts = accountList;
            if (args.includes('--password')) {
                const password = await promptHidden('New password for ' + name + ': ');
                try { checkPassword(password, name); } catch (err) { fail(err.message, 2); }
                if ((await promptHidden('Repeat the password: ')) !== password) fail('The two passwords are not the same.', 2);
                patch.password = password;
            }
            if (!Object.keys(patch).length) fail('Nothing to change: use --role, --accounts or --password.', 2);
            store.setWebUsers(usersLib.update(list, name, patch));
            auditOf(store).append('panel.user.change', 'cli', { user: name, role: patch.role, changed: Object.keys(patch) });
            console.log('Changed ' + name + '. Their open sessions end within a few seconds.');
            return;
        }
        if (sub === 'remove') {
            store.setWebUsers(usersLib.remove(list, name));
            auditOf(store).append('panel.user.remove', 'cli', { user: name });
            console.log('Removed ' + name + '. Their open sessions end within a few seconds.');
            return;
        }
    } catch (err) { fail(err.message, 2); }
    fail('Usage: vsa-idle web-user list | add NAME --role ROLE [--accounts LIST] | set NAME [--role ROLE] [--accounts LIST] [--password] | remove NAME', 2);
}

function cmdWebToken(args, store) {
    const rotate = args.includes('--new');
    const unknown = args.filter((a) => a !== '--new');
    if (unknown.length) fail('Usage: vsa-idle web-token [--new]', 2);

    console.log(store.getWebToken({ rotate }));
    if (rotate) console.error('A new token was created. Restart vsa-idle so the panel uses it; old browser sessions stay valid until the restart.');
}

// "Forget account" with the program stopped (spec 4.13). With the program running, use the panel (Accounts: Forget data).
async function cmdForget(args, store) {
    const usage = 'Usage: vsa-idle forget ACCOUNT [--yes] [--keep CATEGORY,CATEGORY]   (categories: ' + require('../src/forget').CATEGORY_IDS.join(', ') + ')';
    const rest = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--keep');
    const yes = args.includes('--yes');
    const keepAt = args.indexOf('--keep');
    const keep = keepAt >= 0 && args[keepAt + 1] ? args[keepAt + 1].split(',').map((x) => x.trim()) : [];
    if (rest.length !== 1 || args.some((a) => a.startsWith('--') && !['--yes', '--keep'].includes(a))) fail(usage, 2);
    const account = rest[0];
    const forget = require('../src/forget');
    const unknown = keep.filter((k) => !forget.CATEGORY_IDS.includes(k));
    if (unknown.length) fail('Unknown category: ' + unknown.join(', ') + '. ' + usage, 2);
    const holder = require('../src/run-lock').holder(store.dir);
    if (holder) fail('vsa-idle is running (process ' + holder.pid + '). Use the panel (Overview, the account, "Forget data"), or stop the service first: the running program would write its own copy of the statistics and goals back.', 2);
    const known = store.listAccounts();
    const hasOtherData = require('../r4r/steam-2fa/src/store');
    if (!known.includes(account) && !hasOtherData.hasAccountSecrets(account)) fail('No saved login or authenticator for that account.', 2);
    const { createStats } = require('../src/stats');
    const { createGoals } = require('../src/goals');
    const config = loadConfig(path.join(store.dir, 'config.json'));
    const svc = forget.createForgetService({
        store, dir: store.dir, getConfig: () => config,
        stats: createStats({ file: path.join(store.dir, 'stats.json') }),
        goals: createGoals({ file: path.join(store.dir, 'goals.json') }),
        accountIdOf: require('../src/capabilities').accountIdFactory(store.dir),
        guardStore: hasOtherData, avatarsDir: null, redactor: require('../src/redact')
    });
    const show = (p) => {
        console.log('Account ' + p.account + ' (masked). Data found on this machine:');
        for (const c of p.categories) {
            if (c.present) console.log('  - ' + c.title + (keep.includes(c.id) ? ' [kept]' : '') + ': ' + c.detail + (c.risk ? '\n      WARNING: ' + c.risk : ''));
            else if (c.blocked) console.log('  - ' + c.title + ': not changed (' + c.blocked + ')');
        }
        console.log('\nWhat this program cannot remove:');
        p.external.forEach((x) => console.log('  * ' + x));
    };
    const p = svc.previewOffline(account);
    show(p);
    const ids = p.categories.filter((c) => c.present && !keep.includes(c.id)).map((c) => c.id);
    if (!ids.length) { console.log('\nNothing to remove.'); return; }
    if (!yes) {
        const answer = await require('../src/prompt').promptLine('\nType FORGET to delete the data above (anything else cancels): ');
        if (answer !== 'FORGET') { console.log('Cancelled. Nothing was changed.'); return; }
    }
    const result = svc.runOffline(account, ids, {
        clearSettings: () => {
            const keys = {};
            Object.keys(config.accountSettings[account] || {}).forEach((k) => { keys[k] = null; });
            updateAccountSettings(path.join(store.dir, 'config.json'), account, keys);
        }
    });
    console.log('');
    result.done.forEach((d) => console.log((d.ok ? '[ OK ] ' : '[FAIL] ') + d.title + ': ' + d.detail));
    console.log('\nDone for what is listed above. This does not erase copies outside this folder (see the list of what the program cannot remove).');
    if (result.done.some((d) => !d.ok)) process.exitCode = 1;
}

function cmdLogout(args, store) {
    if (!args[0]) fail('Usage: vsa-idle logout ACCOUNT', 2);
    const removed = store.removeToken(args[0]);
    console.log(removed
        ? 'Saved login removed from this machine. To end the session on Steam\'s side, use "Sign out of all other devices" in Steam account settings.'
        : 'No saved login for that account.');
}

function printModuleReport(report) {
    const { summarize } = require('../src/module-scan');
    const sum = summarize(report);
    console.log('Module: ' + (report.title || '?') + ' (' + (report.id || '?') + ')' + (report.version ? ' ' + report.version : '') + ' - ' + report.files + ' file(s), ' + report.bytes + ' bytes, hash ' + (report.hash || '').slice(0, 16));
    console.log('Asks for: ' + (report.needs.length ? report.needs.join(', ') : 'nothing') + (report.network.length ? '   Network: ' + report.network.join(', ') : '   Network: none declared'));
    for (const f of report.findings) {
        console.log('  ' + (f.level === 'block' ? 'BLOCK' : f.level === 'warn' ? 'warn ' : 'info ') + '  ' + (f.file ? f.file + (f.line ? ':' + f.line : '') + '  ' : '') + f.message);
    }
    console.log('Result: ' + (sum.verdict === 'blocked' ? 'BLOCKED (' + sum.blocks + '). It will not be started.' : sum.verdict === 'warnings' ? 'no blocking problem, ' + sum.warnings + ' warning(s) to read above.' : 'no known violation found.'));
    console.log(report.note);
}

// Emergency Lockdown (spec 12.1). "vsa-idle lockdown [--reason TEXT]" closes access now; "status" shows it; "release" (only here, never in the panel) ends it.
async function cmdLockdown(args, store) {
    const { createLockdown, STATUS } = require('../src/lockdown');
    const lk = createLockdown({ dir: store.dir });
    const sub = args[0] && !args[0].startsWith('--') ? args[0] : 'on';
    const show = (report) => {
        for (const s of report.steps) console.log('  ' + (s.status === STATUS.CONFIRMED ? '[confirmed]  ' : s.status === STATUS.NONE ? '[nothing]    ' : s.status === STATUS.UNCONFIRMED ? '[UNCONFIRMED]' : '[FAILED]     ') + ' ' + s.step + ': ' + s.detail);
    };
    if (sub === 'status') {
        const on = lk.active();
        if (!on) { console.log('Emergency Lockdown is off.'); return; }
        console.log('Emergency Lockdown is ON since ' + (on.since ? new Date(on.since).toISOString() : 'an unknown time') + (on.reason ? ' (' + on.reason + ')' : '') + '.');
        const r = lk.readReport();
        if (r) show(r); else console.log('  The running service has not reported yet (or no service is running).');
        return;
    }
    if (sub === 'release') {
        const was = lk.release();
        auditOf(store).append('lockdown.release', 'cli', { was });
        console.log(was ? 'Lockdown ended. Panel and API answer again. Modules stay stopped and API tokens stay revoked: restart the service, make new tokens, sign in again.' : 'Lockdown was not on.');
        return;
    }
    if (sub !== 'on') fail('Usage: vsa-idle lockdown [on [--reason TEXT] | status | release]', 2);
    const at = args.indexOf('--reason');
    const state = lk.engage({ reason: at !== -1 ? args[at + 1] || '' : '', by: 'cli' });
    auditOf(store).append('lockdown.on', 'cli', { reason: at !== -1 ? args[at + 1] || '' : '' });
    console.log('Emergency Lockdown is ON. The panel and the API refuse every request now (the service notices within about a second).');
    // This process closes what it can reach by itself (the token file); the running service closes the rest and reports.
    const steps = [];
    try {
        const tokens = require('../src/api-tokens').createApiTokens({ dir: store.dir });
        const before = tokens.list();
        for (const t of before) tokens.revoke(t.id);
        const left = tokens.list().length;
        steps.push({ step: 'api tokens (this command)', status: left === 0 ? (before.length ? STATUS.CONFIRMED : STATUS.NONE) : STATUS.UNCONFIRMED, detail: before.length + ' revoked' + (left ? ', ' + left + ' left' : '') });
    } catch (err) { steps.push({ step: 'api tokens (this command)', status: STATUS.FAILED, detail: String(err.message).slice(0, 120) }); }
    const running = require('../src/run-lock').holder(store.dir);
    let service = null;
    if (running) {
        for (let i = 0; i < 20 && !service; i++) {
            await new Promise((r) => setTimeout(r, 500));
            const r = lk.readReport();
            if (r && r.at >= state.since) service = r;
        }
        if (service) steps.push(...service.steps);
        else steps.push({ step: 'running service (pid ' + running.pid + ')', status: STATUS.UNCONFIRMED, detail: 'it did not report within 10 s; the panel is closed by the flag, but module processes may still run. Check "vsa-idle lockdown status".' });
    } else {
        steps.push({ step: 'running service', status: STATUS.NONE, detail: 'none is running, so no module process or session exists; the flag keeps the next start closed' });
    }
    const report = { at: Date.now(), version: pkg.version, steps, allConfirmed: steps.every((s) => s.status === STATUS.CONFIRMED || s.status === STATUS.NONE) };
    show(report);
    try { console.log('Incident record: incidents/' + lk.writeIncident(report) + ' (times and results only, no secret).'); } catch (err) { console.log('Incident record could not be written: ' + String(err.message).slice(0, 100)); }
    console.log('Not touched: the Vault, the Steam logins, your data. Accounts that already idle keep idling. To end it: vsa-idle lockdown release');
    if (!report.allConfirmed) process.exitCode = 3;
}

// Safe Mode (spec 12.2): diagnosis only. Starts nothing, opens no connection, never creates a key.
async function cmdSafeMode(args, store) {
    const sm = require('../src/safe-mode');
    const { getVault } = require('../src/vault');
    const known = new Set(['--restore-config', '--json']);
    const di = args.indexOf('--disable-module');
    const rest = args.filter((a, i) => !(a === '--disable-module' || (di !== -1 && i === di + 1)));
    const bad = rest.filter((a) => !known.has(a));
    if (bad.length) fail('Usage: vsa-idle safe-mode [--restore-config] [--disable-module KEY] [--json]', 2);
    const configFile = path.join(store.dir, 'config.json');
    const rows = [];
    const running = require('../src/run-lock').holder(store.dir);
    if (running) rows.push({ name: 'service', ok: false, detail: 'a service is running (pid ' + running.pid + '). Stop it before you change anything; the checks below are read-only.' });

    const actions = [];
    if (rest.includes('--restore-config')) {
        if (running) fail('Stop the service first.');
        try { actions.push('config restored from config.json.last-good; the broken file was kept as ' + sm.restoreConfig(configFile)); } catch (err) { fail(err.message); }
    }
    if (di !== -1) {
        if (running) fail('Stop the service first.');
        try {
            const mstore = require('../src/module-store').createModuleStore({ dir: store.dir });
            const center = require('../src/module-center').createModuleCenter({ configFile, store: mstore, getLoaded: () => ({ modules: [], problems: [] }) });
            center.set(args[di + 1], false);
            actions.push('module ' + args[di + 1] + ' switched off');
        } catch (err) { fail('Could not switch the module off: ' + err.message); }
    }

    rows.push(sm.checkConfig(configFile, loadConfig));
    for (const r of sm.checkKeys(getVault(), [store.dir, backupDirs(store).r4rConfig])) rows.push(r);
    const cfg = (() => { try { return loadConfig(configFile); } catch (err) { return null; } })();
    rows.push(sm.checkBackups(cfg && cfg.backup && cfg.backup.dir ? cfg.backup.dir : path.join(store.dir, 'backups')));
    try {
        const listed = (require('../src/bundled-modules').readRaw(configFile).modules || []).filter((m) => m && typeof m.path === 'string');
        rows.push({ name: 'modules', ok: true, detail: listed.length ? listed.map((m) => path.basename(m.path) + (m.enabled === false ? ' (off)' : ' (on)')).join(', ') : 'none listed' });
    } catch (err) { rows.push({ name: 'modules', ok: false, detail: 'the module list cannot be read' }); }
    const lock = require('../src/lockdown').createLockdown({ dir: store.dir }).active();
    rows.push({ name: 'lockdown', ok: !lock, detail: lock ? 'ON since ' + new Date(lock.since).toISOString() + ' (vsa-idle lockdown release)' : 'off' });

    if (rest.includes('--json')) { console.log(JSON.stringify({ rows, actions }, null, 2)); return; }
    console.log('Safe Mode: nothing was started, no connection was made, no key was created.');
    for (const r of rows) console.log('  ' + (r.ok ? '[ok]  ' : '[PROBLEM]') + ' ' + r.name + ': ' + r.detail);
    for (const a of actions) console.log('  done: ' + a);
    const cfgRow = rows.find((r) => r.name === 'config');
    if (cfgRow && !cfgRow.ok && cfgRow.canRestore) console.log('The config is damaged. Put the previous one back: vsa-idle safe-mode --restore-config');
    if (rows.some((r) => r.name.startsWith('key:') && !r.ok)) console.log('A key is missing or unsafe. Do NOT start the service until you found the key: a new empty Vault would not open your sealed data. Recovery: vsa-idle vault recovery check FILE, then vault recovery restore FILE.');
    console.log('To run the service with no module, no account and no connection: vsa-idle run --safe');
    if (rows.some((r) => !r.ok && r.name !== 'backups')) process.exitCode = 3;
}

// The local tamper-evident log (src/audit-log.js). Never throws into the operation it records.
function auditOf(store) {
    const { createAuditLog } = require('../src/audit-log');
    const { getVault } = require('../src/vault');
    return createAuditLog({ dir: store.dir, vault: getVault() });
}

function cmdAudit(args, store) {
    const log = auditOf(store);
    const sub = args[0] || 'verify';
    if (sub === 'verify') {
        const at = args.indexOf('--anchor');
        const v = log.verify({ anchor: at !== -1 ? args[at + 1] : null });
        console.log('Audit log: ' + v.entries + ' entr' + (v.entries === 1 ? 'y' : 'ies') + ', chain: ' + (v.modes.join('+') || 'empty') + (v.anchored ? ', checked against your anchor' : ', NOT checked against an anchor (a cut-off end cannot show without one)') + '.');
        for (const p of v.problems) console.log('  [PROBLEM] ' + (p.line ? 'line ' + p.line + ': ' : '') + p.reason);
        if (v.unverifiable) console.log('  [UNVERIFIED] ' + v.unverifiable + ' entr' + (v.unverifiable === 1 ? 'y was' : 'ies were') + ' sealed with the Vault key, which cannot be read now, so they could not be checked.');
        if (v.ok) console.log('  [ok] every line follows the one before it and matches its mac. This does not protect against someone who controls this machine; keep an anchor elsewhere: vsa-idle audit anchor');
        if (!v.ok) process.exitCode = 3;
        return;
    }
    if (sub === 'anchor') { const a = log.anchor(); console.log(a.text + (a.intact ? '' : '   (the chain is already damaged)')); console.log('Write this line down somewhere else. Later: vsa-idle audit verify --anchor ' + a.text.slice(0, 12) + '...'); return; }
    if (sub === 'list') { const n = Number(args[1]) || 30; for (const e of log.list(n)) console.log(e.n + '  ' + e.t + '  ' + e.ev + '  (' + e.actor + ')  ' + JSON.stringify(e.d)); return; }
    if (sub === 'export') {
        const out = args[1];
        if (!out) fail('Usage: vsa-idle audit export FILE', 2);
        if (fs.existsSync(out)) fail(out + ' already exists.', 2);
        const r = log.exportTo(out);
        console.log('Exported ' + r.count + ' entries to ' + out + (r.signed ? ' (signed with an HMAC of the Vault key)' : ' (NOT signed: the Vault key is not available)') + '.');
        return;
    }
    fail('Usage: vsa-idle audit [verify [--anchor COUNT:HEAD] | anchor | list [N] | export FILE]', 2);
}

// Account Quarantine (spec 12.9). Works on the file, so it also works while the service runs (it applies the file within about a second).
function cmdQuarantine(args, store) {
    const q = require('../src/quarantine');
    const qs = q.createQuarantine({ dir: store.dir });
    const sub = args[0] || 'list';
    try {
        if (sub === 'list') {
            const cur = qs.read();
            if (!cur.ok) { console.log('quarantine.json cannot be read. Nothing is released because of that; fix or restore the file.'); process.exitCode = 3; return; }
            const labels = Object.keys(cur.accounts);
            if (!labels.length) { console.log('No account is in quarantine.'); return; }
            for (const l of labels) console.log(l + '  since ' + new Date(cur.accounts[l].since).toISOString() + (cur.accounts[l].reason ? '  (' + cur.accounts[l].reason + ')' : ''));
            return;
        }
        if (sub === 'add' || sub === 'release') {
            const rest = args.slice(1).filter((a, i, all) => a !== '--reason' && all[i - 1] !== '--reason');
            if (rest.length !== 1) fail('Usage: vsa-idle quarantine add LABEL [--reason TEXT] | release LABEL | list   (LABEL is the masked name that "vsa-idle status" shows)', 2);
            // accept the real login too: it is turned into the masked label here
            const known = store.listAccounts().find((n) => n === rest[0]);
            const label = known ? maskLogin(known) : rest[0];
            const at = args.indexOf('--reason');
            const r = sub === 'add' ? qs.add(label, at !== -1 ? args[at + 1] || '' : '') : qs.release(label);
            auditOf(store).append(sub === 'add' ? 'account.quarantine' : 'account.quarantine.release', 'cli', { account: label });
            console.log(sub === 'add'
                ? (r.changed ? label + ' is in quarantine: its work stops, modules cannot see it, nothing new is accepted for it. Its data stays. Release: vsa-idle quarantine release ' + label : label + ' was already in quarantine.')
                : (r.changed ? label + ' is released. It stays PAUSED: resume it (panel or restart) after you checked it.' : label + ' was not in quarantine.'));
            return;
        }
    } catch (err) { fail(err.message); }
    fail('Usage: vsa-idle quarantine [list | add LABEL [--reason TEXT] | release LABEL]', 2);
}

// Account Decommission (spec 12.9): an orderly removal of one account from this machine, with scope shown first, a confirmation, a check afterwards and a report.
async function cmdDecommission(args, store) {
    const usage = 'Usage: vsa-idle decommission ACCOUNT [--export-stats FILE] [--keep CATEGORY,CATEGORY] [--yes]   (service stopped; categories: ' + require('../src/forget').CATEGORY_IDS.join(', ') + ')';
    const valued = ['--export-stats', '--keep'];
    const rest = args.filter((a, i) => !a.startsWith('--') && !valued.includes(args[i - 1]));
    if (rest.length !== 1 || args.some((a) => a.startsWith('--') && !['--yes', ...valued].includes(a))) fail(usage, 2);
    const account = rest[0];
    const val = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
    const exportTo = val('--export-stats');
    const keep = val('--keep') ? val('--keep').split(',').map((x) => x.trim()) : [];
    const forget = require('../src/forget');
    const unknown = keep.filter((k) => !forget.CATEGORY_IDS.includes(k));
    if (unknown.length) fail('Unknown category: ' + unknown.join(', ') + '. ' + usage, 2);
    const holder = require('../src/run-lock').holder(store.dir);
    if (holder) fail('vsa-idle is running (process ' + holder.pid + '). Stop it first (sudo systemctl stop vsa-idle): a running program would write the data back.');
    const hasOtherData = require('../r4r/steam-2fa/src/store');
    if (!store.listAccounts().includes(account) && !hasOtherData.hasAccountSecrets(account)) fail('No saved login or authenticator for that account.', 2);
    if (exportTo && fs.existsSync(exportTo)) fail(exportTo + ' already exists; choose another name.', 2);
    const label = maskLogin(account);
    const { createStats } = require('../src/stats');
    const { createGoals } = require('../src/goals');
    const config = loadConfig(path.join(store.dir, 'config.json'));
    const statsStore = createStats({ file: path.join(store.dir, 'stats.json') });
    const svc = forget.createForgetService({
        store, dir: store.dir, getConfig: () => config, stats: statsStore, goals: createGoals({ file: path.join(store.dir, 'goals.json') }),
        accountIdOf: require('../src/capabilities').accountIdFactory(store.dir), guardStore: hasOtherData, avatarsDir: null, redactor: require('../src/redact')
    });

    const p = svc.previewOffline(account);
    console.log('Decommission of ' + label + '. This is what is on this machine for it:');
    for (const c of p.categories) {
        if (c.present) console.log('  - ' + c.title + (keep.includes(c.id) ? ' [kept]' : ' [will be deleted]') + ': ' + c.detail + (c.risk ? '\n      WARNING: ' + c.risk : ''));
        else if (c.blocked) console.log('  - ' + c.title + ': not changed (' + c.blocked + ')');
    }
    if (exportTo) console.log('  - Statistics of this account will first be written to ' + exportTo + ' (counters only: no login, no token).');
    console.log('What this program cannot remove:');
    p.external.forEach((x) => console.log('  * ' + x));
    console.log('This also ends the saved login: to use the account again you sign in again. The Steam account itself is not touched.');
    const ids = p.categories.filter((c) => c.present && !keep.includes(c.id)).map((c) => c.id);
    if (!ids.length) { console.log('\nNothing to remove.'); return; }
    if (!args.includes('--yes')) {
        const answer = await require('../src/prompt').promptLine('\nType DECOMMISSION to continue (anything else cancels): ');
        if (answer !== 'DECOMMISSION') { console.log('Cancelled. Nothing was changed.'); return; }
    }
    const report = { at: new Date().toISOString(), version: pkg.version, account: label, steps: [], kept: keep };
    if (exportTo) {
        try {
            const summary = statsStore.summary(90);
            const mine = summary.accounts.filter((a) => a.account === label);
            fs.writeFileSync(exportTo, JSON.stringify({ exportedAt: report.at, account: label, days: summary.days, counters: mine }, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
            report.steps.push({ step: 'export statistics', ok: true, detail: mine.length ? 'counters of the last 90 days written' : 'no counters for this account' });
        } catch (err) {
            report.steps.push({ step: 'export statistics', ok: false, detail: String(err.message).slice(0, 100) });
            console.log('[FAIL] The export failed (' + report.steps[0].detail + '). Nothing was deleted.');
            process.exitCode = 1;
            return;
        }
    }
    const result = svc.runOffline(account, ids, {
        clearSettings: () => {
            const keys = {};
            Object.keys(config.accountSettings[account] || {}).forEach((k) => { keys[k] = null; });
            updateAccountSettings(path.join(store.dir, 'config.json'), account, keys);
        }
    });
    for (const d of result.done) report.steps.push({ step: d.title, ok: d.ok, detail: String(d.detail).slice(0, 120) });
    // the entry in quarantine.json (if any) goes with the account
    try { require('../src/quarantine').createQuarantine({ dir: store.dir }).release(label); } catch (err) { /* nothing to release */ }
    // check: what is still there that was not kept
    const after = svc.previewOffline(account);
    const left = after.categories.filter((c) => c.present && !keep.includes(c.id)).map((c) => c.title);
    report.remaining = left;
    report.verified = left.length === 0 && result.done.every((d) => d.ok);
    report.external = p.external;
    result.done.forEach((d) => console.log((d.ok ? '[ OK ] ' : '[FAIL] ') + d.title + ': ' + d.detail));
    console.log(left.length ? '\nCHECK FAILED: still present: ' + left.join(', ') : '\nChecked again: nothing of this account is left except what you kept.');
    const folder = path.join(store.dir, 'incidents');
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    const file = 'decommission-' + report.at.replace(/[:.]/g, '-') + '.json';
    fs.writeFileSync(path.join(folder, file), JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
    auditOf(store).append('account.decommission', 'cli', { account: label, verified: report.verified, kept: keep });
    console.log('Report: incidents/' + file + ' (masked name, results, what the program cannot remove; no secret). Copies outside this folder (backups you made, your Telegram chat) are not touched.');
    if (!report.verified) process.exitCode = 1;
}

// What the account operation engine recorded (src/account-ops.js). Reads the history file; works while the service runs.
function recoveryFacts(store) {
    const { getVault } = require('../src/vault');
    const vault = getVault();
    const rec = require('../src/recovery-key');
    let config = null;
    try { config = loadConfig(path.join(store.dir, 'config.json')); } catch (err) { config = null; }
    const facts = { now: Date.now(), backup: { enabled: false, count: 0, lastAt: null, everyDays: 1, sameDisk: null }, recovery: 'none', keysApart: null, integrity: null, journalInterrupted: 0, baselineApproved: false, cleanRoom: false };
    try {
        const st = createAutoBackupFor(store, config).status();
        facts.backup = { enabled: st.enabled, count: st.count, lastAt: st.lastAt, everyDays: st.everyDays, sameDisk: null };
        const folder = path.resolve((config && config.backup && config.backup.dir) || path.join(store.dir, 'backups'));
        if (st.count) { try { facts.backup.sameDisk = fs.statSync(folder).dev === fs.statSync(store.dir).dev; } catch (err) { /* unknown */ } }
    } catch (err) { /* no backup information */ }
    try {
        const kids = {};
        for (const d of rec.DOMAINS) { try { kids[d] = vault.keyFor(d).kid; } catch (err) { kids[d] = null; } }
        facts.recovery = rec.statusOf(rec.readInfo(store.dir), kids).state;
        const rows = vault.status({ dataDirs: [store.dir, backupDirs(store).r4rConfig] });
        facts.keysApart = rows.every((r) => r.ok || !r.kid);
    } catch (err) { /* unknown */ }
    try { facts.integrity = require('../src/integrity').verify(path.join(__dirname, '..')).state; } catch (err) { /* unknown */ }
    try { facts.journalInterrupted = journalOf(store).needsLook().length; } catch (err) { /* none */ }
    try { const b = require('../src/baseline').createBaselineStore({ dir: store.dir }).read(); facts.baselineApproved = Boolean(b && !b.damaged); } catch (err) { /* none */ }
    try { facts.cleanRoom = require('../src/clean-room').createCleanRoom({ dir: store.dir }).active(); } catch (err) { /* none */ }
    return facts;
}
function createAutoBackupFor(store, config) {
    const { createAutoBackup } = require('../src/autobackup');
    const settings = (config && config.backup) || { auto: false, everyDays: 1, keepDays: 14 };
    return createAutoBackup({ settings, dirs: () => backupDirs(store), defaultDir: path.join(store.dir, 'backups') });
}

function cmdUpdateCheck(args, store) {
    const at = args.indexOf('--sha256');
    const sha = at >= 0 ? args[at + 1] : null;
    if (at >= 0 && (!sha || sha.startsWith('--'))) { console.error('--sha256 needs the checksum.'); process.exitCode = 2; return; }
    const skip = new Set(at >= 0 ? [at, at + 1] : []);
    const files = args.filter((a, i) => !skip.has(i) && !a.startsWith('--'));
    if (files.length !== 1) { console.error('Usage: vsa-idle update-check FILE.zip [--sha256 HASH] [--allow-downgrade] [--json]'); process.exitCode = 2; return; }
    const air = require('../src/airgap-update');
    const report = air.inspect({ file: path.resolve(files[0]), appRoot: path.join(__dirname, '..'), dataDir: store.dir, expectedSha256: sha, allowDowngrade: args.includes('--allow-downgrade'), journal: journalOf(store) });
    try { require('../src/atomic-write').writeAtomic(path.join(store.dir, 'last-update-check.json'), JSON.stringify({ ...report, command: undefined }, null, 1) + '\n', { mode: 0o600 }); } catch (err) { /* the printed report is the result */ }
    try { auditOf(store).append('update.checked', 'cli', { verdict: report.verdict, from: report.from, to: report.to, sha256: report.sha256 ? report.sha256.slice(0, 16) : null }); } catch (err) { /* best effort */ }
    if (args.includes('--json')) console.log(JSON.stringify(report, null, 2)); else console.log(air.format(report));
    if (report.verdict === 'refused') process.exitCode = 3;
}

function cmdRecoveryPlan(args, store) {
    const plan = require('../src/recovery-plan').assess(recoveryFacts(store));
    if (args.includes('--json')) { console.log(JSON.stringify(plan, null, 2)); return; }
    const mark = { ok: '[ ok ]', warn: '[warn]', missing: '[MISS]', unknown: '[ ?  ]' };
    console.log('What this machine can recover from (only what the program can see; where you keep the recovery key and the files is for you to check):');
    for (const i of plan.items) console.log('  ' + mark[i.status] + ' ' + i.name + ': ' + i.detail);
    for (const s of plan.scenarios) {
        console.log('\n' + (s.ready ? '[ready]   ' : '[NOT READY] ') + s.title + (s.ready ? '' : '  (missing: ' + s.missing.join(', ') + ')'));
        s.steps.forEach((t, n) => console.log('   ' + (n + 1) + '. ' + t));
    }
    console.log('\nThere is no hidden master key and no central server: recovery works on this machine, with your backup, your recovery file and your recovery key.');
    if (plan.worst === 'fail') process.exitCode = 3;
}

async function cmdCleanRoom(args, store) {
    const cr = require('../src/clean-room').createCleanRoom({ dir: store.dir });
    const sub = args[0] && !args[0].startsWith('--') ? args[0] : 'status';
    if (sub === 'status') {
        const s = cr.read();
        if (!s) { console.log('The clean room is not on. It is started after a restore on a new machine or a break-in: vsa-idle clean-room start'); return; }
        console.log('CLEAN ROOM IS ON' + (s.since ? ' since ' + s.since : '') + (s.damaged ? ' (the state file is damaged, so it counts as on)' : '') + (s.reason ? ': ' + s.reason : ''));
        console.log('Only the modules shipped with the program start. Look at your modules (vsa-idle module list), then: vsa-idle clean-room release');
        return;
    }
    if (sub === 'release') {
        if (!cr.active()) { console.log('The clean room is not on.'); return; }
        if (!cr.release()) fail('Could not remove ' + cr.file + '. Delete it by hand.', 1);
        auditOf(store).append('cleanroom.release', 'cli', {});
        console.log('Clean room ended. Modules you installed start again at the next start; each still needs your approval (vsa-idle module list).');
        return;
    }
    if (sub !== 'start') fail('Usage: vsa-idle clean-room [status | start [--drop-logins] [--drop-panel-login] [--allow-unverified] [--yes] | release]', 2);
    const running = require('../src/run-lock').holder(store.dir);
    if (running) fail('The service is running (process ' + running.pid + '). Stop it first; nothing was changed.');
    const integ = require('../src/integrity').verify(path.join(__dirname, '..'));
    if (integ.state === 'differs') fail('The program files differ from the shipped version (' + integ.differences.length + ' file(s)): a clean room must start from a verified copy. Install the release again, then run this. Nothing was changed.', 1);
    if (integ.state !== 'ok' && !args.includes('--allow-unverified')) fail('This copy has no usable integrity manifest, so it cannot be verified. Use a packed release, or add --allow-unverified if you accept that. Nothing was changed.', 1);
    const dropLogins = args.includes('--drop-logins');
    const dropPanel = args.includes('--drop-panel-login');
    console.log('Clean room: these steps will be done now:');
    console.log('  - every API token is revoked, the panel access token is replaced, panel sessions end with the restart');
    console.log('  - modules you installed stay off until you release the clean room (the ones shipped with the program start)');
    if (dropLogins) console.log('  - ALL saved Steam logins are removed: each account must sign in again (vsa-idle login)');
    if (dropPanel) console.log('  - the panel user name and password are removed (only the new access token works)');
    console.log('Not done: Steam passwords, Steam Guard and Steam sessions are on Steam; change them there. Other panel people are not removed.');
    if (!args.includes('--yes')) {
        const answer = await require('../src/prompt').promptLine('\nType CLEAN-ROOM to continue (anything else cancels): ');
        if (answer !== 'CLEAN-ROOM') { console.log('Cancelled. Nothing was changed.'); return; }
    }
    const steps = {};
    try { steps.apiTokensRevoked = require('../src/api-tokens').createApiTokens({ dir: store.dir }).revokeAll(); } catch (err) { steps.apiTokensRevoked = 'failed: ' + String(err.message).slice(0, 80); }
    let newToken = null;
    try { newToken = store.getWebToken({ rotate: true }); steps.panelTokenReplaced = true; } catch (err) { steps.panelTokenReplaced = 'failed: ' + String(err.message).slice(0, 80); }
    if (dropPanel) { try { store.clearWebAuth(); steps.panelLoginRemoved = true; } catch (err) { steps.panelLoginRemoved = 'failed: ' + String(err.message).slice(0, 80); } }
    if (dropLogins) {
        let n = 0; let failed = 0;
        try { for (const a of store.listAccounts()) { try { store.removeToken(a); n++; } catch (err) { failed++; } } } catch (err) { failed++; }
        steps.steamLoginsRemoved = n; if (failed) steps.steamLoginsFailed = failed;
    }
    cr.start({ reason: 'started by the owner on this machine', steps });
    const folder = path.join(store.dir, 'incidents');
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    const file = 'clean-room-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
    fs.writeFileSync(path.join(folder, file), JSON.stringify({ at: new Date().toISOString(), version: pkg.version, integrity: integ.state, steps }, null, 2) + '\n', { mode: 0o600 });
    auditOf(store).append('cleanroom.start', 'cli', steps);
    for (const [k, v] of Object.entries(steps)) console.log('  ' + k + ': ' + v);
    if (newToken) console.log('\nNew panel access token (shown once): ' + newToken);
    console.log('Record: incidents/' + file + ' (steps and counts only, no secret).');
    console.log('Next: vsa-idle doctor, start the service, then review modules and release: vsa-idle clean-room release');
    if (Object.values(steps).some((v) => typeof v === 'string' && v.startsWith('failed'))) process.exitCode = 1;
}

function cmdControlApi(args) {
    const cp = require('../src/control-plane');
    const methods = Object.keys(cp.CONTRACT).sort();
    const data = Object.keys(cp.DATA_CONTRACT).map((m) => 'apiData.' + m);
    if (args.includes('--json')) { console.log(JSON.stringify({ version: cp.API_VERSION, methods, dataMethods: data, maxInFlight: cp.MAX_IN_FLIGHT }, null, 2)); return; }
    console.log('Control API version ' + cp.API_VERSION + ': the panel may call ' + (methods.length + data.length) + ' engine methods and nothing else.');
    console.log('  ' + methods.concat(data).join(', '));
    console.log('Checked on every call: argument types, ranges and sizes (no __proto__ / constructor keys); answers are copied, a value shaped like a Steam token, a sealed secret or an API token is replaced and counted; errors leave as message + status + code only; slow calls have a time limit (the engine call is not cancelled) and at most ' + cp.MAX_IN_FLIGHT + ' run at once.');
    console.log('NOT separated: the panel and the engine still run in one process, so code that runs inside the panel process can reach the engine memory. Who may call what is decided by the panel role table, not by this interface. Live counters: GET /api/control-api (administrators).');
}

function cmdHardening(args, store) {
    const hh = require('../src/host-hardening');
    const here = hardeningNow(store);
    const svc = hh.readRuntime(store.dir);
    const holder = require('../src/run-lock').holder(store.dir);
    const svcLive = Boolean(svc && holder && holder.pid === svc.pid);
    if (args.includes('--json')) { console.log(JSON.stringify({ shell: here, service: svc ? { pid: svc.pid, at: svc.at, running: svcLive, result: svc.result } : null }, null, 2)); return; }
    const show = (title, res) => {
        console.log(title);
        for (const c of res.controls) console.log('  [' + c.status + '] ' + c.name + ': ' + c.evidence + (c.advice && c.status !== hh.S.ENFORCED ? '  -> ' + c.advice : ''));
    };
    if (svc) show('The SERVICE (process ' + svc.pid + ', written at its start ' + svc.at + (svcLive ? ', still running' : ', NOT running now: this is the state of its last start') + '):', svc.result);
    else console.log('The service has not written its state yet (it does that at start).');
    console.log('');
    show('THIS SHELL (a command typed here; it is not the service):', here);
    console.log('\nThese are facts the kernel reports about a process, read at one moment. They are not a guarantee against an attacker who already controls this machine.');
}

function cmdDbCheck(args, store) {
    const db = require('../src/db-integrity');
    if (args.includes('--clean-old-temp')) {
        const running = require('../src/run-lock').holder(store.dir);
        if (running) fail('The service is running (process ' + running.pid + '). Stop it first; nothing was deleted.');
        const gone = db.cleanLeftovers(store.dir);
        console.log(gone.length ? 'Deleted ' + gone.length + ' temporary file(s) older than an hour: ' + gone.join(', ') : 'No temporary file older than an hour.');
        console.log('Damaged copies (.damaged-*), previous versions (.prev) and .before-restore copies are never deleted by the program.');
    }
    const r = db.check(store.dir);
    if (args.includes('--json')) { console.log(JSON.stringify(r, null, 2)); process.exitCode = r.damaged.length ? 3 : 0; return; }
    console.log('Data folder: ' + r.dir);
    for (const row of db.rows(r)) console.log('  [' + row.status + '] ' + row.name + ': ' + row.detail);
    console.log('Sealed files are not opened here (that needs the key); the audit log has its own check: vsa-idle audit verify.');
    if (r.damaged.length) process.exitCode = 3;
}

function cmdTime(args, store) {
    const tt = require('../src/trusted-time');
    const st = tt.createClock({ dir: store.dir }).status();
    const hw = tt.readHighWater(store.dir);
    if (args.includes('--json')) { console.log(JSON.stringify({ clock: st, updateHighWater: hw }, null, 2)); return; }
    console.log('System clock now: ' + st.wallNow + '. Latest time ever recorded here: ' + (st.wallHigh || '(none yet)') + (st.behindMs > 120000 ? '  -> the clock is EARLIER than that by ' + Math.round(st.behindMs / 1000) + ' s' : '') + '.');
    console.log('Jumps seen (the wall clock moved differently from the monotonic clock by more than ' + st.toleranceSeconds + ' s): ' + (st.events.length ? '' : 'none'));
    for (const e of st.events) console.log('  ' + e.at + '  ' + e.kind + ' ' + e.seconds + ' s');
    console.log('Newest version that ran on this machine (a release older than this is refused as a rollback): ' + (hw ? hw.version + ' (manifest made ' + hw.createdAt + ')' : '(not recorded yet)'));
    console.log('Timeouts, breaker windows, request spacing and cache lifetimes use a clock that cannot go back. Calendar dates (token expiry, Retry-After, log times) use the system clock. There is no time server: nothing here asks one.');
}

// ---- Secret scanner, support bundle, uninstall and data export (spec 12.24, 12.26, 12.27) ----
function cmdScanSecrets(args, store) {
    const ss = require('../src/secret-scan');
    const val = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
    const extra = []; args.forEach((a, i) => { if (a === '--path' && args[i + 1]) extra.push(args[i + 1]); });
    const roots = extra.length ? extra : [store.dir].concat(fs.readdirSync(require('os').tmpdir()).filter((n) => /^vsa-/.test(n)).map((n) => path.join(require('os').tmpdir(), n)));
    const canary = val('--canary');
    if (canary !== undefined && canary.length < 8) fail('A canary value needs at least 8 characters, or it matches everything.', 2);
    const keyDir = (() => { try { return require('../src/vault').getVault().keyDir(); } catch (err) { return null; } })();
    const r = ss.scan(roots, { canary: canary || null, skip: (p) => keyDir && path.resolve(p) === path.resolve(keyDir) });
    if (args.includes('--json')) { console.log(JSON.stringify(r, null, 2)); if (r.findings.length || r.crashDumps.length) process.exitCode = 3; return; }
    console.log('Scanned ' + r.files + ' file(s) under: ' + roots.join(', ') + (canary ? ' (also looking for your canary value)' : '') + '. The key folder is left out on purpose.');
    for (const f of r.findings) console.log('  [' + f.kind.toUpperCase() + '] ' + f.id + '  ' + f.file + (f.line ? ':' + f.line : '') + '  ' + f.sample);
    for (const c of r.crashDumps) console.log('  [CRASH DUMP] ' + c + '  (memory dumps can hold secrets; delete it unless you need it)');
    if (r.truncated) console.log('  (stopped at the file limit; scan a smaller folder with --path)');
    if (!r.findings.length && !r.crashDumps.length) console.log('Nothing found by these patterns. This does not prove nothing leaked: a secret in an unusual shape, memory, swap and your system\'s clipboard history are not covered.');
    else console.log('Sealed values (vsa-enc1.) are not reported: they are not plain text. Findings show only the first 3 characters and the length.');
    if (r.findings.length || r.crashDumps.length) process.exitCode = 3;
}

function supportFacts(store) {
    const redactSection = (rows) => rows.map((r) => '[' + r.status + '] ' + r.name + ': ' + r.detail).join('\n') + '\n';
    const root = path.join(__dirname, '..');
    const sections = { 'checks.txt': redactSection(securityRows(store)) };
    try { const pe = require('../src/policy-engine'); sections['policy.txt'] = pe.evaluate(pe.read(store.dir).policy, policyFacts(store)).rows.map((r) => r.status + ' [' + r.mode + '] ' + r.id).join('\n') + '\n'; } catch (err) { /* optional */ }
    try { const se = require('../src/security-exceptions'); sections['exceptions.txt'] = se.load(root).exceptions.map((e) => e.id + ' ' + e.status + ' ' + e.title).join('\n') + '\n'; } catch (err) { /* optional */ }
    try { const st = require('../src/trusted-time').createClock({ dir: store.dir }).status(); sections['time.txt'] = 'wall clock behind the latest time seen by ' + Math.round(st.behindMs / 1000) + ' s; jumps recorded: ' + st.events.map((e) => e.kind + ' ' + e.seconds + ' s').join(', ') + '\n'; } catch (err) { /* optional */ }
    try { const dg = require('../src/data-governance'); const gv = dg.load(root); const sc = dg.scan(store.dir, gv.inventory); sections['data-check.txt'] = 'classified: ' + sc.rows.length + '\nunclassified: ' + sc.unclassified.join(', ') + '\nplain secret files: ' + sc.plainSecrets.join(', ') + '\nloose modes: ' + sc.tooOpen.join(', ') + '\nleftovers: ' + sc.leftovers.join(', ') + '\n'; } catch (err) { /* optional */ }
    let configRaw = null; try { configRaw = JSON.parse(fs.readFileSync(path.join(store.dir, 'config.json'), 'utf8')); } catch (err) { /* none */ }
    return { version: pkg.version, node: process.version, platform: process.platform + '/' + process.arch, accounts: store.listAccounts(), configRaw, sections };
}

function cmdSupportBundle(args, store) {
    const sb = require('../src/support-bundle');
    const val = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
    if (args[0] === 'inspect') {
        if (!args[1]) fail('Usage: vsa-idle support-bundle inspect FOLDER', 2);
        const r = sb.inspect(args[1]);
        console.log('Inspected ' + r.files + ' file(s) in ' + args[1] + '.');
        for (const f of r.findings) console.log('  [' + f.id.toUpperCase() + '] ' + f.file + ':' + f.line + '  ' + f.sample);
        for (const c of r.crashDumps) console.log('  [CRASH DUMP] ' + c);
        if (!r.findings.length && !r.crashDumps.length) console.log('Nothing found by the secret patterns. Read the files yourself before you share them.');
        if (r.findings.length || r.crashDumps.length) process.exitCode = 3;
        return;
    }
    const b = sb.build(supportFacts(store));
    const show = val('--show');
    if (show) { if (!(show in b.files)) fail('No such file in the bundle. Files: ' + Object.keys(b.files).join(', '), 2); process.stdout.write(b.files[show]); return; }
    console.log('SUPPORT BUNDLE preview. Built on this machine; nothing is sent. Logins, profile names, SteamIDs, IP addresses, tokens and home folders are replaced; the config keeps only short enumerated settings.');
    for (const f of b.report.files) console.log('  ' + f.name.padEnd(22) + f.bytes + ' bytes; ' + b.report.removed[f.name] + ' replacement(s)');
    for (const x of b.report.blocked) console.log('  BLOCKED (not written): ' + x.file + ' - a secret pattern was still present: ' + x.why);
    const out = val('--out');
    if (!out) { console.log('\nRead any file first: vsa-idle support-bundle --show NAME. To write the folder: vsa-idle support-bundle --out FOLDER --yes'); return; }
    if (!args.includes('--yes')) fail('Nothing was written. Add --yes to write the folder.', 2);
    if (fs.existsSync(out) && fs.readdirSync(out).length) fail('The folder ' + out + ' is not empty.', 2);
    sb.write(out, b.files);
    auditOf(store).append('support-bundle.write', 'cli', { files: Object.keys(b.files).length, blocked: b.report.blocked.length });
    console.log('Written to ' + out + '. Delete any file you do not want to share, check again with: vsa-idle support-bundle inspect ' + out + ', then send it yourself. Read it first: a replacement list is a filter, not a proof.');
}

function uninstallFacts(store) {
    const dg = require('../src/data-governance');
    return { dataDir: store.dir, keyDir: (() => { try { return require('../src/vault').getVault().keyDir(); } catch (err) { return null; } })(), appRoot: path.join(__dirname, '..'), home: require('os').homedir(), tmp: require('os').tmpdir(), procRoot: process.platform === 'linux' ? '/proc' : null, systemdDirs: ['/etc/systemd/system', path.join(require('os').homedir(), '.config', 'systemd', 'user')], inventory: dg.load(path.join(__dirname, '..')).inventory };
}

function cmdUninstall(args, store) {
    const up = require('../src/uninstall-plan');
    const fmt = (n) => n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n >= 1024 ? (n / 1024).toFixed(1) + ' KB' : n + ' B';
    const facts = uninstallFacts(store);
    const sub = args[0] || 'plan';
    const p = up.plan(facts);
    const val = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
    if (sub === 'plan') {
        if (args.includes('--json')) { console.log(JSON.stringify(p, null, 2)); return; }
        console.log('What this program leaves on this machine (nothing is changed by this command):');
        for (const g of ['data folder', 'key folder', 'program folder', 'service', 'temporary']) {
            const list = p.items.filter((x) => x.group === g); if (!list.length) continue;
            console.log('\n' + g.toUpperCase());
            for (const x of list) console.log('  ' + x.id.padEnd(30) + x.class.padEnd(13) + fmt(x.bytes).padStart(9) + (x.files > 1 ? ' in ' + x.files + ' file(s)' : '') + '  ' + (x.removable ? '' : '[by hand] ') + x.note);
        }
        console.log('\nRunning now: ' + (p.running.length ? p.running.map((r) => 'pid ' + r.pid).join(', ') + '  -> stop the service first (systemctl --user stop vsa-idle or Ctrl+C)' : 'no vsa-idle process found'));
        console.log('Not checked: ' + p.notChecked.join('; ') + '.');
        console.log('\nYour choices: keep everything; take your data out first (vsa-idle uninstall export FOLDER, and vsa-idle backup for an encrypted full copy); or delete chosen items (vsa-idle uninstall remove --items data:stats.json,data:artwork/ --yes). Deleting a file does not remove it from SSD spare cells, snapshots, or backups you already made.');
        return;
    }
    if (sub === 'export') {
        if (!args[1]) fail('Usage: vsa-idle uninstall export NEW_FOLDER', 2);
        let r; try { r = up.exportData(store.dir, args[1]); } catch (err) { fail(err.message, 2); }
        auditOf(store).append('uninstall.export', 'cli', { files: r.done.length });
        console.log('Exported to ' + args[1] + ':\n' + r.done.map((x) => '  ' + x).join('\n') + '\nNot exported on purpose:\n' + r.left.map((x) => '  ' + x).join('\n'));
        return;
    }
    if (sub === 'remove') {
        const ids = (val('--items') || '').split(',').filter(Boolean);
        if (!ids.length) fail('Usage: vsa-idle uninstall remove --items data:NAME[,data:NAME2,keys] --yes [--include-keys]   (ids are in the plan)', 2);
        if (p.running.length) fail('A vsa-idle process is running (pid ' + p.running.map((r) => r.pid).join(', ') + '). Stop it first.', 3);
        const chosen = ids.map((id) => p.items.find((x) => x.id === id)).filter(Boolean);
        console.log('This would delete:'); for (const x of chosen) console.log('  ' + x.id + '  ' + fmt(x.bytes) + ' in ' + x.files + ' file(s)  ' + x.path);
        if (!args.includes('--yes')) fail('Nothing was deleted. Read the list, then add --yes.', 2);
        if (ids.includes('keys') && val('--confirm') !== 'DELETE THE KEYS') fail('Deleting the keys makes every sealed file and sealed backup unreadable for good. To do it anyway add --include-keys --confirm "DELETE THE KEYS".', 2);
        const r = up.remove(facts, p, ids, { includeKeys: args.includes('--include-keys') });
        try { auditOf(store).append('uninstall.remove', 'cli', { removed: r.removed.length, refused: r.refused.length }); } catch (err) { /* the audit file may be what was deleted */ }
        console.log('Deleted: ' + (r.removed.join(', ') || 'nothing') + (r.refused.length ? '\nNot deleted: ' + r.refused.join('; ') : ''));
        console.log('Left for you: stop and disable the service, remove its unit file and the program folder by hand (see the plan).');
        return;
    }
    fail('Usage: vsa-idle uninstall [plan [--json] | export FOLDER | remove --items LIST --yes]', 2);
}

// ---- Incident response (spec 12.62), offline developer kit (12.57), conformance kit (12.45) ----
function cmdIncident(args) {
    const inc = require('../src/incident');
    const g = inc.load(path.join(__dirname, '..'));
    if (g.problems.length) console.log('[PROBLEM] ' + g.problems.slice(0, 3).join('; '));
    if (!args.length || args[0] === 'list') {
        for (const p of g.playbooks) console.log(p.id.padEnd(22) + p.title);
        console.log('\nOpen one: vsa-idle incident show TYPE. This only shows the steps; it runs nothing and cannot tell who did something.');
        return;
    }
    const p = args[0] === 'show' ? g.playbooks.find((x) => x.id === args[1]) : null;
    if (!p || args.length !== 2) fail('Usage: vsa-idle incident list | show TYPE', 2);
    console.log(p.title + '\nSigns: ' + p.signs);
    let last = '';
    p.steps.forEach((s, i) => {
        if (s.phase !== last) { console.log('\n' + s.phase.toUpperCase()); last = s.phase; }
        console.log('  ' + (i + 1) + '. ' + s.do + '\n       vsa-idle ' + s.command + '\n       why: ' + s.why);
    });
    if (p.after) console.log('\n' + p.after);
}

// Folders the owner lets modules READ (spec 24.4). One lazy File Access Broker per run; it reads file-roots.json when first asked for.
function fileBrokerOf(store, log) {
    let broker; let tried = false;
    return () => {
        if (!tried) {
            tried = true;
            const d = require('../src/paths').resolveDirs({ vsa: store.dir });
            try { broker = require('../src/file-roots').open(store.dir, { protectedDirs: [d.vsa, d.keys, d.r4rConfig, d.r4rApp], audit: (ev, data) => { if (log && /refused/.test(ev)) log.warn('file broker: ' + ev + ' ' + JSON.stringify(data)); } }); } catch (err) { broker = null; if (log) log.warn('file broker: ' + err.message); }
        }
        return broker || null;
    };
}

function cmdReleaseGate(args) {
    const gate = require('../src/release-gate');
    const ev = gate.evaluate(path.join(__dirname, '..'));
    if (args.includes('--json')) { console.log(JSON.stringify(ev, null, 2)); process.exitCode = ev.channel === 'READY FOR STABLE 1.0' ? 0 : 1; return; }
    console.log('VSA Core ' + ev.version + ' - public release gate (spec 34 and 39)');
    console.log('Release channel: ' + ev.channel + '\n');
    for (const a of gate.AREAS) console.log('  ' + gate.AREA_TITLE[a].padEnd(30) + ev.areas[a]);
    console.log('\n  PASS ' + ev.counts.PASS + '   FAIL ' + ev.counts.FAIL + '   NOT RUN ' + ev.counts['NOT RUN'] + '   NOT VERIFIED ' + ev.counts['NOT VERIFIED'] + '   WAIVED ' + ev.counts.WAIVED + '   (information, not a score)');
    const open = ev.results.filter((r) => r.status !== 'PASS' && r.status !== 'WAIVED');
    if (args.includes('--all') || open.length <= 12) for (const r of open) console.log('  [' + r.status + '] ' + (r.p0 ? 'P0 ' : 'P1 ') + r.id + ': ' + r.title + '\n        ' + r.evidence);
    else console.log('\n  ' + open.length + ' items are not PASS; --all lists them, or read docs/PUBLIC-READINESS-REPORT.md.');
    console.log('\nA person records a check only a person can do in release-attestations.json; an accepted gap goes in release-waivers.json (see docs/PUBLIC-READINESS-REPORT.md). Exit code 0 only for READY FOR STABLE 1.0.');
    process.exitCode = ev.channel === 'READY FOR STABLE 1.0' ? 0 : 1;
}

// Destinations the owner added for modules to deliver to (src/destination-broker.js). Addresses are sealed with the vault.
function destinationsOf(store) {
    return require('../src/destination-broker').createDestinations({ dir: store.dir, vault: require('../src/vault').getVault() });
}
function senderOf(store, log, governor = null) {
    const db = require('../src/destination-broker');
    const audit = (ev, data) => { try { auditOf(store).append(ev, 'module', data); } catch (e) { if (log) log.warn('audit: ' + e.message); } };
    return db.createSender({ destinations: destinationsOf(store), strictOffline: () => process.env.VSA_STRICT_OFFLINE === '1', audit, gate: governor ? (k) => governor.allow(k) : null });
}

async function cmdDestination(args, store) {
    const db = require('../src/destination-broker');
    const dest = destinationsOf(store);
    const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
    if (args[0] === 'list' || args.length === 0) {
        const all = dest.list();
        console.log(all.length ? all.map((d) => '  ' + d.name + '  host ' + d.host + '  events ' + d.events.join(',') + (d.allowPrivate ? '  (private addresses allowed)' : '')).join('\n') : 'No destination is set up. Add one: vsa-idle destination add NAME URL --events EVENT[,EVENT] --yes');
        console.log('The address of a destination is sealed; it is never shown. Only modules you granted "deliver" can use a destination, and only for the events listed here.');
        return;
    }
    if (args[0] === 'add' && args[1] && args[2]) {
        if (!args.includes('--yes')) fail('A destination is where data leaves this machine. Check the address and the events, then repeat the command with --yes.', 2);
        try {
            const d = dest.add({ name: args[1], url: args[2], events: String(opt('--events') || '').split(',').map((x) => x.trim()).filter(Boolean), allowPrivate: args.includes('--allow-private') });
            try { auditOf(store).append('destination.added', 'owner', { name: d.name, host: d.host, events: d.events }); } catch (e) { /* the log is best effort here */ }
            console.log('Added ' + d.name + ' (host ' + d.host + '). A module needs the "deliver" permission to use it; messages are signed by the module with its own secret.');
        } catch (err) { fail(err instanceof db.DestinationError ? err.message : 'Could not add: ' + err.message, 2); }
        return;
    }
    if (args[0] === 'remove' && args[1]) { const ok = dest.remove(args[1]); if (ok) { try { auditOf(store).append('destination.removed', 'owner', { name: args[1] }); } catch (e) { /* best effort */ } } console.log(ok ? 'Removed ' + args[1] + '.' : 'No such destination.'); return; }
    if (args[0] === 'test' && args[1]) {
        if (!args.includes('--yes')) fail('A test sends one real message to the destination. Repeat with --yes.', 2);
        const bridge = require('../modules/integration-bridge/bridge');
        const sender = senderOf(store, null);
        const names = dest.list(); const d = names.find((x) => x.name === args[1]);
        if (!d) fail('No such destination.', 2);
        const ev = d.events[0];
        const env = bridge.envelope(bridge.newSecret(), { event: ev, test: true, at: new Date().toISOString() }, Date.now());
        try { const r = await sender.send({ moduleId: 'cli-test', name: args[1], envelope: env }); console.log('Answer: HTTP ' + r.status + (r.ok ? ' (accepted)' : ' (not accepted)') + '. The test message used a throw-away secret, so a receiver that checks signatures will refuse it; that still proves the address answers.'); }
        catch (err) { fail('Not sent: ' + err.message, 1); }
        return;
    }
    fail('Usage: vsa-idle destination list | add NAME URL --events EVENT[,EVENT] [--allow-private] --yes | remove NAME | test NAME --yes', 2);
}

function cmdFileRoot(args, store) {
    const fr = require('../src/file-roots');
    const d = require('../src/paths').resolveDirs({ vsa: store.dir });
    const prot = [d.vsa, d.keys, d.r4rConfig, d.r4rApp];
    if (args[0] === 'list' || args.length === 0) {
        const roots = fr.read(store.dir);
        const names = Object.keys(roots);
        console.log(names.length ? names.map((n) => '  ' + n + '  ' + roots[n]).join('\n') : 'No folder is shared with modules.');
        console.log('Modules can only READ these folders (File Access Broker), and only if you grant them "fileRead". A change applies after a restart.');
        return;
    }
    if (args[0] === 'add' && args[1] && args[2]) { try { const real = fr.add(store.dir, args[1], path.resolve(args[2]), prot); console.log('Added ' + args[1] + ' -> ' + real + '. Restart "run" for the change to apply.'); } catch (err) { fail(err.message, 2); } return; }
    if (args[0] === 'remove' && args[1]) { console.log(fr.remove(store.dir, args[1]) ? 'Removed ' + args[1] + '. Restart "run" for the change to apply.' : 'No such folder name.'); return; }
    fail('Usage: vsa-idle file-root list | add NAME FOLDER | remove NAME', 2);
}

function cmdModuleKit(args) {
    const kit = require('../src/module-kit');
    if (args[0] === 'new' && args.length === 3) {
        try { const files = kit.scaffold(args[2], args[1]); console.log('Made ' + path.resolve(args[2]) + ': ' + files.join(', ') + '\nNext: vsa-idle module-kit check ' + args[2] + ' --run'); } catch (err) { fail(err.message, 2); }
        return;
    }
    if (args[0] === 'check' && args[1]) {
        const run = args.includes('--run');
        return kit.check(path.resolve(args[1]), { run, maintainer: args.includes('--maintainer'), shippedDir: path.join(__dirname, '..', 'modules') }).then((r) => {
            console.log('Module kit check (invented accounts; nothing real is read' + (run ? '; YOUR module code was run in THIS process, not in the sandbox' : '') + '):');
            for (const s of r.steps) console.log('  ' + s.status.padEnd(8) + s.name + ' - ' + s.detail);
            console.log(r.ok ? 'No step failed. This is not a proof of safety.' : 'At least one step FAILED.');
            process.exit(r.ok ? 0 : 1);
        });
    }
    fail('Usage: vsa-idle module-kit new ID FOLDER | module-kit check FOLDER [--run] [--maintainer]', 2);
}

async function cmdConformance(args, store) {
    const cf = require('../src/conformance');
    const root = path.join(__dirname, '..');
    if (args[0] === 'run' && args[1]) {
        const ids = args[1] === 'all' ? cf.load(root).contracts.map((c) => c.id) : [args[1]];
        let bad = 0;
        for (const id of ids) {
            let e; try { e = await cf.run(root, store.dir, id, pkg.version); } catch (err) { fail(err.message, 2); }
            console.log(id.padEnd(26) + (e.fail === 0 && e.pass > 0 ? 'PASS' : 'FAIL') + '  ' + e.pass + ' passed, ' + e.fail + ' failed (' + e.files.length + ' file(s))');
            if (e.fail || !e.pass) bad++;
        }
        process.exit(bad ? 1 : 0);
    }
    if (args.length && !args.every((a) => a === '--json')) fail('Usage: vsa-idle conformance [--json] | conformance run ID|all', 2);
    const r = cf.report(root, store.dir, pkg.version);
    if (args.includes('--json')) { console.log(JSON.stringify(r, null, 2)); return; }
    if (r.problems.length) console.log('[PROBLEM] ' + r.problems.slice(0, 3).join('; '));
    console.log('Conformance kit ' + r.tool.version + ' on ' + r.environment.node + ' ' + r.environment.platform + '. ' + r.note);
    for (const x of r.rows) { console.log('\n' + x.title + ': ' + x.verdict + (x.at ? ' (' + x.at.slice(0, 10) + ')' : '') + (x.source === 'NOT RUN' ? '' : ' - ' + x.detail)); console.log('  contract: ' + x.contract); console.log('  does not show: ' + x.notCovered); }
    console.log('\nRun one on this machine: vsa-idle conformance run ID (or all).');
}

// ---- Deployment profiles (spec 12.56) and the compatibility report (spec 12.48) ----
function cmdProfile(args, store) {
    const dp = require('../src/deployment-profiles');
    const g = dp.load(path.join(__dirname, '..'));
    if (g.problems.length) console.log('[PROBLEM] ' + g.problems.slice(0, 3).join('; '));
    const sub = args[0] || 'list';
    if (sub === 'list') { for (const p of g.profiles) console.log(p.id.padEnd(20) + p.title.padEnd(20) + p.for); console.log('\nDetails: vsa-idle profile show NAME. Nothing is applied by these commands.'); return; }
    const p = g.profiles.find((x) => x.id === args[1]);
    if (!p || args.length !== 2) fail('Usage: vsa-idle profile list | show NAME | check NAME | diff NAME', 2);
    if (sub === 'show') {
        console.log(p.title + ': ' + p.for + '\nSettings: ' + JSON.stringify(p.settings) + '\nResource profile: ' + p.resourceProfile + ' (vsa-idle resources profile ' + p.resourceProfile + ')\nNOT available / limits:');
        p.unavailable.forEach((u) => console.log('  - ' + u));
        console.log('Tests: ' + (p.tests.length ? p.tests.join(', ') : 'none (nothing is verified for this profile)') + '\n' + (p.notes || ''));
        return;
    }
    if (sub === 'check') {
        const r = dp.check(p, dp.hostFacts());
        console.log('Profile ' + p.title + ' against THIS host:');
        for (const x of r.rows) console.log('  ' + x.status.toUpperCase().padEnd(8) + x.name + ' - ' + x.detail);
        console.log(r.fits ? 'The host fits this profile.' : 'The host does NOT fit this profile (see the NO / UNKNOWN lines).');
        console.log('Not available with this profile:'); r.unavailable.forEach((u) => console.log('  - ' + u));
        process.exit(r.fits ? 0 : 1);
    }
    if (sub === 'diff') {
        let config; try { config = loadConfig(path.join(store.dir, 'config.json')); } catch (err) { fail('The config cannot be used: ' + err.message, 2); }
        const d = dp.diff(p, config);
        if (!d.length) { console.log('The config already has every setting of this profile.'); return; }
        for (const x of d) console.log('  ' + x.key.padEnd(28) + 'now ' + JSON.stringify(x.now) + '  ->  ' + JSON.stringify(x.wanted));
        console.log('Nothing was changed. Put these into a file as {"web":{"port":8788}} style JSON and look at the effect first: vsa-idle config preview FILE. Resource profile: vsa-idle resources profile ' + p.resourceProfile + '.');
        return;
    }
    fail('Usage: vsa-idle profile list | show NAME | check NAME | diff NAME', 2);
}

function cmdCompatReport(args, store) {
    const cr = require('../src/compat-report');
    const dp = require('../src/deployment-profiles');
    const sc = require('../src/scorecard');
    const ev = require('../src/evidence');
    const root = path.join(__dirname, '..');
    const f = dp.hostFacts();
    const rep = cr.build({ version: pkg.version, facts: Object.assign({ arch: process.arch, osRelease: require('os').release() }, f), areas: sc.report(root, store.dir, pkg.version).rows, release: ev.readRelease(root) });
    const out = cr.render(rep, { forbidden: cr.localSecrets({ extra: [store.dir] }) });
    if (out.problems.length) { out.problems.forEach((x) => console.log('BLOCKED: ' + x)); process.exit(1); }
    const i = args.indexOf('--out');
    if (i >= 0 && args[i + 1]) { require('../src/atomic-write').writeAtomic(path.resolve(args[i + 1]), out.text); console.log('Saved ' + path.resolve(args[i + 1]) + '. Read it before you share it; nothing was sent.'); }
    else { console.log(out.text); console.log('(not saved; use --out FILE. Read it before you share it; nothing was sent.)'); }
}

// ---- Chaos Testing (spec 12.33) ----
async function cmdChaos(args) {
    const lab = require('../src/chaos-lab');
    if (args.includes('--list')) { console.log(lab.ids().join('\n')); return; }
    const i = args.indexOf('--scenario');
    let r; try { r = await lab.run({ only: i >= 0 ? args[i + 1] : null }); } catch (err) { fail(err.message + '. Usage: vsa-idle chaos [--scenario ID] [--list] [--json]', 2); }
    if (args.includes('--json')) console.log(JSON.stringify(r, null, 2));
    else {
        for (const x of r.results) console.log((x.verdict + '    ').slice(0, 5) + ' ' + x.id.padEnd(22) + x.detail);
        for (const x of r.notRun) console.log('NOT RUN ' + x.id.padEnd(20) + x.detail);
        console.log(r.verdict + ' - controlled faults injected into this process only; nothing left the machine.');
    }
    if (r.verdict !== 'PASS') process.exitCode = 1;
}

// ---- Fuzzing Lab (spec 15) ----
function cmdFuzz(args) {
    const lab = require('../src/fuzz-lab');
    const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
    if (args.includes('--list')) { console.log(lab.targets().join('\n')); return; }
    const seed = opt('--seed') === undefined ? 1 : Number(opt('--seed'));
    const iterations = opt('--iterations') === undefined ? 500 : Number(opt('--iterations'));
    let r; try { r = lab.run({ seed, iterations, target: opt('--target') || null }); } catch (err) { fail(err.message + '. Usage: vsa-idle fuzz [--seed N] [--iterations N] [--target NAME] [--list] [--json]', 2); }
    if (args.includes('--json')) console.log(JSON.stringify(r, null, 2));
    else {
        console.log('Fuzzing Lab, seed ' + r.seed + ', ' + r.iterations + ' cases per target');
        for (const x of r.results) console.log('  ' + x.target.padEnd(16) + String(x.cases).padStart(6) + ' cases  ' + String(x.accepted).padStart(6) + ' accepted  ' + String(x.rejectedAsDocumented).padStart(6) + ' refused as documented  ' + (x.unexpected.length || x.slow.length ? 'FINDINGS: ' + x.unexpected.length + ' unexpected, ' + x.slow.length + ' slow' : 'no findings'));
        for (const x of r.results) { for (const u of x.unexpected) console.log('  ' + x.target + ' case ' + u.case + ': ' + u.error); for (const s of x.slow) console.log('  ' + x.target + ' case ' + s.case + ' took ' + s.ms + ' ms'); }
        console.log(r.verdict + ' - ' + r.note);
    }
    if (r.verdict !== 'PASS') process.exitCode = 1;
}

// ---- Account Security Monitor (spec 21.7): local state only, read-only ----
function cmdAccountSecurity(args, store) {
    const sec = require('../src/account-security');
    const rec = require('../src/recovery-key');
    const { getVault } = require('../src/vault');
    const accounts = store.listAccounts().map((login) => {
        let token = null; try { token = store.getToken(login); } catch (err) { token = null; }
        const exp = token ? tokenExpiry(token) : null;
        return { label: maskLogin(login), status: token ? 'unknown' : 'needs-login', loginDaysLeft: exp ? Math.floor((exp.getTime() - Date.now()) / 86400000) : null };
    });
    let recovery = null;
    try { const vault = getVault(); const kids = {}; for (const d of rec.DOMAINS) { try { kids[d] = vault.keyFor(d).kid; } catch (err) { kids[d] = null; } } recovery = rec.statusOf(rec.readInfo(store.dir), kids).state; } catch (err) { recovery = null; }
    const report = sec.build({ accounts, twofa: null, recovery });
    if (args.includes('--json')) { console.log(JSON.stringify(report, null, 2)); return; }
    for (const a of report.accounts) console.log(a.label.padEnd(24) + ' session: ' + a.session + (a.loginDaysLeft !== null ? ' (' + a.loginDaysLeft + ' days left)' : '') + (a.warnings.length ? '  ' + a.warnings.join(' ') : ''));
    if (!report.accounts.length) console.log('No accounts are saved.');
    for (const w of report.warnings) console.log('WARNING: ' + w);
    console.log('Offline view: the live status, the local 2FA state and the last connection problem need the running program (the panel). ' + report.limits[0]);
}

// ---- Game collections (spec 21.10): favorites, lists, tags and notes of the games library, moved as one JSON document without secrets ----
function cmdCollections(args, store) {
    const fsx = require('fs');
    const LMc = require('../src/library-meta');
    const meta = LMc.createLibraryMeta({ dir: store.dir });
    const sub = args[0];
    const bad = (m) => fail(m, 2);
    if (sub === 'list' || sub === undefined) {
        for (const c of meta.collections({})) console.log(c.id.padEnd(22) + (c.count === null ? 'unknown' : c.count) + '  (' + c.kind + ')');
        console.log('"with-cards" needs a card-drop reading of an account (shown in the panel). Notes: ' + Object.keys(meta.get().notes).length + '.');
        return;
    }
    if (sub === 'export' && args[1]) {
        const out = path.resolve(args[1]);
        fsx.writeFileSync(out, meta.exportCollections().body, { mode: 0o600, flag: args.includes('--force') ? 'w' : 'wx' });
        console.log('Written: ' + out + ' (app ids, tag names and notes only; no account, login or token).');
        return;
    }
    if (sub === 'import' && args[1]) {
        let text; try { text = fsx.readFileSync(path.resolve(args[1]), 'utf8'); } catch (err) { bad('Cannot read the file (' + (err.code || 'error') + ').'); }
        const mode = args.includes('--replace') ? 'replace' : 'merge';
        let r; try { r = meta.importCollections(text, { apply: args.includes('--apply'), mode }); } catch (err) { if (err instanceof RangeError) bad(err.message); throw err; }
        console.log((r.applied ? 'Imported' : 'Preview (nothing changed; add --apply to write)') + ' [' + r.mode + ']: ' + r.gamesAdded + ' game(s) added to lists, ' + r.notesSetOrChanged + ' note(s) set or changed, ' + r.tagsSkipped + ' tag(s) skipped. After: ' + r.favorites + ' favorites, ' + r.tags + ' tags, ' + r.notes + ' notes.');
        if (r.applied) meta.save();
        return;
    }
    bad('Usage: vsa-idle collections [list] | export FILE [--force] | import FILE [--replace] [--apply]');
}

// ---- Notification Center inbox (spec 21.5) ----
async function cmdInbox(args, store) {
    const NCenter = require('../src/notification-center');
    const center = NCenter.createNotificationCenter({ dir: store.dir });
    const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
    const pos = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && ['--category', '--priority', '--q', '--limit', '--source', '--json', '--file'].includes(args[i - 1])));
    const sub = pos[0] || 'list';
    const run = (fn) => { try { return fn(); } catch (err) { if (err instanceof RangeError) fail(err.message, 2); throw err; } };
    if (sub === 'list') {
        const rows = run(() => center.list({ category: opt('--category'), priority: opt('--priority'), source: opt('--source'), q: opt('--q'), unread: args.includes('--unread'), limit: opt('--limit') ? Number(opt('--limit')) : 50 }));
        if (!rows.length) { console.log('The inbox is empty (or nothing matches).'); return; }
        for (const e of rows) console.log((e.read ? ' ' : '*') + ' ' + new Date(e.lastAt).toISOString() + ' [' + e.priority + '/' + e.category + '] ' + e.source + ': ' + e.text + (e.count > 1 ? ' (x' + e.count + ')' : '') + ' {outward: ' + e.outward + '} id ' + e.id);
        return;
    }
    if (sub === 'read') { const n = run(() => center.markRead(args.includes('--all') ? null : pos[1] || fail('Usage: vsa-idle inbox read ID | --all', 2))); console.log('Marked as read: ' + n); return; }
    if (sub === 'remove') { run(() => center.remove(pos[1] || fail('Usage: vsa-idle inbox remove ID', 2))); console.log('Removed.'); return; }
    if (sub === 'clear') { if (!args.includes('--yes')) fail('This empties the inbox. Add --yes to do it.', 2); console.log('Removed: ' + center.clear()); return; }
    if (sub === 'status') { console.log(JSON.stringify(center.status(), null, 2)); return; }
    if (sub === 'settings') { console.log(JSON.stringify(center.settings(), null, 2)); return; }
    if (sub === 'set') {
        let text = opt('--json');
        if (!text && opt('--file')) { try { text = fs.readFileSync(opt('--file'), 'utf8'); } catch (err) { fail('Could not read that file.', 2); } }
        if (!text) fail('Usage: vsa-idle inbox set --json \'{"quiet":{"from":"22:00","to":"07:00"},"deliverFrom":"high"}\'  (or --file FILE)', 2);
        let doc; try { doc = JSON.parse(text); } catch (err) { fail('That is not valid JSON.', 2); }
        console.log(JSON.stringify(run(() => center.setSettings(doc)), null, 2)); console.log('Saved. A running program reads it at its next start.');
        return;
    }
    fail('Usage: vsa-idle inbox [list [--category C] [--priority P] [--source S] [--q TEXT] [--unread] [--limit N]|read ID|--all|remove ID|clear --yes|status|settings|set --json JSON]', 2);
}

// ---- Account groups (spec 13.8) ----
function cmdGroups(args, store) {
    const G = require('../src/groups');
    const file = path.join(store.dir, 'config.json');
    let config; try { config = loadConfig(file); } catch (err) { fail(err.message, 2); }
    const yes = args.includes('--yes');
    const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
    const pos = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && ['--apps', '--file'].includes(args[i - 1])));
    const sub = pos[0];
    const apps = opt('--apps') ? opt('--apps').split(',').map((x) => Number(x)) : undefined;
    const show = (d) => { if (!d.length) console.log('  no change'); for (const x of d) console.log('  ' + x.key + ': ' + x.from + ' -> ' + x.to); };
    if (!sub || sub === 'list') {
        const m = G.members(config.accountSettings);
        const names = Object.keys(config.groups);
        if (!names.length && !Object.keys(m).length) { console.log('No groups yet. Presets: ' + Object.keys(G.PRESETS).join(', ') + '. Try: vsa-idle groups apply NAME PRESET'); return; }
        for (const n of new Set([...names, ...Object.keys(m)])) console.log(n.padEnd(26) + (config.groups[n] ? config.groups[n].kind.padEnd(10) : '(no settings) ') + ' accounts: ' + ((m[n] || []).join(', ') || 'none'));
        return;
    }
    if (sub === 'presets') { for (const [id, p] of Object.entries(G.PRESETS)) console.log(id.padEnd(18) + p.title.padEnd(18) + JSON.stringify(p.settings) + (p.needs ? '  (needs ' + p.needs.join(', ') + ' via --apps)' : '') + '  - ' + p.note); return; }
    if (sub === 'show') {
        const g = Object.prototype.hasOwnProperty.call(config.groups, pos[1]) ? config.groups[pos[1]] : null;
        if (!g) fail('No group "' + pos[1] + '" with settings.', 2);
        console.log(JSON.stringify(g, null, 2)); return;
    }
    if (sub === 'diff' || sub === 'apply') {
        if (!pos[1] || !pos[2]) fail('Usage: vsa-idle groups ' + sub + ' NAME PRESET [--apps ID,ID] ' + (sub === 'apply' ? '[--yes]' : ''), 2);
        let plan; try { plan = G.planPreset(config.groups, pos[1], pos[2], apps ? { selectedApps: apps } : {}); } catch (err) { fail(err.message, 2); }
        console.log((plan.created ? 'New group "' : 'Group "') + pos[1] + '" would change:'); show(plan.diff);
        if (sub === 'diff') return;
        if (!yes) { console.log('Nothing was written. Add --yes to write it to config.json (the old file is kept as config.json.before-groups). A running program reads it at its next start.'); return; }
        try { require('../src/settings').updateGroups(file, plan.groups); } catch (err) { fail(err.message, 2); }
        console.log('Written.'); return;
    }
    if (sub === 'export') { process.stdout.write(G.exportGroups(config.groups)); return; }
    if (sub === 'import') {
        const f = opt('--file'); if (!f) fail('Usage: vsa-idle groups import --file FILE [--yes]', 2);
        let text; try { text = fs.readFileSync(path.resolve(f), 'utf8'); } catch (err) { fail('Cannot read ' + f + '.', 2); }
        let next; try { next = G.importGroups(text); } catch (err) { fail(err.message, 2); }
        const names = new Set([...Object.keys(config.groups), ...Object.keys(next)]);
        for (const n of names) { console.log(n + ':'); show(G.diffSettings(config.groups[n] && config.groups[n].settings, next[n] && next[n].settings)); }
        if (!yes) { console.log('Nothing was written. Add --yes to replace the groups in config.json with the imported ones.'); return; }
        try { require('../src/settings').updateGroups(file, next); } catch (err) { fail(err.message, 2); }
        console.log('Written.'); return;
    }
    fail('Usage: vsa-idle groups [list|presets|show NAME|diff NAME PRESET|apply NAME PRESET [--yes]|export|import --file FILE [--yes]]', 2);
}

// ---- Reliability Scorecard (spec 12.59) ----
function cmdFarm(args, store) {
    const fh = require('../src/farm-history').createFarmHistory({ dir: store.dir });
    const sub = args[0];
    const when = (ms) => (ms ? new Date(ms).toISOString().replace('T', ' ').slice(0, 19) + ' UTC' : 'never');
    if (sub === 'status') {
        const labels = fh.labels();
        if (!labels.length) { console.log('No badge-page reading has been recorded yet (the history starts when card farming runs).'); return; }
        for (const l of labels) {
            const s = fh.status(l); const c = fh.completion(l);
            console.log(l + ': last good reading ' + when(s.lastGoodAt) + ', last reading ' + when(s.lastReadingAt) + ' (' + s.lastKind + '), ' + s.successRate + ' % of ' + s.readingsKept + ' reading(s) understood');
            console.log('   ' + s.note);
            console.log('   ' + (c.known ? c.gamesWithDrops + ' game(s) with drops left (' + c.dropsLeft + ' in total), ' + c.gamesFinished + ' without, ' + c.gamesUnknown + ' unknown (as of ' + when(c.basedOn) + ')' : c.note));
        }
        console.log('No finishing time is estimated: card drops are random.');
        return;
    }
    if (sub === 'history') {
        const label = args[1] && !args[1].startsWith('--') ? args[1] : null;
        if (args.includes('--csv')) { process.stdout.write(fh.exportData({ label, format: 'csv' })); return; }
        if (args.includes('--json')) { process.stdout.write(fh.exportData({ label })); return; }
        const labels = label ? [label] : fh.labels();
        if (!labels.length) { console.log('No history yet.'); return; }
        for (const l of labels) {
            console.log(l + ':');
            const ch = fh.changesOf(l, { limit: 30 });
            if (!ch.length) console.log('   no change of "drops left" recorded');
            for (const c of ch) console.log('   ' + when(c.at) + '  app ' + c.appid + '  ' + c.type + (c.from !== null || c.to !== null ? '  ' + (c.from === null ? '-' : c.from) + ' -> ' + (c.to === null ? '-' : c.to) : ''));
        }
        console.log('A decrease means the page now says fewer drops are left; it is not proof that a card was received.');
        return;
    }
    fail('Usage: vsa-idle farm status | history [LABEL] [--csv|--json]', 2);
}

function cmdCapacity(args, store) {
    const pi = args.indexOf('--profile');
    const gov = governorOf(store, null);
    let profile = pi >= 0 ? args[pi + 1] : null;
    if (!profile) { try { profile = gov.profile(); } catch (err) { profile = 'balanced'; } }
    let r; try { r = require('../src/capacity').report({ sys: require('../src/sysmon').readSystem(store.dir), profile, accounts: null }); } catch (err) { fail(err.message, 2); }
    if (args.includes('--json')) { console.log(JSON.stringify(r, null, 2)); return; }
    for (const x of r.rows) console.log('  ' + x.what.padEnd(58) + String(x.value).padEnd(18) + '[' + x.kind + ']' + (x.note ? '  ' + x.note : ''));
    for (const w of r.warnings) console.log('  WARNING: ' + w);
    console.log(r.note);
}

function cmdModuleSim(args, store) {
    const target = args.find((a) => !a.startsWith('--'));
    if (!target) fail('Usage: vsa-idle module-sim FOLDER|NAME [--json]', 2);
    const bm = require('../src/bundled-modules');
    let dir = target; let builtin = false;
    if (bm.names().includes(target)) { dir = bm.folderOf(target); builtin = target === 'twofa'; }
    const r = require('../src/module-sim').simulate(path.resolve(dir), { builtin, trust: builtin ? 'builtin' : bm.names().includes(target) ? 'bundled' : 'none' });
    if (args.includes('--json')) { console.log(JSON.stringify(r, null, 2)); return; }
    console.log('Module ' + (r.id || '(unreadable)') + ': scan verdict ' + r.scanVerdict + '; sandbox here: ' + r.sandbox.level + ' (' + r.sandbox.meaning + ')');
    for (const f of r.scanFindings) console.log('  ' + f.level.toUpperCase().padEnd(5) + ' ' + f.code + (f.file ? ' [' + f.file + ']' : '') + ': ' + f.message);
    for (const [title, list] of [['CAN', r.can], ['DEPENDS', r.depends], ['CANNOT', r.cannot]]) for (const x of list) console.log('  ' + title.padEnd(8) + x.what + ' - ' + x.why);
    if (r.network.length) { console.log('  Broker endpoints it could ask for:'); for (const n of r.network) console.log('    ' + n.id + ' -> ' + n.host + ' (sends ' + n.sends + ')'); }
    console.log('  Files: read ' + (r.files.read.join(', ') || 'none') + '; write ' + (r.files.write.join(', ') || 'none') + '; own data folder ' + (r.files.ownData ? 'yes' : 'no'));
    console.log(r.notProof);
}

function cmdModuleMatrix(args, store) {
    const mm = require('../src/module-matrix');
    const pkg = require('../package.json');
    const list = mm.readManifests([path.join(__dirname, '..', 'modules'), path.join(store.dir, 'modules-installed')]);
    const out = mm.matrix(list, { core: pkg.version, node: process.version, platform: process.platform });
    if (args.includes('--json')) { console.log(JSON.stringify(out, null, 2)); return; }
    console.log('Core ' + out.env.core + ', Node ' + out.env.node + ', ' + out.env.platform + '. ' + out.rows.length + ' module(s).');
    for (const r of out.rows) console.log('  ' + String(r.id).padEnd(22) + 'v' + String(r.version).padEnd(8) + 'core ' + r.core + ' | node ' + r.node + ' | os ' + r.os + ' | license ' + r.license + ' | maintainer ' + r.maintainer + ' | updated ' + r.lastUpdated + (r.notes.length ? '\n      ' + r.notes.join('; ') : ''));
    console.log(out.note);
}

function cmdPrivacyLab(args) {
    const r = require('../src/privacy-lab').run();
    if (args.includes('--json')) { console.log(JSON.stringify(r, null, 2)); process.exitCode = r.ok ? 0 : 1; return; }
    console.log('Privacy regression lab (made-up secrets, no network, none of your data):');
    for (const x of r.results) console.log('  ' + (x.status === 'pass' ? 'PASS' : 'FAIL') + '  ' + x.title + (x.leaks.length ? ' (' + x.leaks.length + ' leak(s) found)' : '') + (x.error ? ' [' + x.error + ']' : ''));
    console.log(r.ok ? 'No planted value came out through these paths. That does not cover paths that have no scenario here.' : 'A planted value came out: that path leaks. Do not export or share its output.');
    process.exitCode = r.ok ? 0 : 1;
}

function cmdIsolation(args) {
    if (args[0] !== 'check' || !args[1]) fail('Usage: vsa-idle isolation check instances.json', 2);
    let list; try { list = JSON.parse(require('fs').readFileSync(args[1], 'utf8')); } catch (err) { fail('Cannot read ' + args[1] + ': ' + err.message, 2); }
    if (!Array.isArray(list) || !list.length || list.length > 32) fail('The file must hold a list of 1 to 32 instances.', 2);
    const r = require('../src/instance-isolation').check(list.map((i) => ({ name: i.name, env: i.env && typeof i.env === 'object' ? i.env : {}, port: i.port, user: i.user })));
    for (const f of r.findings) console.log((f.level === 'fault' ? 'FAULT ' : 'RISK  ') + f.instances.join(' + ') + ': ' + f.why);
    console.log(r.ok ? 'No shared folder, key folder or port among these descriptions. It checks what you wrote down, not what is running.' : 'Instances would share state: fix the faults before starting them together.');
    process.exitCode = r.ok ? 0 : 1;
}

function cmdReleaseLog(args) {
    const rl = require('../src/release-log');
    if (args[0] !== 'verify') fail('Usage: vsa-idle release-log verify [--anchor HASH] [--json]', 2);
    const ai = args.indexOf('--anchor');
    const r = rl.verifyLog(require('path').join(__dirname, '..'), { anchor: ai >= 0 ? args[ai + 1] : null });
    if (args.includes('--json')) { console.log(JSON.stringify(r, null, 2)); process.exitCode = r.ok ? 0 : 1; return; }
    console.log('release-log.json: ' + r.entries + ' entr' + (r.entries === 1 ? 'y' : 'ies') + (r.last ? ', last ' + r.last : ''));
    if (r.ok) console.log('The chain is consistent' + (ai >= 0 ? ' and ends where your copy ends.' : '. Without --anchor this only shows the file was not edited in the middle: whoever can change the log can also rewrite all of it.'));
    else { for (const p of r.problems) console.log('PROBLEM: ' + p); process.exitCode = 1; }
}

async function cmdScorecard(args, store) {
    const sc = require('../src/scorecard');
    const root = path.join(__dirname, '..');
    if (args[0] === 'run' && args[1]) {
        const ids = args[1] === 'all' ? sc.load(root).categories.map((c) => c.id) : [args[1]];
        let bad = 0;
        for (const id of ids) {
            let e; try { e = await sc.run(root, store.dir, id, pkg.version); } catch (err) { fail(err.message, 2); }
            console.log(id.padEnd(16) + (e.fail === 0 && e.pass > 0 ? 'PASS' : 'FAIL') + '  ' + e.pass + ' passed, ' + e.fail + ' failed (' + e.files.length + ' file(s))');
            if (e.fail || !e.pass) bad++;
        }
        process.exit(bad ? 1 : 0);
    }
    if (args.length && !args.every((a) => a === '--json')) fail('Usage: vsa-idle scorecard [--json] | scorecard run AREA|all', 2);
    const r = sc.report(root, store.dir, pkg.version);
    if (args.includes('--json')) { console.log(JSON.stringify(r, null, 2)); return; }
    if (r.problems.length) console.log('[PROBLEM] ' + r.problems.slice(0, 3).join('; '));
    console.log('Reliability scorecard for ' + pkg.version + ' on ' + process.version + ' ' + process.platform + '/' + process.arch + '. One result per area; they are NOT added into a number.');
    for (const x of r.rows) {
        console.log('\n' + x.title + ': ' + x.verdict + (x.at ? ' (' + x.at.slice(0, 10) + ')' : '') + (x.source === 'NOT RUN' ? '' : ' - ' + x.detail));
        console.log('  covers: ' + x.scope);
        console.log('  does not show: ' + x.notCovered);
    }
    console.log('\nRun an area on this machine: vsa-idle scorecard run AREA (or all; it takes a few minutes).');
}

// ---- Dependency graph, SBOM, licenses, vulnerability watch, module conflicts (spec 12.40, 12.43, 12.44) ----
function cmdSupply(args) {
    const sc = require('../src/supply-chain');
    const root = path.join(__dirname, '..');
    const val = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
    const json = args.includes('--json');
    const sub = args[0];
    const emit = (text, label) => { const out = val('--out'); if (out) { require('../src/atomic-write').writeAtomic(path.resolve(out), text); console.log('Saved ' + label + ' to ' + path.resolve(out)); } else console.log(text); };
    try {
        if (sub === 'sbom') { emit(JSON.stringify(sc.sbom(root, { timestamp: val('--timestamp') || null }), null, 2) + '\n', 'the SBOM (CycloneDX 1.5)'); return; }
        if (sub === 'notices') { emit(sc.notices(root), 'THIRD-PARTY-NOTICES'); return; }
        if (sub === 'licenses') {
            const r = sc.licenseReport(root);
            if (json) { console.log(JSON.stringify(r, null, 2)); return; }
            console.log('Project license: ' + (r.project || 'not declared') + '. Components: ' + r.total + ' - allowed ' + r.allowed + ', needs a look ' + r.review + ', blocked ' + r.blocked + ', not declared / not recognised ' + r.unknown + '.');
            for (const a of r.attention) console.log('  ' + a.verdict.toUpperCase().padEnd(8) + a.name + ' ' + a.version + '  ' + (a.license || '(no license declared in the lock)'));
            console.log(r.note);
            return;
        }
        if (sub === 'impact' && args[1]) {
            const r = sc.impactOf(sc.readLock(root).components, args[1]);
            if (json) { console.log(JSON.stringify(r, null, 2)); return; }
            if (!r.present) { console.log(args[1] + ' is not in package-lock.json.'); return; }
            console.log(args[1] + ' ' + r.versions.join(', ') + ' is used directly by: ' + (r.directDependents.join(', ') || 'nothing') + '. An update of it can reach: ' + (r.affected.join(', ') || 'nothing else') + '.');
            return;
        }
        if (sub === 'graph') {
            const g = sc.readLock(root);
            if (json) { console.log(JSON.stringify(g, null, 2)); return; }
            console.log('Direct dependencies: ' + g.root.direct.join(', '));
            for (const c of g.components.filter((x) => !x.workspace)) console.log((c.name + '@' + c.version).padEnd(44) + (c.license || '?').padEnd(14) + (c.host || '?') + (c.installScript ? '  RUNS AN INSTALL SCRIPT' : '') + (c.dev ? '  (dev only)' : ''));
            console.log('\nMaintenance status and audit status are not in a lock file and are not shown (unknown, not guessed). Vulnerabilities: vsa-idle vuln check.');
            return;
        }
    } catch (err) { fail(err.message); }
    fail('Usage: vsa-idle supply graph [--json] | sbom [--out FILE] [--timestamp ISO] | licenses [--json] | notices [--out FILE] | impact NAME', 2);
}

function cmdVuln(args, store) {
    const vw = require('../src/vuln-watch');
    const sc = require('../src/supply-chain');
    if (args[0] === 'import' && args.length === 2) {
        try { const r = vw.importFile(store.dir, path.resolve(args[1])); auditOf(store).append('vuln.import', 'cli', { advisories: r.advisories }); console.log('Imported ' + r.advisories + ' advisory(ies), data dated ' + r.generatedAt + '. Nothing was downloaded or run. Check: vsa-idle vuln check'); } catch (err) { fail(err.message, 2); }
        return;
    }
    if (args[0] === 'check') {
        let comps;
        try { comps = sc.readLock(path.join(__dirname, '..')).components; } catch (err) { fail(err.message); }
        const r = vw.check(comps, vw.readDb(store.dir));
        if (args.includes('--json')) { console.log(JSON.stringify(r, null, 2)); process.exit(r.ran && r.findings.length === 0 ? 0 : 1); }
        if (!r.ran) { console.log('NOT RUN: ' + r.reason + '.'); process.exit(1); }
        console.log('Checked ' + r.checked + ' component(s) against ' + r.db.count + ' advisory(ies); the advisory file is dated ' + r.db.generatedAt + (r.db.ageDays !== null ? ' (' + r.db.ageDays + ' day(s) old' + (r.db.stale ? ', OLD: import a newer file' : '') + ')' : '') + '.');
        for (const f of r.findings) console.log('  AFFECTED  ' + f.component + ' ' + f.version + '  ' + f.id + (f.aliases.length ? ' (' + f.aliases.join(', ') + ')' : '') + (f.severity ? ' severity ' + f.severity : '') + (f.fixedIn.length ? '; fixed in ' + f.fixedIn.join(', ') : '; no fixed version listed') + (f.summary ? ' - ' + f.summary : ''));
        for (const u of r.unknown) console.log('  UNKNOWN   ' + u.component + ' ' + u.version + '  ' + u.id + ' (' + u.reason + ')');
        console.log(r.findings.length ? 'Nothing is fixed automatically. Update with a new release (deploy), after reading the advisory.' : 'No advisory in THIS file matches. That says nothing about advisories the file does not have.');
        process.exit(r.findings.length ? 1 : 0);
    }
    fail('Usage: vsa-idle vuln import FILE | vuln check [--json]', 2);
}

function cmdModuleConflicts(args, store) {
    const mc = require('../src/module-conflicts');
    const bm = require('../src/bundled-modules');
    const dirs = [path.join(__dirname, '..', 'modules'), path.join(store.dir, 'modules-installed')];
    const manifests = [];
    for (const d of dirs) {
        let names = []; try { names = fs.readdirSync(d); } catch (err) { continue; }
        for (const n of names.sort()) { try { manifests.push(JSON.parse(fs.readFileSync(path.join(d, n, 'module.json'), 'utf8'))); } catch (err) { /* not a module folder */ } }
    }
    const shipped = new Set(Object.keys(bm.BUNDLED));
    const found = mc.detect(manifests, { builtin: (id) => shipped.has(id) });
    if (args.includes('--json')) { console.log(JSON.stringify({ modules: manifests.length, findings: found }, null, 2)); return; }
    console.log(manifests.length + ' module manifest(s) read (shipped and installed). This reads module.json only; nothing was run.');
    if (!found.length) console.log('No conflict found in the manifests.');
    for (const f of found) console.log('  ' + f.level.toUpperCase().padEnd(6) + f.code + '  [' + f.modules.join(', ') + ']  ' + f.message);
}

// ---- Steam Integration Registry (spec 12.37) ----
function cmdSteam(args) {
    const sr = require('../src/steam-registry');
    if (args[0] !== 'registry') fail('Usage: vsa-idle steam registry [ID] [--json]', 2);
    const g = sr.load(path.join(__dirname, '..'));
    const want = args.slice(1).filter((a) => !a.startsWith('--'))[0];
    const list = want ? g.integrations.filter((e) => e.id === want) : g.integrations;
    if (want && !list.length) fail('No integration "' + want + '". Run: vsa-idle steam registry', 2);
    if (args.includes('--json')) { console.log(JSON.stringify({ problems: g.problems, integrations: list }, null, 2)); return; }
    if (g.problems.length) console.log('[PROBLEM] ' + g.problems.slice(0, 3).join('; '));
    for (const e of list) {
        if (!want) { console.log(e.id.padEnd(26) + e.verification.padEnd(22) + e.host); continue; }
        for (const k of ['kind', 'host', 'endpoint', 'method', 'purpose', 'dataClass', 'frequency', 'timeoutMs', 'limits', 'parser', 'parserVersion', 'verification', 'verificationNote', 'unknownShape']) if (e[k] !== undefined && e[k] !== null) console.log(k.padEnd(18) + e[k]);
        console.log('reads'.padEnd(18) + e.reads.join('; '));
    }
    if (!want) console.log('\nDetails: vsa-idle steam registry ID. "verification" is only what the project notes support; nothing here was checked against Steam by this command.');
}

// ---- Recovery Drill and Deterministic Replay (spec 12.32) ----
async function cmdDrill(args, store) {
    const drill = require('../src/recovery-drill');
    const files = args.filter((a) => !a.startsWith('--'));
    if (files.length !== 1) fail('Usage: vsa-idle drill FILE [--json]   (restores into a temporary folder and deletes it; live data is not touched)', 2);
    let buffer;
    try { buffer = fs.readFileSync(files[0]); } catch (err) { fail('Cannot read ' + files[0] + ' (' + err.code + ').', 2); }
    const password = await promptHidden('Backup password: ');
    const r = drill.run({ buffer, password, liveDirs: Object.values(backupDirs(store)) });
    drill.record(store.dir, r);
    try { auditOf(store).append('recovery.drill', 'cli', { ok: r.ok, files: r.files }); } catch (err) { /* the drill result stands */ }
    if (args.includes('--json')) { console.log(JSON.stringify(r, null, 2)); process.exit(r.ok ? 0 : 1); }
    console.log('Recovery drill (a trial restore into a temporary folder; the live data was not touched):');
    for (const st of r.steps) console.log('  ' + st.status.toUpperCase().padEnd(5) + st.name + (st.detail ? ' - ' + st.detail : ''));
    if (r.ok) {
        console.log('\nPASSED: this backup file opens and restores on this machine' + (r.backupAgeDays !== null ? ' (the backup is ' + r.backupAgeDays + ' day(s) old)' : '') + '.');
        console.log('Not proven: that a NEW machine has the same keys (see: vsa-idle recovery-plan), or that the accounts will log in again.');
    } else console.log('\nFAILED. Make a new backup (vsa-idle backup) and run this again; do not rely on this file.');
    process.exit(r.ok ? 0 : 1);
}

function cmdReplay(args, store) {
    const rp = require('../src/replay');
    const val = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
    const sub = args[0];
    if (sub === 'export') {
        const at = val('--at') ? Date.parse(val('--at')) : Date.now();
        const hours = val('--hours') === undefined ? 24 : Number(val('--hours'));
        if (!Number.isFinite(at)) fail('--at must be a date and time such as 2026-12-02T03:00:00Z', 2);
        if (!Number.isFinite(hours) || hours < 1 || hours > 168) fail('--hours must be 1 to 168', 2);
        let config;
        try { config = loadConfig(path.join(store.dir, 'config.json')); } catch (err) { fail('The config cannot be used: ' + err.message, 2); }
        const names = [...new Set([...store.listAccounts(), ...Object.keys(config.accountSettings)])];
        if (!names.length) fail('There are no accounts to describe.', 2);
        const e = rp.exportScenario({ config, accounts: names, fromMs: at, hours, note: val('--note') || '' });
        if (e.problems.length) { e.problems.forEach((x) => console.log('BLOCKED: ' + x)); process.exit(1); }
        const out = val('--out');
        if (out) { require('../src/atomic-write').writeAtomic(path.resolve(out), e.text); console.log('Saved ' + path.resolve(out) + '. READ IT before you share it: accounts appear as acct1, acct2 ...; the mapping to real names is not saved.'); }
        else { console.log(e.text); console.log('(not saved; use --out FILE. Read it before you share it.)'); }
        return;
    }
    if (sub === 'run' && args.length === 2) {
        let sc;
        try { sc = JSON.parse(fs.readFileSync(args[1], 'utf8')); } catch (err) { fail('Cannot read the scenario: ' + (err.code || 'not valid JSON'), 2); }
        const r = rp.run(sc);
        if (r.problems.length) { r.problems.forEach((x) => console.log('INVALID: ' + x)); process.exit(2); }
        console.log('REPLAY (schedule decisions only; no account is touched). ' + r.results.length + ' decision(s), fingerprint ' + r.fingerprint + ':');
        for (const x of r.results.filter((y) => y.match === false)) console.log('  DIFFERENT  ' + x.at + ' ' + x.account + ': expected ' + x.expected + ', the code decides ' + x.got);
        console.log(r.ok ? 'Same result as expected.' : r.mismatches + ' difference(s). This is the case to report.');
        console.log('Not replayed: hour limits, goals, breaker, resource limits, Steam replies.');
        process.exit(r.ok ? 0 : 1);
    }
    fail('Usage: vsa-idle replay export [--out FILE] [--at TIME] [--hours N] [--note TEXT] | replay run FILE', 2);
}

// ---- Data classification, data-flow map, privacy comparison (spec 12.23, 12.25) ----
function cmdData(args, store) {
    const dg = require('../src/data-governance');
    const root = path.join(__dirname, '..');
    const sub = args[0] && !args[0].startsWith('--') ? args[0] : 'map';
    const json = args.includes('--json');
    const g = dg.load(root);
    if (g.problems.length) console.log('[PROBLEM] ' + g.problems.slice(0, 3).join('; '));
    if (sub === 'map') {
        if (json) { console.log(JSON.stringify(g.inventory, null, 2)); return; }
        console.log('Every file this program writes, by class (Public, Internal, Private, Sensitive, Secret). "backup" says whether vsa-idle backup holds it. Folder: ' + store.dir);
        for (const cls of dg.CLASSES.slice().reverse()) {
            const items = g.inventory.filter((f) => f.class === cls); if (!items.length) continue;
            console.log('\n' + cls.toUpperCase());
            for (const f of items) console.log('  ' + f.name.padEnd(26) + ' ' + (f.inBackup ? 'backup' : 'no backup') + '; ' + f.protection + '; kept: ' + f.retention + '\n' + ' '.repeat(29) + f.contents);
        }
        return;
    }
    if (sub === 'show') {
        const f = g.inventory.find((x) => x.name === args[1] || x.name === args[1] + '/');
        if (!f) fail('Usage: vsa-idle data show NAME   (see: vsa-idle data map)', 2);
        console.log(JSON.stringify(f, null, 2)); return;
    }
    if (sub === 'flows') {
        if (json) { console.log(JSON.stringify(g.flows, null, 2)); return; }
        console.log('Where data goes: source -> component -> destination (class; consent; how to turn it off). Internet hosts the program or its modules can contact: ' + dg.allHosts(g.flows).join(', ') + '.');
        for (const f of g.flows) console.log('\n' + f.id + '\n  ' + f.source + '\n  -> ' + f.component + '\n  -> ' + f.destination + '\n  purpose: ' + f.purpose + '; class: ' + f.dataClass + '\n  consent: ' + f.consent + '\n  turn off: ' + f.canDisable);
        return;
    }
    if (sub === 'changes') {
        const from = args[1]; const to = args[2] && !args[2].startsWith('--') ? args[2] : pkg.version;
        if (!/^\d+\.\d+\.\d+$/.test(from || '')) fail('Usage: vsa-idle data changes FROM_VERSION [TO_VERSION]   (shows what changed after FROM, up to TO; itemized from 0.63.0 on)', 2);
        const list = dg.compare(g.privacy, from, to);
        if (json) { console.log(JSON.stringify(list, null, 2)); return; }
        console.log('Privacy changes after ' + from + ' up to ' + to + ' (earlier versions are not itemized in this form; see CHANGELOG.md):');
        if (!list.length) console.log('  nothing recorded in that range.');
        for (const v of list) { console.log('\n' + v.version); for (const c of v.changes) console.log('  [' + c.kind + '] ' + c.text); }
        return;
    }
    if (sub === 'check') {
        const r = dg.scan(store.dir, g.inventory);
        if (json) { console.log(JSON.stringify(r, null, 2)); if (r.plainSecrets.length) process.exitCode = 3; return; }
        if (r.error) fail('Cannot read the data folder (' + r.error + ').', 2);
        console.log('The data folder ' + store.dir + ' against the inventory: ' + r.rows.length + ' item(s) classified.');
        for (const x of r.rows.filter((y) => y.class === 'Secret' || y.class === 'Sensitive')) console.log('  ' + x.class.padEnd(9) + ' ' + x.name + ' - ' + x.state);
        if (r.unclassified.length) console.log('NOT in the inventory (tell the maintainer, or these are your own files): ' + r.unclassified.join(', '));
        if (r.plainSecrets.length) console.log('SECRET FILES THAT ARE PLAIN TEXT: ' + r.plainSecrets.join(', ') + '  -> vsa-idle vault seal');
        if (r.tooOpen.length) console.log('Readable by other users of this machine: ' + r.tooOpen.join(', ') + '  -> chmod 600');
        if (r.leftovers.length) console.log('Leftovers of earlier writes or edits (may hold old secrets): ' + r.leftovers.join(', '));
        if (!r.unclassified.length && !r.plainSecrets.length && !r.tooOpen.length) console.log('Nothing unexpected.');
        if (r.plainSecrets.length || r.tooOpen.length) process.exitCode = 3;
        return;
    }
    fail('Usage: vsa-idle data [map|show NAME|flows|changes FROM [TO]|check] [--json]', 2);
}

// ---- Security Evidence Center and State Attestation (spec 12.22, 12.60) ----
async function cmdEvidence(args, store) {
    const ev = require('../src/evidence');
    const root = path.join(__dirname, '..');
    const sub = args[0] && !args[0].startsWith('--') ? args[0] : 'list';
    const val = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
    const loaded = ev.load(root);
    const results = ev.readResults(store.dir); const release = ev.readRelease(root);
    const st = (c) => ev.status(c, results, release, pkg.version);
    if (loaded.problems.length) console.log('[PROBLEM] the claims file is not consistent: ' + loaded.problems.slice(0, 3).join('; '));
    if (sub === 'list') {
        if (args.includes('--json')) { console.log(JSON.stringify(loaded.claims.map((c) => ({ id: c.id, claim: c.claim, status: st(c) })), null, 2)); return; }
        console.log('Security claims, with the last result for each. These are statements about this program\'s code and tests, not certificates. "RELEASE" = the maintainer\'s build ran the suite; "RUN HERE" = you ran it on this machine (vsa-idle evidence verify).');
        for (const c of loaded.claims) { const s = st(c); console.log('  ' + s.verdict.padEnd(8) + ' [' + s.source + '] ' + c.id + ' - ' + c.claim); }
        return;
    }
    if (sub === 'show') {
        const c = loaded.claims.find((x) => x.id === args[1]);
        if (!c) fail('Usage: vsa-idle evidence show CLAIM   (ids: ' + loaded.claims.map((x) => x.id).join(', ') + ')', 2);
        const s = st(c);
        console.log(c.id + ': ' + c.claim + '\n\nEnforced by:'); c.mechanism.forEach((m) => console.log('  ' + m.file + ' - ' + m.what));
        console.log('\nTests: ' + c.tests.join(', ') + '\nLast result: ' + s.verdict + ' [' + s.source + ']' + (s.at ? ' at ' + s.at : '') + ' - ' + s.detail + '\nProgram version: ' + pkg.version + '; Node ' + process.version + ' on ' + process.platform + '/' + process.arch + '\n\nDoes NOT cover:'); c.limits.forEach((l) => console.log('  - ' + l));
        return;
    }
    if (sub === 'verify') {
        const which = args[1] && !args[1].startsWith('--') ? args[1] : null;
        const list = which ? loaded.claims.filter((c) => c.id === which) : loaded.claims;
        if (!list.length) fail('No such claim. See: vsa-idle evidence list', 2);
        console.log('Running the test files of ' + list.length + ' claim(s) on THIS machine (isolated temporary data folders; this can take a few minutes)...');
        const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'vsa-evidence-'));
        const saved = { d: process.env.VSA_IDLE_DIR, k: process.env.VSA_KEY_DIR, h: process.env.HOME };
        process.env.VSA_IDLE_DIR = path.join(tmp, 'data'); process.env.VSA_KEY_DIR = path.join(tmp, 'keys');
        const outcome = [];
        try { for (const c of list) outcome.push(await ev.runClaim(root, c, { version: pkg.version })); }
        finally { for (const [k, v] of [['VSA_IDLE_DIR', saved.d], ['VSA_KEY_DIR', saved.k], ['HOME', saved.h]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (err) { /* temp */ } }
        for (const r of outcome) { ev.saveResult(store.dir, r); console.log('  ' + (r.fail === 0 && r.pass > 0 ? 'PASS' : 'FAIL') + ' ' + r.id + ': ' + r.pass + ' passed, ' + r.fail + ' failed'); }
        auditOf(store).append('evidence.verify', 'cli', { claims: outcome.length, failed: outcome.filter((r) => r.fail > 0 || r.pass === 0).length });
        if (outcome.some((r) => r.fail > 0 || r.pass === 0)) process.exitCode = 3;
        return;
    }
    if (sub === 'key') {
        const { getVault } = require('../src/vault');
        if (args[1] === 'create') {
            try { const r = ev.createKey(store.dir, getVault()); auditOf(store).append('evidence.key.create', 'cli', { fingerprint: r.fingerprint }); console.log('Signing key created. Fingerprint: ' + r.fingerprint + '\nThe private key is sealed with your Vault key (it is part of the sealed data, so keep the key folder safe). Write the fingerprint down somewhere else: it is how a later reader knows a report came from this key.'); } catch (err) { fail(err.message, 2); }
            return;
        }
        const k = ev.keyInfo(store.dir);
        console.log(k ? 'Signing key fingerprint: ' + k.fingerprint : 'No signing key (reports are written unsigned). Create one: vsa-idle evidence key create');
        return;
    }
    if (sub === 'check-report') {
        let doc; try { doc = JSON.parse(fs.readFileSync(args[1], 'utf8')); } catch (err) { fail('Usage: vsa-idle evidence check-report FILE', 2); }
        const r = ev.verifyReport(doc);
        console.log(r.state === 'valid' ? 'VALID signature, key fingerprint ' + r.fingerprint + '. Compare it with the fingerprint you wrote down. This shows the file was not changed after signing, not that the machine was honest.' : r.state === 'unsigned' ? 'The report is not signed.' : 'INVALID: ' + r.reason);
        if (r.state === 'invalid') process.exitCode = 3;
        return;
    }
    if (sub === 'report') {
        const { getVault } = require('../src/vault');
        const cfg = (() => { try { return loadConfig(path.join(store.dir, 'config.json')); } catch (err) { return null; } })();
        const man = (() => { try { return require('crypto').createHash('sha256').update(fs.readFileSync(path.join(root, 'integrity-manifest.json'))).digest('hex'); } catch (err) { return null; } })();
        const rows = securityRows(store);
        const pol = (() => { try { const pe = require('../src/policy-engine'); return pe.evaluate(pe.read(store.dir).policy, policyFacts(store)).rows.map((r) => ({ id: r.id, mode: r.mode, status: r.status })); } catch (err) { return []; } })();
        const vault = getVault();
        let keyRows = []; try { keyRows = vault.status({ dataDirs: [store.dir] }).map((r) => ({ domain: r.domain, keyId: r.kid || null, problems: (r.problems || []).length })); } catch (err) { /* not readable */ }
        let integ = 'not checked'; try { integ = require('../src/integrity').verify(root).state; } catch (err) { /* keep */ }
        const facts = {
            version: pkg.version, manifestSha256: man, integrity: integ, node: process.version, platform: process.platform + '/' + process.arch, accounts: store.listAccounts().length,
            modules: cfg ? cfg.modules.map((m) => ({ path: m.path, grant: m.grant || '(defaults of a bundled module)' })) : [], keyRows,
            network: cfg ? { panel: cfg.web.enabled ? cfg.web.host + ':' + cfg.web.port : 'off', strictOffline: Boolean(cfg.strictOffline), chatMessages: Boolean(cfg.notify.telegram && cfg.notify.telegram.enabled), backupSentToChat: Boolean(cfg.notify.telegram && cfg.notify.telegram.sendBackup), isolateModules: cfg.isolateModules !== false } : {},
            checks: rows.map((r) => ({ name: r.name, status: r.status })), policy: pol
        };
        const report = ev.buildReport(facts, loaded.claims, results, release);
        const signing = args.includes('--sign');
        let doc = { report };
        if (signing) { try { doc = ev.sign(store.dir, vault, report); } catch (err) { fail(err.message, 2); } }
        const text = JSON.stringify(doc, null, 2) + '\n';
        const out = val('--out');
        if (out) { fs.writeFileSync(out, text, { mode: 0o600 }); auditOf(store).append('evidence.report', 'cli', { signed: signing, differences: report.differences.length }); console.log('Report written to ' + out + (signing ? ' (signed, key ' + doc.signature.fingerprint + ')' : ' (unsigned)') + '; ' + report.differences.length + ' difference(s). It contains no secrets and no logins; read it before you share it.'); }
        else process.stdout.write(text);
        return;
    }
    fail('Usage: vsa-idle evidence [list|show ID|verify [ID]|report [--sign] [--out FILE]|key [create]|check-report FILE]', 2);
}

// ---- Global Policy Engine (spec 12.18) ----
function policyFacts(store, { sandbox = false } = {}) {
    let config = null;
    try { config = loadConfig(path.join(store.dir, 'config.json')); } catch (err) { config = null; }
    let level = null;
    if (sandbox) { try { level = require('../src/sandbox-provider').detect().level; } catch (err) { level = null; } }
    return { config, sandboxLevel: level, root: path.join(__dirname, '..') };
}

function cmdPolicy(args, store) {
    const pe = require('../src/policy-engine');
    const sub = args[0] && !args[0].startsWith('--') ? args[0] : 'status';
    const val = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
    const json = args.includes('--json');
    const showRows = (ev) => {
        for (const r of ev.rows) console.log('  ' + r.status.toUpperCase().padEnd(10) + ' [' + r.mode + '] ' + r.id + ' - ' + r.title + (r.status === 'pass' || r.status === 'built-in' ? '' : '\n             ' + r.explanation));
    };
    if (sub === 'status' || sub === 'check') {
        const cur = pe.read(store.dir);
        const ev = pe.evaluate(cur.policy, policyFacts(store, { sandbox: args.includes('--sandbox-test') }));
        if (json) { console.log(JSON.stringify({ source: cur.source, rev: cur.policy.rev, problems: cur.problems, rows: ev.rows }, null, 2)); if (ev.blocking.length) process.exitCode = 3; return; }
        console.log('Policy revision ' + cur.policy.rev + ' (' + cur.source + '). A rule in mode "enforce" that is violated blocks a config apply; "warn" only reports. Built-in rules are guarantees of the code.');
        for (const p of cur.problems) console.log('  [PROBLEM] ' + p);
        showRows(ev);
        if (ev.blocking.length) { console.log('\n' + ev.blocking.length + ' blocking violation(s). Fix the setting, or (with a reason) change the mode: vsa-idle policy set RULE warn|off --reason "..." --yes'); process.exitCode = 3; }
        else if (ev.unknown.length) console.log('\nSome rules could not be checked (add --sandbox-test to run the sandbox self-test).');
        return;
    }
    if (sub === 'explain') {
        const id = args[1];
        const ev = pe.evaluate(pe.read(store.dir).policy, policyFacts(store, { sandbox: true }));
        const r = ev.rows.find((x) => x.id === id);
        if (!r) fail('Usage: vsa-idle policy explain RULE   (rules: ' + pe.RULES.map((x) => x.id).join(', ') + ')', 2);
        console.log(r.id + ' [' + r.mode + '] ' + r.status.toUpperCase() + '\n  ' + r.title + '\n  ' + r.explanation);
        return;
    }
    if (sub === 'set') {
        const [id, mode] = [args[1], args[2]];
        const reason = val('--reason');
        const dry = args.includes('--dry-run');
        if (!id || !mode) fail('Usage: vsa-idle policy set RULE enforce|warn|off [--reason "why"] (--dry-run | --yes)', 2);
        const cur = pe.read(store.dir).policy;
        const next = JSON.parse(JSON.stringify(cur)); next.rules[id] = mode === 'off' ? { mode, reason: reason || '' } : { mode };
        const problems = pe.validate(next);
        if (problems.length) fail('Not changed: ' + problems.join('; '), 2);
        const facts = policyFacts(store);
        const before = pe.evaluate(cur, facts); const after = pe.evaluate(next, facts);
        const b = before.rows.find((x) => x.id === id); const a = after.rows.find((x) => x.id === id);
        console.log((dry ? 'DRY RUN. ' : '') + id + ': ' + (cur.rules[id] ? cur.rules[id].mode : '-') + ' -> ' + mode + '; status now: ' + a.status + (a.blocking ? ' (this would BLOCK config apply)' : '') + (b.blocking && !a.blocking ? ' (it no longer blocks)' : ''));
        if (dry) return;
        if (!args.includes('--yes')) fail('Nothing was changed. Add --yes to apply.', 2);
        const r = pe.setMode(store.dir, id, mode, reason);
        if (!r.ok) fail('Not changed: ' + r.problems.join('; '), 2);
        auditOf(store).append('policy.set', 'cli', { rule: id, mode, rev: r.rev, reasonGiven: mode === 'off' });
        try { require('../src/decision-trace').createTrace({ dir: store.dir }).record({ event: 'policy-set', rule: id + ' -> ' + mode, permission: 'owner at the command line (--yes)', decision: 'allow', result: 'revision ' + r.rev }); } catch (err) { /* optional */ }
        console.log('Policy revision ' + r.rev + ' saved. Undo: vsa-idle policy rollback --yes');
        return;
    }
    if (sub === 'history') { const list = pe.historyList(store.dir); console.log(list.length ? 'Earlier revisions (oldest first):\n  ' + list.join('\n  ') : 'No earlier revision yet.'); return; }
    if (sub === 'rollback') {
        if (!args.includes('--yes')) fail('Usage: vsa-idle policy rollback [REVISION] --yes', 2);
        const rev = args[1] && /^\d+$/.test(args[1]) ? Number(args[1]) : null;
        const r = pe.rollback(store.dir, rev);
        if (!r.ok) fail('Not rolled back: ' + r.problems.join('; '), 3);
        auditOf(store).append('policy.rollback', 'cli', { rev: r.rev });
        console.log('Earlier revision put back as revision ' + r.rev + '.');
        return;
    }
    fail('Usage: vsa-idle policy [status|check] [--sandbox-test] [--json] | explain RULE | set RULE MODE [--reason ...] (--dry-run|--yes) | history | rollback [REV] --yes', 2);
}

// ---- Configuration Preview, Shadow Mode, Decision Trace (spec 12.17, 12.54) ----
function configValidator() {
    const { validate } = require('../src/config');
    const { openSecrets } = require('../src/config-secrets');
    return (raw) => validate(openSecrets(raw));
}

function readRawConfig(file) {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch (err) { if (err.code === 'ENOENT') return null; throw err; }
    try { return JSON.parse(text); } catch (err) { return null; }
}

function printPreview(p, file) {
    if (!p.valid) { console.log('The proposed file is NOT valid, nothing would be applied:\n  ' + p.error); return; }
    console.log('PREVIEW of ' + file + ' against the current config.json. Nothing was written.');
    if (p.currentInvalid) console.log('(The current config.json does not pass the check itself: ' + p.currentInvalid + ' - applying the proposed file would repair it.)');
    if (!p.changes.length) { console.log('No difference.'); return; }
    console.log('\nChanges (' + p.changes.length + '; secrets are never shown):');
    for (const c of p.changes.slice(0, 60)) console.log('  [' + c.kind + '] ' + c.path + (c.kind === 'added' ? ' = ' + c.to : c.kind === 'removed' ? ' (was ' + c.from + ')' : ': ' + c.from + ' -> ' + c.to));
    if (p.changes.length > 60) console.log('  ... and ' + (p.changes.length - 60) + ' more');
    console.log('\nAccounts whose settings change: ' + (p.affected.length ? p.affected.length : 'none'));
    for (const a of p.affected.slice(0, 40)) console.log('  ' + a.account + ': ' + a.what.join(', '));
    if (p.mass) console.log('  This touches ' + p.affected.length + ' accounts (a mass change).');
    if (p.schedule.length) {
        console.log('\nSIMULATION (Shadow Mode, nothing executed): the schedule would decide differently right now for:');
        for (const s of p.schedule) console.log('  ' + s.account + ': ' + s.before + ' -> ' + s.after + '  (' + s.ruleBefore + ' -> ' + s.ruleAfter + ')');
    }
    if (p.attention.length) {
        console.log('\nNeeds your attention:');
        for (const a of p.attention) console.log('  [' + a.level.toUpperCase() + '] ' + a.text);
    }
    if (p.policy && p.policy.violations.length) { console.log('\nPolicy:'); for (const v of p.policy.violations) console.log('  [' + (p.policy.blocking.includes(v.id) ? 'BLOCKS APPLY' : 'warning') + '] ' + v.id + ' (' + v.mode + '): ' + v.explanation); }
    if (p.plainSecrets && p.plainSecrets.length) console.log('\nPlain-text secret(s) in the proposed file: ' + p.plainSecrets.join(', ') + '. Applying seals them with your key.');
    console.log('\nThe running service reads config.json at start: restart it after applying.');
}

function cmdConfig(args, store) {
    const cp = require('../src/config-preview');
    const file = path.join(store.dir, 'config.json');
    const sub = args[0];
    const validateRaw = configValidator();
    const json = args.includes('--json');
    if (sub === 'preview' || sub === 'apply') {
        const proposed = args[1] && !args[1].startsWith('--') ? args[1] : null;
        if (!proposed) fail('Usage: vsa-idle config ' + sub + ' FILE' + (sub === 'apply' ? ' --yes [--confirm-critical]' : '') + '   (FILE is a copy of config.json you edited)', 2);
        let text;
        try { text = fs.readFileSync(proposed, 'utf8'); } catch (err) { fail('Cannot read ' + proposed + ': ' + err.message, 2); }
        let proposedRaw;
        try { proposedRaw = JSON.parse(text); } catch (err) { fail('The proposed file is not valid JSON (' + err.message + ').', 2); }
        const { sealSecrets } = require('../src/config-secrets');
        const pe = require('../src/policy-engine'); const polNow = pe.read(store.dir).policy;
        const p = cp.preview({ beforeRaw: readRawConfig(file), proposedRaw, validateRaw, accountNames: store.listAccounts(), seal: (raw) => sealSecrets(raw), policyCheck: (cfg) => pe.evaluate(polNow, { config: cfg, sandboxLevel: null, root: path.join(__dirname, '..') }) });
        if (sub === 'preview') { if (json) console.log(JSON.stringify(p, null, 2)); else printPreview(p, proposed); if (!p.valid) process.exitCode = 2; return; }
        printPreview(p, proposed);
        if (!p.valid) { process.exitCode = 2; return; }
        if (!p.changes.length) return;
        if (!args.includes('--yes')) fail('Nothing was applied. To apply: add --yes' + (p.needsCritical ? ' --confirm-critical' : '') + '.', 2);
        if (p.policy && p.policy.blocking.length) fail('Blocked by policy (mode "enforce"): ' + p.policy.blocking.join(', ') + '. Fix the setting, or change the rule with a reason: vsa-idle policy set RULE warn|off --reason "..." --yes', 3);
        if (p.needsCritical && !args.includes('--confirm-critical')) fail('This includes CRITICAL changes (listed above). Read them, then add --confirm-critical.', 2);
        const r = cp.apply({ file, dir: store.dir, proposedText: text, validateRaw, seal: (raw) => sealSecrets(raw) });
        if (!r.ok) fail('Not applied: ' + r.error, 3);
        auditOf(store).append('config.apply', 'cli', { changes: p.changes.length, accounts: p.affected.length, critical: p.attention.filter((a) => a.level === 'critical').length, backup: r.backupId || 'none' });
        try { require('../src/decision-trace').createTrace({ dir: store.dir }).record({ event: 'config-apply', rule: p.changes.length + ' change(s) in ' + p.affected.length + ' account(s)', permission: 'owner at the command line (--yes' + (p.needsCritical ? ', --confirm-critical' : '') + ')', decision: 'allow', result: 'written and read back' }); } catch (err) { /* the trace is optional */ }
        console.log('\nApplied. The previous config.json is saved as ' + (r.backupId || '(there was none)') + '. Undo: vsa-idle config rollback --yes' + (r.sealed.length ? '\nSealed: ' + r.sealed.join(', ') : '') + '\nRestart the service for it to take effect.');
        return;
    }
    if (sub === 'history') {
        const list = cp.history(store.dir);
        if (json) { console.log(JSON.stringify(list, null, 2)); return; }
        if (!list.length) { console.log('No earlier copy yet (one is made each time you apply a config).'); return; }
        console.log('Earlier copies of config.json (oldest first; the newest is what "rollback" puts back):');
        for (const e of list) console.log('  ' + e.id + '  ' + e.at + '  ' + e.bytes + ' bytes');
        return;
    }
    if (sub === 'rollback') {
        const id = args[1] && !args[1].startsWith('--') ? args[1] : null;
        if (!args.includes('--yes')) fail('Usage: vsa-idle config rollback [ID] --yes   (see the ids: vsa-idle config history). The file replaced is saved first, so this can be undone too.', 2);
        const r = cp.rollback({ file, dir: store.dir, id, validateRaw });
        if (!r.ok) fail('Not rolled back: ' + r.error, 3);
        auditOf(store).append('config.rollback', 'cli', { restored: r.restored, saved: r.replacedSavedAs || 'none' });
        try { require('../src/decision-trace').createTrace({ dir: store.dir }).record({ event: 'config-rollback', rule: 'restore ' + r.restored, permission: 'owner at the command line (--yes)', decision: 'allow', result: 'written and read back' }); } catch (err) { /* optional */ }
        console.log('Put back ' + r.restored + '. The file replaced is saved as ' + (r.replacedSavedAs || '(there was none)') + '. Restart the service for it to take effect.');
        return;
    }
    fail('Usage: vsa-idle config preview FILE [--json] | apply FILE --yes [--confirm-critical] | history | rollback [ID] --yes', 2);
}

function cmdShadow(args, store) {
    const shadow = require('../src/shadow');
    if (args[0] !== 'schedule') fail('Usage: vsa-idle shadow schedule [--at ISO_TIME] [--hours N] [--config FILE] [--json] [--record]   (a SIMULATION: no account is touched)', 2);
    const val = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
    const atText = val('--at');
    const at = atText ? Date.parse(atText) : Date.now();
    if (!Number.isFinite(at)) fail('--at must be a date and time such as 2026-12-02T03:00:00Z', 2);
    const hours = val('--hours') === undefined ? 24 : Number(val('--hours'));
    if (!Number.isFinite(hours) || hours < 1 || hours > 168) fail('--hours must be 1 to 168', 2);
    let config;
    const cfgFile = val('--config');
    try {
        if (cfgFile) { const raw = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); config = configValidator()(raw); } else config = loadConfig(path.join(store.dir, 'config.json'));
    } catch (err) { fail('The config cannot be used: ' + err.message, 2); }
    const names = [...new Set([...store.listAccounts(), ...Object.keys(config.accountSettings)])];
    const now = shadow.simulateAt(config, names, at);
    const range = shadow.simulateRange(config, names, at, { hours });
    if (args.includes('--record')) {
        const trace = require('../src/decision-trace').createTrace({ dir: store.dir });
        for (const r of now.rows) trace.record({ event: r.event, subject: r.account, rule: r.rule, permission: r.permission, decision: r.decision, result: r.result, simulated: true });
    }
    if (args.includes('--json')) { console.log(JSON.stringify({ simulated: true, now, range }, null, 2)); return; }
    console.log('SIMULATION (Shadow Mode). Nothing was executed and no account was touched.' + (cfgFile ? ' Config: ' + cfgFile : ' Config: the current config.json'));
    console.log('Time: ' + now.at + ' (time zone of the config: ' + config.ui.timeZone + ')');
    if (!names.length) console.log('There are no accounts (no saved login and no account settings).');
    for (const r of now.rows) console.log('  ' + r.account + ': would ' + r.decision.toUpperCase() + '  - ' + r.rule);
    console.log('\nNext ' + range.hours + ' h, when the schedule would change its decision:');
    for (const a of range.accounts) console.log('  ' + a.account + ': starts as ' + a.startsAs + (a.changes.length ? '; ' + a.changes.map((c) => c.at + ' -> ' + c.to).join('; ') : '; no change'));
    console.log('\nNot simulated: ' + now.notSimulated.join('; ') + '.');
}

function cmdTrace(args, store) {
    const dt = require('../src/decision-trace');
    const val = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
    const simulated = args.includes('--sim') ? true : args.includes('--real') ? false : undefined;
    const r = dt.createTrace({ dir: store.dir }).recent({ limit: val('--limit') === undefined ? 30 : Number(val('--limit')), simulated, event: val('--event') });
    if (args.includes('--json')) { console.log(JSON.stringify(r, null, 2)); return; }
    console.log('Decision trace (event -> rule -> permission -> decision -> result). Simulated lines say SIMULATION; accounts appear only as masked labels.');
    if (!r.entries.length) console.log('  nothing recorded yet (it records schedule pauses/resumes, config changes and, with --record, simulations).');
    for (const e of r.entries) console.log('  ' + dt.explain(e));
    if (r.damaged) console.log('  (' + r.damaged + ' damaged line(s) skipped)');
}

function cmdExceptions(args) {
    const se = require('../src/security-exceptions');
    const r = se.load(path.join(__dirname, '..'));
    if (args.includes('--json')) { console.log(JSON.stringify(r, null, 2)); if (se.blockers(r).length) process.exitCode = 3; return; }
    console.log('Security exceptions (what this program knowingly accepts). The risk readings are the maintainer\'s words, not measurements; there is no "percent secure".');
    for (const e of r.exceptions) {
        console.log('\n[' + e.id + '] ' + e.status.toUpperCase() + '  ' + e.title + '  (' + e.kind + ', risk: ' + e.risk.level + ')');
        console.log('    component: ' + e.component + '; from version ' + e.versions.from + (e.versions.to ? ' to ' + e.versions.to : ''));
        console.log('    why: ' + e.reason);
        console.log('    impact: ' + e.risk.impact + ' | likelihood: ' + e.risk.likelihood);
        console.log('    limits: ' + e.compensating.join('; '));
        console.log('    owner: ' + e.owner + '; reviewed ' + e.reviewed + '; review by ' + e.reviewBy + '; expires ' + e.expires + ' (' + e.daysLeft + ' day(s))');
    }
    for (const p of r.problems) console.log('\nPROBLEM: ' + p);
    if (se.blockers(r).length) process.exitCode = 3;
}

function cmdRisks(args) {
    const se = require('../src/security-exceptions');
    const r = se.load(path.join(__dirname, '..'));
    const id = args.find((a) => !a.startsWith('--'));
    const cards = id ? r.features.filter((f) => f.id === id) : r.features;
    if (id && !cards.length) fail('No such feature card: ' + id + '. Known: ' + r.features.map((f) => f.id).join(', '), 1);
    if (args.includes('--json')) { console.log(JSON.stringify(cards, null, 2)); return; }
    if (!id) { console.log('Feature risk cards (details: vsa-idle risks FEATURE). These are descriptions, not scores.'); for (const f of cards) console.log('  ' + f.id.padEnd(16) + f.name); return; }
    const f = cards[0];
    console.log(f.name + '\n  impact: ' + f.impact);
    for (const k of ['data', 'access', 'network', 'safeguards', 'tests', 'limits']) { console.log('  ' + k + ':'); for (const x of f[k]) console.log('    - ' + x); }
}

function cmdScope(args, store) {
    const { createScope } = require('../src/account-scope');
    const { accountIdFactory } = require('../src/capabilities');
    const { maskLogin } = require('../src/privacy');
    const sc = createScope({ dir: store.dir });
    const idOf = accountIdFactory(store.dir);
    const logins = store.listAccounts();
    const sub = args[0] || 'status';
    if (sub === 'status') {
        const s = sc.read();
        console.log('Outside modules without an entry see: ' + (s.communityDefault === 'all' ? 'ALL accounts (change: vsa-idle scope default none)' : 'NO accounts until you allow some (vsa-idle scope allow MODULE LOGIN)') + (s.damaged ? '   [account-scope.json is damaged: treated as "none"]' : ''));
        console.log('Bundled modules without an entry see all accounts. Quarantined accounts are never visible to any module.');
        const mods = Object.keys(s.modules);
        if (!mods.length) console.log('No module has its own list.');
        for (const m of mods) {
            const names = logins.filter((l) => s.modules[m].accounts.includes(idOf(l, m))).map(maskLogin);
            console.log('  ' + m + ': ' + s.modules[m].accounts.length + ' account id(s)' + (names.length ? ' (' + names.join(', ') + ')' : ' (none of the saved logins)'));
        }
        return;
    }
    if (sub === 'default') { if (!['all', 'none'].includes(args[1])) fail('Usage: vsa-idle scope default all|none', 2); sc.setCommunityDefault(args[1]); console.log('Outside modules without their own list now see ' + (args[1] === 'all' ? 'all accounts.' : 'no accounts.') + ' Effective for running modules within seconds (the list is read at each request).'); return; }
    if (sub === 'reset') { if (!args[1]) fail('Usage: vsa-idle scope reset MODULE', 2); sc.clear(args[1]); console.log(args[1] + ' has no own list now (the default applies).'); return; }
    if (sub === 'allow') {
        const mod = args[1];
        if (!mod || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(mod)) fail('Usage: vsa-idle scope allow MODULE LOGIN[,LOGIN...]   or   --none', 2);
        let chosen = [];
        if (!args.includes('--none')) {
            const wanted = String(args[2] || '').split(',').map((x) => x.trim()).filter(Boolean);
            if (!wanted.length) fail('Name at least one login (comma separated), or use --none.', 2);
            const unknown = wanted.filter((w) => !logins.includes(w));
            if (unknown.length) fail('Not a saved login: ' + unknown.map(maskLogin).join(', ') + '. Nothing was changed.', 1);
            chosen = wanted.map((w) => idOf(w, mod));
        }
        sc.setAccounts(mod, chosen);
        console.log(mod + ' may now see ' + (chosen.length ? chosen.length + ' account(s).' : 'no account.') + ' Check the module id with: vsa-idle module list');
        return;
    }
    fail('Usage: vsa-idle scope [status | allow MODULE LOGIN[,LOGIN...] | allow MODULE --none | reset MODULE | default all|none]', 2);
}

async function cmdAccountKeys(args, store) {
    const { createAccountKeys, AccountKeyError } = require('../src/account-keys');
    const ak = createAccountKeys({ dir: store.dir });
    const { maskLogin } = require('../src/privacy');
    const logins = store.listAccounts();
    const sub = args[0] || 'status';
    const need = (i) => { const l = args[i]; if (!l || !logins.includes(l)) fail('Not a saved login' + (l ? ': ' + maskLogin(l) : '') + '. Nothing was changed.', 1); return l; };
    try {
        if (sub === 'status') {
            const list = ak.status();
            console.log('Per-account data keys (each wrapped by the Vault "sessions" key). Nothing in the program is sealed with them yet: tokens, Guard secrets and sessions still use the domain keys.');
            if (!list.length) console.log('  none made.');
            for (const e of list) console.log('  ' + e.id + (e.destroyedAt ? '  DESTROYED ' + e.destroyedAt : '  versions: ' + e.versions.map((v) => 'v' + v.v + (v.retired ? ' (retired)' : '')).join(', ')));
            const mine = logins.map((l) => ak.idFor(l)); const have = new Set(list.map((e) => e.id));
            console.log('  saved logins with a key: ' + mine.filter((i) => have.has(i)).length + ' of ' + logins.length);
            return;
        }
        if (sub === 'create') { const r = ak.ensure(need(1)); console.log('Key ready for ' + r.id + ' (version ' + r.version + ').'); return; }
        if (sub === 'rotate') { const r = ak.rotate(need(1)); console.log('New key version ' + r.version + ' for ' + r.id + '. Old data still opens with the retired version until you re-seal it and run drop-retired.'); return; }
        if (sub === 'drop-retired') { const r = ak.dropRetired(need(1)); console.log('Dropped ' + r.dropped + ' retired version(s). Only do this after every value of this account was re-sealed with the new key.'); return; }
        if (sub === 'destroy') {
            const login = need(1);
            if (!args.includes('--yes')) fail('This makes everything sealed with this account\'s key unreadable on this machine. Backups made earlier still hold the key and the data. Add --yes to do it.', 2);
            const r = ak.destroy(login); console.log(r.destroyed ? 'Key destroyed for ' + r.id + '.' : 'Nothing destroyed: ' + r.reason + '.'); return;
        }
        if (sub === 'export') {
            const login = need(1); if (!args[2]) fail('Usage: vsa-idle account-keys export LOGIN FILE', 2);
            if (fs.existsSync(args[2])) fail(args[2] + ' exists; it is not overwritten.', 1);
            const pass = await promptHidden('Passphrase for the export (16+ characters): ');
            fs.writeFileSync(args[2], ak.exportAccount(login, pass), { mode: 0o600, flag: 'wx' });
            console.log('Written ' + args[2] + '. Keep the passphrase apart from the file.'); return;
        }
        if (sub === 'import') {
            if (!args[1]) fail('Usage: vsa-idle account-keys import FILE [--replace]', 2);
            const pass = await promptHidden('Passphrase of the export: ');
            const r = ak.importAccount(fs.readFileSync(args[1]), pass, { replace: args.includes('--replace') });
            console.log('Imported ' + r.versions + ' key version(s) for ' + r.id + '.'); return;
        }
    } catch (err) {
        if (err instanceof AccountKeyError) fail(err.message + ' (' + err.code + ')', 1);
        throw err;
    }
    fail('Usage: vsa-idle account-keys [status | create LOGIN | rotate LOGIN | drop-retired LOGIN | destroy LOGIN --yes | export LOGIN FILE | import FILE [--replace]]', 2);
}

function cmdDbRepair(args, store) {
    const rp = require('../src/repair-planner');
    const json = args.includes('--json');
    const at = args.indexOf('--only');
    const ids = at >= 0 && args[at + 1] ? args[at + 1].split(',').map((x) => x.trim()).filter(Boolean) : null;
    if (at >= 0 && !ids) fail('--only needs a list of item ids, for example --only r1,r3', 2);
    const p = rp.plan(store.dir);
    if (p.error) fail(p.error, 1);
    const show = () => {
        console.log('Data folder: ' + p.dir + ' - ' + p.counts.auto + ' automatic step(s), ' + p.counts.manual + ' for you to look at.');
        for (const i of p.items) {
            console.log('\n[' + i.id + '] ' + (i.kind === 'auto' ? 'AUTOMATIC ' + i.action : 'MANUAL') + '  ' + i.file);
            console.log('    problem: ' + i.problem); console.log('    will:    ' + i.will);
            if (i.kind === 'auto') { console.log('    risk:    ' + i.risk); console.log('    undo:    ' + i.undo); }
        }
        if (!p.items.length) console.log('Nothing to repair.');
    };
    if (!args.includes('--apply')) {
        if (json) console.log(JSON.stringify(p, null, 2)); else { show(); if (p.counts.auto) console.log('\nThis was a dry run: nothing was changed. To apply the automatic steps (service stopped): vsa-idle db-repair --apply --yes'); }
        if (p.items.some((i) => !i.info)) process.exitCode = 3; // something is wrong (exit 3); only notes about kept copies and sealed files exit 0
        return;
    }
    if (!args.includes('--yes')) { show(); fail('--apply also needs --yes: the plan above is what would be done. Nothing was changed.', 2); }
    recoverJournal(store, null);
    const r = rp.apply(store.dir, { journal: journalOf(store), holder: () => require('../src/run-lock').holder(store.dir), ids });
    try { auditOf(store).append(r.ok ? 'repair.done' : 'repair.failed', 'cli', { applied: r.applied.length, rolledBack: r.rolledBack }); } catch (err) { /* best effort */ }
    if (json) { console.log(JSON.stringify(r, null, 2)); if (!r.ok) process.exitCode = 3; return; }
    if (r.ok) { console.log(r.applied.length ? 'Done: ' + r.applied.join(', ') + '. Backup of every changed file: ' + r.backup : 'Nothing automatic to do.'); console.log('Check again: vsa-idle db-check'); return; }
    console.log('Repair stopped: ' + r.reason + (r.rolledBack ? ' Every step was put back.' : ' A step could NOT be put back: vsa-idle journal open.'));
    process.exitCode = 3;
}

function cmdJournal(args, store) {
    const sub = args[0] || 'list';
    const j = journalOf(store);
    if (sub === 'recover') {
        const running = require('../src/run-lock').holder(store.dir);
        if (running) fail('The service is running (process ' + running.pid + '). Recovery runs by itself at the next start; nothing was changed.');
        const res = recoverJournal(store, null);
        console.log(res.length ? res.map((r) => '  ' + r.id + '  ' + r.op + ': ' + r.outcome + ' (' + r.note + ')').join('\n') : 'No cut-off operation.');
        return;
    }
    if (sub === 'resolve') {
        if (!args[1]) fail('Usage: vsa-idle journal resolve ID [NOTE...]   (after you looked at the files by hand)', 2);
        const r = j.resolve(args[1], args.slice(2).join(' '));
        if (!r.ok) fail('Not changed: ' + r.reason, 1);
        auditOf(store).append('journal.resolve', 'cli', { id: String(args[1]).slice(0, 40) });
        console.log('Marked as checked.');
        return;
    }
    if (!['list', 'open'].includes(sub)) fail('Usage: vsa-idle journal [list [N] | open | recover | resolve ID [NOTE]]', 2);
    const all = j.all();
    const rows = sub === 'open' ? all.filter((t) => t.state === 'interrupted' || t.state === 'running') : all.slice(-Math.min(Math.max(parseInt(args[1], 10) || 20, 1), 200));
    if (!rows.length) { console.log(sub === 'open' ? 'No operation is waiting for a look.' : 'No operation was written down yet.'); return; }
    for (const t of rows) console.log('  ' + new Date(t.startedAt).toISOString() + '  ' + t.id + '  ' + t.op + '  ' + t.state + ' (' + t.steps.length + ' step(s))' + (t.reason ? '  ' + t.reason : ''));
    if (sub === 'open') { console.log('An "interrupted" operation could not be undone by the program. Look at the files, then: vsa-idle journal resolve ID NOTE'); process.exitCode = all.some((t) => t.state === 'interrupted') ? 3 : 0; }
}

function cmdResources(args, store) {
    const gov = governorOf(store, null);
    const { PROFILES } = require('../src/resource-governor');
    const sub = args[0] && !args[0].startsWith('--') ? args[0] : 'status';
    if (sub === 'profile') {
        const name = args[1];
        if (!name || name.startsWith('--')) fail('Usage: vsa-idle resources profile conservative|balanced|performance', 2);
        try { gov.setProfile(name); } catch (err) { fail(err.message, 2); }
        auditOf(store).append('resources.profile', 'cli', { profile: name });
        console.log('Resource profile: ' + name + '. A running service picks it up within about 15 seconds. It does not stop anything that already runs.');
        return;
    }
    if (sub !== 'status') fail('Usage: vsa-idle resources [status | profile NAME] [--json]', 2);
    const st = gov.sample();
    if (args.includes('--json')) { console.log(JSON.stringify({ profile: st.profile, paused: st.paused, reason: st.reason, limits: st.limits, system: st.system }, null, 2)); return; }
    const l = st.limits;
    console.log('Resource profile: ' + st.profile + (st.profileNote && st.profileNote !== 'default' && st.profileNote !== 'saved' ? ' (' + st.profileNote + ')' : ''));
    console.log('  new account sign-ins: one at a time, ' + l.startGapMs / 1000 + ' s apart; held above ' + l.memPause + '% memory or ' + l.loadPause + ' load per core, or when the disk is almost full');
    console.log('  requests to the outside world (Network Broker): at most ' + l.brokerPerMinute + ' per minute in all; identical public requests are answered from a short cache');
    if (st.system) console.log('  now: memory ' + (st.system.memory.usedPercent === null ? '?' : st.system.memory.usedPercent + '%') + ', load ' + st.system.load.join(' ') + ' on ' + st.system.cpus + ' core(s)' + (st.system.disk ? ', disk ' + st.system.disk.freePercent + '% free' : ''));
    console.log(st.paused ? '  NEW WORK IS HELD: ' + st.reason + '. What already runs is not touched.' : '  new work may start.');
    console.log('  Other profiles: ' + Object.keys(PROFILES).filter((p) => p !== st.profile).join(', ') + '  (vsa-idle resources profile NAME)');
    console.log('  These are limits the program sets for itself. They do not cap the memory or CPU of a module process; that is the job of the system sandbox.');
}

function cmdOps(args, store) {
    const { readHistory } = require('../src/account-ops');
    const sub = args[0] || 'list';
    if (sub === 'checked') {
        if (!args[1]) fail('Usage: vsa-idle ops checked ID [NOTE...]   (after you looked at the account; the operation is not repeated)', 2);
        const r = require('../src/account-ops').acknowledge(store.dir, args[1], args.slice(2).join(' '));
        if (!r.ok) fail('Not changed: ' + r.reason, 1);
        auditOf(store).append('operation.checked', 'cli', { id: args[1] });
        console.log('Marked as checked. It will not show as unknown any more.');
        return;
    }
    if (!['list', 'unknown'].includes(sub)) fail('Usage: vsa-idle ops [list [N] | unknown | checked ID [NOTE]]', 2);
    const n = sub === 'list' && Number(args[1]) > 0 ? Number(args[1]) : 30;
    let rows = readHistory(store.dir, sub === 'unknown' ? 500 : n);
    if (sub === 'unknown') rows = rows.filter((r) => r.status === 'unknown');
    if (!rows.length) { console.log(sub === 'unknown' ? 'No operation with an unknown outcome.' : 'No operation was recorded yet.'); return; }
    for (const r of rows) console.log((r.endedAt || r.createdAt ? new Date(r.endedAt || r.createdAt).toISOString() : '') + '  ' + r.status.padEnd(9) + ' ' + r.kind.padEnd(13) + ' ' + r.account + (r.reason && r.reason !== 'ok' ? '  - ' + r.reason : ''));
    if (rows.some((r) => r.status === 'unknown')) {
        console.log('\nUNKNOWN means the program does not know whether the change reached Steam. It is never repeated by itself. Look at the account (Steam Guard in the Steam app, the login on the Steam site), then decide.');
        process.exitCode = 3;
    }
}

function cmdDataFlow() {
    const flow = require('../src/flow');
    console.log('Data classes and where they may go (a pattern filter on top of structural rules; not a proof):\n');
    for (const c of flow.CLASSES) {
        const p = flow.POLICY[c];
        console.log(c);
        for (const k of ['read', 'process', 'export', 'log', 'retention', 'transmit']) console.log('  ' + k.padEnd(10) + p[k]);
    }
    console.log('\nHighest class each door accepts: ' + Object.entries(flow.SINKS).map(([k, v]) => k + ' = ' + v).join(', '));
    console.log('Capabilities that may carry real ids or codes (bundled modules only): ' + flow.FLOW_EXEMPT.join(', '));
}

// ---- Module authors (spec 33): create a project, pack it, verify a package ----
async function cmdModuleDev(args) {
    const action = args[0];
    const opts = {}; const rest = [];
    const WITH_VALUE = new Set(['id', 'name', 'description', 'author', 'version', 'license', 'core-min', 'core-max', 'needs', 'hosts', 'reason', 'endpoints', 'retention', 'files', 'key', 'provenance', 'sig', 'public-key', 'extract']);
    for (let i = 1; i < args.length; i++) {
        const a = args[i];
        if (!a.startsWith('--')) { rest.push(a); continue; }
        const k = a.slice(2);
        if (WITH_VALUE.has(k)) { const v = args[++i]; if (v === undefined) fail('--' + k + ' needs a value', 2); opts[k] = v; }
        else if (['no-frontend', 'storage', 'maintainer', 'yes'].includes(k)) opts[k] = true;
        else fail('Unknown option ' + a + '. See: vsa-idle help', 2);
    }
    const list = (v) => (v ? String(v).split(',').map((x) => x.trim()).filter(Boolean) : []);
    if (action === 'create') {
        if (!rest[0]) fail('Usage: vsa-idle module create FOLDER [--id ID --name TITLE --description TEXT --author NAME --version 0.1.0 --license MIT --core-min V --core-max V --no-frontend --needs a,b --hosts h --reason TEXT --endpoints e --storage --retention TEXT --files a,b --maintainer]', 2);
        const ask = async (label, def, key) => { if (opts[key] !== undefined) return opts[key]; if (!process.stdin.isTTY) return undefined; const a = (await promptLine(label + (def ? ' [' + def + ']' : '') + ': ')).trim(); return a || def || undefined; };
        const askYes = async (label, def, key) => { if (opts[key] !== undefined) return opts[key]; if (!process.stdin.isTTY) return def; const a = (await promptLine(label + ' (' + (def ? 'Y/n' : 'y/N') + '): ')).trim().toLowerCase(); return a ? a.startsWith('y') : def; };
        const o = { coreVersion: pkg.version, maintainer: Boolean(opts.maintainer) };
        o.id = await ask('Module id (2-24 lower-case letters, digits, dashes)', undefined, 'id');
        o.title = await ask('Name (up to 40 characters)', o.id, 'name');
        o.description = await ask('Short description', undefined, 'description');
        o.author = await ask('Author or organisation', undefined, 'author');
        o.version = await ask('Version', '0.1.0', 'version');
        o.license = await ask('License (SPDX, e.g. MIT, ISC, Apache-2.0)', 'MIT', 'license');
        o.coreMin = await ask('Lowest Core version', pkg.version, 'core-min');
        o.coreMax = await ask('Highest Core version (empty: no upper limit)', '', 'core-max');
        o.frontend = opts['no-frontend'] ? false : await askYes('Does it have a page (view.js)?', true, 'frontend-ask');
        o.needs = list(opts.needs !== undefined ? opts.needs : await ask('Permissions (comma list of ' + Object.keys(require('../src/module-sdk').CAPABILITIES).join(', ') + '; empty: none)', '', 'needs-ask'));
        if (o.needs.includes('network')) { o.hosts = list(await ask('Hosts the module may reach (comma list)', '', 'hosts')); o.reason = await ask('Why the network is needed', '', 'reason'); o.endpoints = list(opts.endpoints); }
        o.storage = await askYes('Does it store data in its own data folder?', false, 'storage');
        if (o.storage) { o.retention = await ask('How long is the data kept', undefined, 'retention'); o.files = list(opts.files); }
        try {
            const made = require('../src/module-create').createProject(rest[0], o);
            console.log('Made ' + path.resolve(rest[0]) + ': ' + made.files.join(', '));
            for (const w of made.warnings) console.log('Note: ' + w);
            console.log('The module has ' + (o.needs.length ? 'these permissions: ' + o.needs.join(', ') : 'NO permissions') + '. Nothing was installed.\nNext: node ' + path.join(rest[0], 'test', 'module.test.js') + '   then   vsa-idle module-kit check ' + rest[0] + ' --run' + (o.maintainer ? ' --maintainer' : ''));
        } catch (err) { fail(err.message, 2); }
        return;
    }
    if (action === 'pack') {
        if (!rest[0] || !rest[1] || !rest[1].endsWith('.zip')) fail('Usage: vsa-idle module pack FOLDER OUT.zip [--key PRIVATE-ED25519.pem] [--maintainer]', 2);
        try {
            const keyPem = opts.key ? fs.readFileSync(path.resolve(opts.key), 'utf8') : null;
            const r = require('../src/module-pack').pack(rest[0], { privateKeyPem: keyPem, coreVersion: pkg.version, maintainer: Boolean(opts.maintainer) });
            const out = path.resolve(rest[1]); const base = out.replace(/\.zip$/, '');
            fs.writeFileSync(out, r.zip); fs.writeFileSync(base + '.provenance.json', JSON.stringify(r.provenance, null, 2) + '\n');
            if (r.signature) fs.writeFileSync(base + '.sig', r.signature + '\n');
            console.log(path.basename(out) + ': ' + r.provenance.artifact.files + ' files, sha256 ' + r.provenance.artifact.sha256 + (r.signature ? ', signed (key ' + r.provenance.signer.keyId + ')' : ', not signed'));
            console.log('Wrote ' + path.basename(base) + '.provenance.json' + (r.signature ? ' and ' + path.basename(base) + '.sig' : '') + '. Give people the zip AND these files; they check them with: vsa-idle module verify-pack ' + path.basename(out));
        } catch (err) { fail(err.message, 2); }
        return;
    }
    if (action === 'verify-pack') {
        if (!rest[0]) fail('Usage: vsa-idle module verify-pack FILE.zip [--provenance FILE] [--sig FILE] [--public-key PUBLIC.pem] [--extract NEWFOLDER]', 2);
        const zipFile = path.resolve(rest[0]); const base = zipFile.replace(/\.zip$/, '');
        const maybe = (given, def) => { const f = given ? path.resolve(given) : def; try { return fs.readFileSync(f, 'utf8'); } catch (err) { if (given) fail('Cannot read ' + f, 2); return null; } };
        let provenance = null; const ptxt = maybe(opts.provenance, base + '.provenance.json'); if (ptxt) { try { provenance = JSON.parse(ptxt); } catch (err) { fail('The provenance file is not JSON.', 2); } }
        const sigText = maybe(opts.sig, base + '.sig'); const pubPem = opts['public-key'] ? maybe(opts['public-key'], null) : null;
        let buf; try { buf = fs.readFileSync(zipFile); } catch (err) { fail('Cannot read ' + zipFile, 2); }
        const r = require('../src/module-pack').verifyPack(buf, { provenance, signature: sigText ? sigText.trim() : null, publicKeyPem: pubPem, extractTo: opts.extract || null, coreVersion: pkg.version });
        console.log('Module package check (nothing was run, installed or sent):');
        for (const s of r.steps) console.log('  ' + s.status.padEnd(8) + s.name + ' - ' + s.detail);
        console.log(r.ok ? 'No step failed. This is not a proof of safety.' + (r.extractedTo ? '\nThe files are in ' + r.extractedTo + '. To add the module: vsa-idle module add ' + r.extractedTo : '') : 'At least one step FAILED. Do not add this module.');
        process.exit(r.ok ? 0 : 1);
    }
}


async function cmdModule(args, store) {
    const bundled = require('../src/bundled-modules');
    const { createModuleStore, ModuleStoreError } = require('../src/module-store');
    const { createModuleCenter } = require('../src/module-center');
    const { scanModule } = require('../src/module-scan');
    const configFile = path.join(store.dir, 'config.json');
    const consentLog = require('../src/consent').createConsentLog({ dir: store.dir, coreVersion: pkg.version });
    const mstore = createModuleStore({ dir: store.dir, consent: consentLog });
    const center = createModuleCenter({ configFile, store: mstore, getLoaded: () => ({ modules: [], problems: [] }) });

    const flags = { json: false, yes: false, update: false, purge: false, grant: [] };
    const rest = [];
    for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a === '--json') flags.json = true;
        else if (a === '--yes') flags.yes = true;
        else if (a === '--update') flags.update = true;
        else if (a === '--purge') flags.purge = true;
        else if (a === '--grant') { const v = args[++i]; if (!v) fail('--grant needs a list, like: --grant farmRead,statsRead', 2); flags.grant = v.split(',').map((x) => x.trim()).filter(Boolean); }
        else if (a.startsWith('--')) fail('Unknown option ' + a + '. See: vsa-idle help', 2);
        else rest.push(a);
    }
    const [action, name] = rest;
    const confirm = async (question) => {
        if (flags.yes) return true;
        if (!process.stdin.isTTY) fail('This asks for your answer: run it in a terminal, or add --yes if you have read the result above.', 2);
        return (await promptLine(question)).trim().toLowerCase() === 'yes';
    };

    if (action === 'observe') {
        const o = require('../src/module-observatory').createObservatory({ dir: store.dir });
        const v = o.view(center.describe());
        if (flags.json) { console.log(JSON.stringify(v, null, 2)); return; }
        for (const m of v.modules) {
            console.log(m.id + ' ' + m.version + ' (' + m.source + ') ' + (m.running ? 'running' : 'not running') + ', check: ' + m.verdict + ', granted: ' + (m.granted.join(', ') || 'none') + ', declared hosts: ' + (m.declaredHosts.join(', ') || 'none'));
            console.log('    isolation: ' + m.isolation);
            for (const c of m.manifestHistory.slice(0, 3)) console.log('    ' + new Date(c.t).toISOString() + ' changed: ' + c.what.join(', ') + ' (version ' + c.version + ')');
        }
        console.log('Not measured: ' + v.notMeasured.join(', ') + '. ' + v.note + ' Crash counters exist only inside the running program.');
        return;
    }
    if (action === 'list' || action === undefined) {
        const rows = center.describe();
        for (const m of rows) {
            console.log(m.key.padEnd(22) + (m.source === 'built-in' ? 'built in (switch off with "twofa": { "enabled": false } in config.json)' : (m.enabled ? 'enabled ' : 'disabled') + '  ' + m.source.padEnd(8) + '  safety check: ' + m.verdict + (m.source === 'added' ? (m.approved ? ', approved' : ', NOT approved') : '')));
        }
        return;
    }

    try {
        if (action === 'scan') {
            if (!name) fail('Usage: vsa-idle module scan NAME|FOLDER [--json]', 2);
            let report;
            if (Object.keys(bundled.BUNDLED).includes(name)) report = scanModule(bundled.folderOf(name), { trust: bundled.BUILTIN.includes(name) ? 'builtin' : 'bundled' });
            else if (mstore.isInstalled(name)) report = scanModule(mstore.installedPath(name), { trust: 'none' });
            else if (fs.existsSync(name)) report = scanModule(path.resolve(name), { trust: 'none' });
            else fail('"' + name + '" is not a bundled module, an added module or a folder.', 2);
            if (flags.json) console.log(JSON.stringify(report, null, 2)); else printModuleReport(report);
            process.exit(report.verdict === 'blocked' ? 1 : 0);
        }

        if (action === 'add') {
            if (!name) fail('Usage: vsa-idle module add FOLDER [--grant a,b] [--update] [--yes]', 2);
            const folder = path.resolve(name);
            if (!fs.existsSync(folder)) fail('There is no folder ' + folder, 2);
            const report = scanModule(folder, { trust: 'none' });
            printModuleReport(report);
            if (report.verdict === 'blocked') fail('The module was not added.');
            console.log('');
            console.log('Adding it copies these files into ' + mstore.root + ' and starts it with ' + (flags.grant.length ? 'these permissions: ' + flags.grant.join(', ') : 'no permissions (add --grant to give it some of what it asks for)') + '.');
            console.log('It runs in its own process, but the network is not restricted by the sandbox. Read the result above before you say yes.');
            if (!(await confirm('Type yes to add it: '))) fail('Not added.', 1);
            const done = mstore.install(folder, { update: flags.update, grant: flags.grant, configFile });
            auditOf(store).append('module.install', 'cli', { id: done.id, hash: done.report.hash.slice(0, 16), grant: flags.grant });
            console.log('Added "' + done.id + '" and approved these exact files (' + done.report.hash.slice(0, 16) + '). Restart "run" for it to start; the Modules page shows it.');
            return;
        }

        if (action === 'approve') {
            if (!name) fail('Usage: vsa-idle module approve ID', 2);
            const folder = mstore.isInstalled(name) ? mstore.installedPath(name) : path.resolve(name);
            if (!fs.existsSync(folder)) fail('No added module "' + name + '".', 2);
            const report = scanModule(folder, { trust: 'none' });
            printModuleReport(report);
            if (report.verdict === 'blocked') fail('Not approved.');
            if (!(await confirm('Type yes to approve exactly these files: '))) fail('Not approved.', 1);
            const listedHere = (bundled.readRaw(configFile).modules || []).some((m) => m && typeof m.path === 'string' && bundled.same(m.path, folder));
            if (flags.grant.length) {
                const bad = flags.grant.filter((g) => !report.needs.includes(g));
                if (bad.length) fail('--grant may list only what the module asks for: ' + (report.needs.join(', ') || 'nothing') + '.', 2);
            }
            mstore.approve(report.id, report, 'approve', flags.grant.length ? flags.grant : undefined);
            auditOf(store).append('module.approve', 'cli', { id: report.id, hash: report.hash.slice(0, 16), grant: flags.grant });
            if (flags.grant.length && listedHere) mstore.setListed(configFile, folder, true, flags.grant);
            console.log('Approved ' + report.id + ' (' + report.hash.slice(0, 16) + '). Restart "run" for the change to apply.');
            return;
        }

        if (action === 'receipts') {
            const check = consentLog.verify();
            for (const e of consentLog.list(name || null)) {
                console.log(e.at + '  #' + e.seq + '  ' + e.kind.padEnd(7) + e.module.id + ' ' + (e.module.version || '') + '  files ' + e.module.hash.slice(0, 16) + '  granted: ' + (e.capabilities.granted.join(', ') || 'nothing') + '  by ' + (e.approvedBy.osUser || '?') + ' (' + e.approvedBy.via + ')');
            }
            console.log(check.ok ? 'The chain of ' + check.count + ' receipt(s) is intact (it cannot show receipts cut off at the end).' : 'THE RECEIPT FILE WAS CHANGED: ' + check.problems.join('; '));
            if (!check.ok) process.exit(1);
            return;
        }

        if (action === 'revoke') {
            if (!name) fail('Usage: vsa-idle module revoke ID [--grant LIST]   (without --grant: every permission; while the program runs use the panel button for an instant effect)', 2);
            const a = mstore.approval(name);
            if (!a) fail('No approved module "' + name + '".', 2);
            const keep = flags.grant.length ? (a.grant || []).filter((g) => !flags.grant.includes(g)) : [];
            mstore.narrowGrant(name, keep);
            auditOf(store).append('module.revoke', 'cli', { id: name, kept: keep });
            if ((bundled.readRaw(configFile).modules || []).some((m) => m && typeof m.path === 'string' && bundled.same(m.path, mstore.installedPath(name)))) mstore.setListed(configFile, mstore.installedPath(name), true, keep);
            console.log('Permissions of ' + name + ' now: ' + (keep.join(', ') || 'none') + '. A running program keeps the old ones until it restarts; the panel button withdraws them at once.');
            return;
        }

        if (action === 'remove') {
            if (!name) fail('Usage: vsa-idle module remove ID [--purge]', 2);
            mstore.remove(name, { configFile, purge: flags.purge });
            auditOf(store).append('module.remove', 'cli', { id: name, purge: Boolean(flags.purge) });
            console.log('Removed "' + name + '"' + (flags.purge ? ' and its data folder' : ' (its data folder is kept; --purge removes it too)') + '. Restart "run" for the change to apply.');
            return;
        }

        if ((action === 'enable' || action === 'disable') && name) {
            if (bundled.BUILTIN.includes(name)) fail(name + ' is built into the program (since 0.32.1). Switch its page off with "twofa": { "enabled": false } in config.json.', 2);
            center.set(name, action === 'enable');
            console.log(name + ': ' + (action === 'enable' ? 'enabled' : 'disabled') + '. Restart "run" for the change to apply.');
            return;
        }
        fail('Usage: vsa-idle module list | enable NAME | disable NAME | scan NAME|FOLDER | add FOLDER | approve ID [--grant LIST] | revoke ID [--grant LIST] | receipts [ID] | remove ID', 2);
    } catch (err) {
        if (err instanceof ModuleStoreError && err.report) printModuleReport(err.report);
        fail(err.message);
    }
}

// Tokens for the local read-only API (/api/v1) and its description.
function cmdApi(args, store) {
    const { createApiTokens, DEFAULT_DAYS } = require('../src/api-tokens');
    const tokens = createApiTokens({ dir: store.dir });
    const [what, action, ...rest] = args;
    if (what === 'openapi' && !action) { console.log(JSON.stringify(require('../src/api-v1').openapi(pkg.version), null, 2)); return; }
    if (what !== 'token' || !['create', 'list', 'revoke'].includes(action)) fail('Usage: vsa-idle api token create LABEL [--days N] | api token list | api token revoke ID | api openapi', 2);
    try {
        if (action === 'list') {
            const rows = tokens.list();
            if (!rows.length) console.log('No API tokens.');
            rows.forEach((t) => console.log(t.id + '  ' + t.label.padEnd(24) + t.scopes.join(',') + '  until ' + new Date(t.expiresAt).toISOString().slice(0, 10) + (t.expired ? '  EXPIRED' : '')));
            return;
        }
        if (action === 'revoke') {
            if (!rest[0]) fail('Usage: vsa-idle api token revoke ID', 2);
            auditOf(store).append('api.token.revoke', 'cli', { id: rest[0] });
            console.log(tokens.revoke(rest[0]) ? 'Revoked ' + rest[0] + '.' : 'No token ' + rest[0] + '.');
            return;
        }
        let days = DEFAULT_DAYS;
        const label = [];
        for (let i = 0; i < rest.length; i++) {
            if (rest[i] === '--days') days = Number(rest[++i]);
            else label.push(rest[i]);
        }
        const made = tokens.create({ label: label.join(' '), days });
        auditOf(store).append('api.token.create', 'cli', { id: made.id, label: made.label, days });
        console.log('API token (read only, valid until ' + new Date(made.expiresAt).toISOString().slice(0, 10) + '). It is shown only now; only its hash is kept:');
        console.log(made.token);
        console.log('Use it: curl -H "Authorization: Bearer ' + made.token.slice(0, 8) + '..." http://127.0.0.1:8787/api/v1/status   (id ' + made.id + ', revoke: vsa-idle api token revoke ' + made.id + ')');
    } catch (err) {
        fail(err.message);
    }
}

async function cmdNotifyTest(args, store) {
    if (args.length > 1) fail('Usage: vsa-idle notify-test [ntfy|discord|webhook]', 2);
    const config = loadConfig(path.join(store.dir, 'config.json'));
    if (args.length === 1) {
        const nc = require('../src/notify-channels');
        if (!nc.TYPES.includes(args[0])) fail('Unknown channel "' + args[0] + '". Known: ' + nc.TYPES.join(', ') + '.', 2);
        const ch = config.notify.channels && config.notify.channels[args[0]];
        if (!ch || !ch.url) fail('Set "notify.channels.' + args[0] + '.url" in config.json first.', 2);
        const r = await nc.createChannels({ channels: { [args[0]]: ch } }).test(args[0]);
        if (r.ok) { console.log('Sent a test message to ' + args[0] + '. The address was not printed and is not stored anywhere else.'); return; }
        fail('Not sent: ' + r.error);
    }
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
    if (!config.backup.password) fail('Set "backup.password" in config.json first (at least ' + require('../src/backup').MIN_PASSWORD + ' characters, kept outside Telegram): the backup file is encrypted with it and the password is never sent.', 2);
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
    // One resolver for every component (src/paths.js); the data folder is the one the store really uses.
    const d = require('../src/paths').resolveDirs({ vsa: store.dir });
    const out = { vsa: d.vsa, r4rConfig: d.r4rConfig, r4rApp: d.r4rApp };
    if (d.separateControl) out.r4rControl = d.r4rControl;
    return out;
}

// The Steam group of the project: the link is set here (not in the panel), accounts join it from the panel on a click.
function cmdGroup(args, store) {
    const { createProjectGroup, GroupError } = require('../src/project-group');
    const engine = createProjectGroup({ dir: store.dir, idlers: [] });
    const sub = args[0];
    if (sub === 'set' && args.length === 2) {
        try { console.log('The project group is set: ' + engine.set(args[1]).url + '\nThe panel shows it on the Steam group page; no restart is needed.'); } catch (err) { fail(err instanceof GroupError ? err.message : 'Could not save it: ' + (err.code || err.message), 2); }
        return;
    }
    if (sub === 'show' && args.length === 1) {
        const s = engine.snapshot();
        console.log(s.configured ? 'Project group: ' + s.url : 'The project group is not set. Set it with: vsa-idle group set https://steamcommunity.com/groups/NAME');
        return;
    }
    if (sub === 'clear' && args.length === 1) { console.log(engine.clear() ? 'The project group was removed.' : 'There was no group set.'); return; }
    fail('Usage: vsa-idle group set LINK | show | clear', 2);
}

// The Rep4Rep bot is built in. "r4r key" is the only way to give it the API key (never through the panel or config.json).
async function cmdR4r(args, store) {
    const { createRep4rep, RepError } = require('../src/rep4rep');
    const engine = createRep4rep({ dir: store.dir, idlers: [], log: { info() {}, warn: (m) => console.error(m) } });
    const sub = args[0];

    if (sub === 'key') {
        if (args[1] === '--clear') { console.log(engine.clearKey() ? 'The Rep4Rep API key was deleted.' : 'There was no key.'); return; }
        const { promptHidden } = require('../src/prompt');
        let key;
        try { key = await promptHidden('Rep4Rep API key (Rep4Rep: Settings -> API key; nothing is shown while you type): '); } catch (err) { fail(err.message, 2); }
        process.stdout.write('\n');
        try { engine.setKey(key); } catch (err) { fail(err instanceof RepError ? err.message : 'Could not save the key: ' + (err.code || err.message), 1); }
        console.log('The key is saved (encrypted). A running service picks it up on its next pass; no restart is needed.');
        return;
    }
    if (sub === 'status' && args.length === 1) {
        const s = engine.snapshot();
        console.log('Rep4Rep bot: ' + (s.enabled ? 'on' : 'off') + ', API key: ' + (s.hasKey ? 'set' : 'NOT set (run: vsa-idle r4r key)') + ', accounts switched on: ' + s.accountsOn);
        console.log('Switch accounts on or off in the panel (Rep4Rep page); the accounts are the QR-signed ones that also idle.');
        return;
    }
    if (sub === 'insights') {
        // Read-only analysis of the history of finished passes (spec 21.8). Offline it shows the history only; the live queue, the simulation and the exclusion reasons need the running program.
        const ins = require('../src/rep4rep-insights').createRep4repInsights({ dir: store.dir });
        if (args.includes('--clear')) { if (!args.includes('--yes')) fail('This deletes the Rep4Rep pass history. Add --yes to do it.', 2); ins.clear(); console.log('The Rep4Rep pass history was deleted.'); return; }
        const v = ins.view(null);
        if (args.includes('--json')) { console.log(JSON.stringify(v, null, 2)); return; }
        console.log('Rep4Rep Insights (read-only). Passes kept: ' + v.cycles.kept + (v.historyDamaged ? ' (part of the file was damaged and skipped)' : ''));
        for (const c of v.cycles.shown) console.log('  ' + new Date(c.at).toISOString().slice(0, 16).replace('T', ' ') + '  ' + c.seconds + ' s  accounts ' + c.accounts + '  posted ' + c.posted + '  submitted ' + c.submitted + (c.error ? '  ERROR: ' + c.error : ''));
        if (v.perAccount.length) { console.log('Per account (masked login):'); for (const r of v.perAccount) console.log('  ' + r.label + '  passes ' + r.cycles + '  posted ' + r.posted + '  refused ' + r.refused + '  failed ' + r.failed + '  session lost ' + r.sessionLost + '  limit reached ' + r.limitReached); }
        const errs = v.errors.filter((e) => e.count); if (errs.length) console.log('Errors: ' + errs.map((e) => e.kind + ' x' + e.count).join(', '));
        console.log(v.distribution.note || ('Distribution: ' + (v.distribution.uneven.length ? v.distribution.uneven.map((u) => u.label + ' ' + u.direction).join('; ') : 'no account far from an even split') + '.'));
        console.log('Resources: ' + v.resources.note);
        console.log('The live queue, the next-pass simulation and the reason an account is left out are in the running program (panel API rep4repInsights).');
        return;
    }
    if (sub === 'import-old' && (args.length === 1 || (args.length === 3 && args[1] === '--app'))) {
        // From the old separate bot (before 0.32.0): the accounts added on its page and the API key. Nothing else is taken over.
        const dirs = backupDirs(store);
        if (args[1] === '--app') dirs.r4rApp = path.resolve(args[2]);
        const fsx = require('fs');
        let ids = [];
        try { ids = JSON.parse(fsx.readFileSync(path.join(dirs.r4rConfig, 'panel', 'qr-accounts.json'), 'utf8')).accounts.map((a) => String(a.steamId)); } catch (err) { /* none */ }
        let imported = 0;
        try { imported = engine.importAccounts(ids); } catch (err) { fail('Could not save: ' + (err.code || err.message), 1); }
        let keyDone = false;
        try {
            const raw = JSON.parse(fsx.readFileSync(path.join(dirs.r4rApp, 'config.json'), 'utf8')).apiToken;
            const key = require('../src/vault').getVault().openMaybe('sessions', 'sessions|r4r/config.json#apiToken', String(raw || '')).trim();
            if (key && !/^YOUR_/i.test(key) && !engine.hasKey()) { engine.setKey(key); keyDone = true; }
        } catch (err) { /* no old key, or not readable */ }
        console.log('Accounts taken over: ' + imported + (ids.length - imported ? ' (' + (ids.length - imported) + ' already there or not valid)' : '') + '. API key: ' + (keyDone ? 'taken over' : (engine.hasKey() ? 'already set' : 'not found, run: vsa-idle r4r key')) + '.');
        console.log('The old bot is not needed any more. Switch the bot on in the panel (Rep4Rep page).');
        return;
    }
    if (sub === 'purge-old') {
        // Leftovers of the old separate bot. The 2FA secrets (steam-2fa.json, *.2fa-pending.json) are NOT touched.
        const dirs = backupDirs(store);
        const fsx = require('fs');
        const targets = [path.join(dirs.r4rConfig, 'steam-passwords.json'), path.join(dirs.r4rConfig, 'panel'), path.join(dirs.r4rApp, 'steamprofiles.db'), path.join(dirs.r4rApp, 'config.json')]
            .filter((f) => fsx.existsSync(f));
        if (targets.length === 0) { console.log('No leftovers of the old bot found.'); return; }
        targets.forEach((f) => console.log('  ' + f));
        if (!args.includes('--yes')) { console.log('Nothing was deleted. Make a backup first (vsa-idle backup), then run: vsa-idle r4r purge-old --yes'); return; }
        for (const f of targets) { try { fsx.rmSync(f, { recursive: true, force: true }); } catch (err) { console.error('could not delete ' + f + ' (' + (err.code || 'error') + ')'); } }
        console.log('Deleted. Old copies in the previous program folder (apps/vsa-core.old/r4r) are not touched: delete that folder yourself when you no longer need a rollback.');
        return;
    }
    fail('Usage: vsa-idle r4r key [--clear] | status | import-old | purge-old [--yes]', 2);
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
        file = backup.seal(found.map((f) => ({ path: f.path, data: backup.readEntry(f) })), password);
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

    console.log('\nNot restored (it is not in a backup, or must be set up again):');
    backup.summarize(opened).notRestored.forEach((line) => console.log('  - ' + line));
    if (!yes) {
        console.log('\nNothing was changed. Stop the service first (sudo systemctl stop vsa-idle), then run again with --yes.');
        return;
    }
    const running = require('../src/run-lock').holder(store.dir);
    if (running) fail('The service is running (process ' + running.pid + '). Stop it first (sudo systemctl stop vsa-idle); nothing was changed.');
    recoverJournal(store, null);
    let written;
    try { written = backup.apply(opened.files, planned, null, journalOf(store)); } catch (err) { fail(err.message); }
    auditOf(store).append('backup.restore', 'cli', { files: written });
    console.log('Restored ' + written + ' file(s); every file was written in full or none. Start the service again (sudo systemctl start vsa-idle).');
    console.log('Next: open the panel with a new access token (vsa-idle web-token), check the modules (module list) and approve them again; panel sessions and local API tokens are not in a backup.');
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

    console.log('OK: the file opens with this password and is not damaged' + (info.version >= 2 ? ' (format 2: every file checked against its size and checksum).' : ' (format 1, older: no per-file checksums; make a new backup to get format 2).'));
    console.log('Made ' + (info.createdAt || 'at an unknown time') + ', ' + info.count + ' file(s), ' + info.bytes + ' bytes after unpacking:');
    info.paths.forEach((p) => console.log('  ' + p));
    console.log('\nNot in a backup, and not restored: ' + info.notRestored.join('; ') + '.');
    console.log('Nothing was written. To put it back, stop the service and use: vsa-idle restore FILE --yes');
}

// Who can open the folders with tokens and keys. Windows: the ACL (by SID); elsewhere: the mode bits.
// What kind of system-level sandbox this machine offers for modules that do not ship with the program.
function cmdSandbox(args) {
    if (args.length !== 1 || args[0] !== 'check') fail('Usage: vsa-idle sandbox check', 2);
    const status = require('../src/sandbox-provider').detect();
    console.log('Level: ' + status.level + (status.backend ? ' (' + status.backend + ')' : ''));
    if (status.level === 'supported') console.log('The self-test passed: no network, no view of other processes, no home folder, a private /tmp, a working message channel. Modules from outside may start (after you approved them).');
    else {
        status.reasons.forEach((r) => console.log('- ' + r));
        console.log('Modules that do not ship with this program stay off. The built-in modules keep running under the Node permission model.');
    }
    process.exit(status.level === 'supported' ? 0 : 1);
}

function cmdAcl(args, store) {
    const { getVault } = require('../src/vault');
    const sub = args[0];
    if (!['check', 'fix'].includes(sub) || args.length !== 1) fail('Usage: vsa-idle acl check | acl fix', 2);
    const dirs = [store.dir, getVault().keyDir(), backupDirs(store).r4rConfig].filter((d, i, all) => all.indexOf(d) === i);
    let bad = 0;

    if (process.platform === 'win32') {
        const acl = require('../src/winacl');
        for (const dir of dirs) {
            if (!fs.existsSync(dir)) { console.log('SKIP  ' + dir + ' (does not exist)'); continue; }
            const r = sub === 'fix' ? acl.harden(dir) : acl.inspect(dir);
            console.log((r.ok ? 'OK    ' : 'FAIL  ') + dir);
            (r.error ? [r.error] : r.problems).forEach((p) => console.log('      ! ' + p));
            if (!r.ok) bad++;
        }
        if (sub === 'check' && bad) console.log('\nRepair with: vsa-idle acl fix (removes access for everyone but you, SYSTEM and Administrators).');
    } else {
        for (const dir of dirs) {
            let st;
            try { st = fs.statSync(dir); } catch (err) { console.log('SKIP  ' + dir + ' (does not exist)'); continue; }
            const mode = st.mode & 0o777;
            const open = (mode & 0o077) !== 0;
            if (open && sub === 'fix') { fs.chmodSync(dir, 0o700); console.log('FIXED ' + dir + ' (was ' + mode.toString(8) + ', now 700)'); continue; }
            console.log((open ? 'FAIL  ' : 'OK    ') + dir + ' (mode ' + mode.toString(8) + ')');
            if (open) bad++;
        }
    }
    if (bad) process.exit(1);
}

async function cmdVault(args, store) {
    const { getVault } = require('../src/vault');
    const tools = require('../src/vault-tools');
    const dirs = backupDirs(store);
    const sub = args[0];

    if (sub === 'status') {
        const dataDirs = [dirs.vsa, dirs.r4rConfig];
        let bad = 0;
        for (const k of getVault().status({ dataDirs })) {
            console.log(k.domain.padEnd(9) + (k.ok ? 'OK    ' : 'FAIL  ') + 'source: ' + k.source + (k.file ? ' (' + k.file + ')' : '') + (k.kid ? ', key id ' + k.kid : ''));
            k.problems.forEach((p) => console.log('          ! ' + p));
            if (!k.ok) bad++;
        }
        if (bad) process.exit(1);
        return;
    }
    if (sub === 'recovery') {
        const rec = require('../src/recovery-key');
        const action = args[1];
        const vault = getVault();
        const confirm = async (question) => {
            if (!process.stdin.isTTY) fail('This asks for your answer: run it in a terminal.', 2);
            return (await promptLine(question)).trim().toLowerCase() === 'yes';
        };
        const currentKids = () => { const out = {}; for (const d of rec.DOMAINS) { try { out[d] = vault.keyFor(d).kid; } catch (err) { out[d] = null; } } return out; };
        const fileArg = () => { const f = args[2] && !args[2].startsWith('--') ? args[2] : null; if (!f) fail('Usage: vsa-idle vault recovery ' + action + ' FILE', 2); return path.resolve(f); };
        const readRecoveryFile = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) { fail('Cannot read the recovery file ' + file + ': ' + err.message.slice(0, 120)); return null; } };
        if (action === 'status') {
            const st = rec.statusOf(rec.readInfo(store.dir), currentKids());
            if (st.state === 'none') console.log('No recovery copy was made on this machine. If the key folder (' + vault.keyDir() + ') is lost, the sealed secrets cannot be read. Make one: vsa-idle vault recovery create');
            else if (st.state === 'stale') console.log('The recovery file from ' + st.createdAt + ' does NOT cover the current key(s): ' + st.stale.join(', ') + ' (a key was replaced since). Make a new one: vsa-idle vault recovery create');
            else console.log('A recovery file from ' + st.createdAt + ' covers the current keys. This only says it was made: test it with: vsa-idle vault recovery check FILE');
            return;
        }
        if (action === 'create') {
            const o = args.indexOf('--out');
            const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
            const out = path.resolve(o !== -1 && args[o + 1] ? args[o + 1] : 'vsa-recovery-' + stamp + '.json');
            const inside = [vault.keyDir(), store.dir].map((d) => path.resolve(d)).find((d) => out === d || out.startsWith(d + path.sep));
            if (inside) fail('The recovery file would be inside ' + inside + ', next to what it protects. Choose a place outside it (--out FILE) and move it off this machine afterwards.', 2);
            if (fs.existsSync(out)) fail(out + ' already exists; choose another name with --out.', 2);
            const keys = {};
            for (const d of rec.DOMAINS) { try { keys[d] = vault.keyFor(d).key; } catch (err) { fail('The ' + d + ' key cannot be read, so no recovery file can be made: ' + err.message); } }
            const made = rec.create(keys, { core: pkg.version });
            fs.writeFileSync(out, JSON.stringify(made.file, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
            auditOf(store).append('vault.recovery.create', 'cli', {});
            console.log('Recovery file written: ' + out);
            console.log('\nYOUR RECOVERY KEY (shown once, never stored by this program):\n\n    ' + made.recoveryKey + '\n');
            console.log('Write it on paper or put it in a password manager. Keep it APART from the file: the file alone opens nothing, the key alone opens nothing.');
            if (!(await confirm('Type yes when the recovery key is written down: '))) { fs.rmSync(out, { force: true }); fail('Cancelled; the recovery file was deleted.', 1); }
            rec.writeInfo(store.dir, made.file.keys ? { sessions: made.file.keys.sessions.kid, guard: made.file.keys.guard.kid } : {});
            console.log('Done. Move the file off this machine, then test it: vsa-idle vault recovery check FILE');
            return;
        }
        if (action === 'check' || action === 'restore') {
            const file = fileArg();
            const data = readRecoveryFile(file);
            const text = await promptHidden('Recovery key: ');
            let opened;
            try { opened = rec.open(data, text); } catch (err) { fail(err.message); }
            if (action === 'check') {
                const now = currentKids();
                const same = rec.DOMAINS.filter((d) => now[d] === opened.kids[d]);
                console.log('The recovery key opens the file (sessions ' + opened.kids.sessions + ', guard ' + opened.kids.guard + '). Nothing was written.');
                console.log(same.length === rec.DOMAINS.length ? 'It matches the keys in use on this machine.' : 'It does NOT match the keys in use for: ' + rec.DOMAINS.filter((d) => !same.includes(d)).join(', ') + ' (a key was replaced or this is another installation).');
                return;
            }
            let r;
            try { r = rec.restore(opened, { keyDir: vault.keyDir(), force: args.includes('--force') }); } catch (err) { fail(err.message); }
            auditOf(store).append('vault.recovery.restore', 'cli', { written: r.written.length, forced: args.includes('--force') });
            console.log('Key files restored in ' + vault.keyDir() + ': written ' + (r.written.join(', ') || 'none') + (r.same.length ? '; already identical: ' + r.same.join(', ') : '') + (r.replaced.length ? '; old ones kept as ' + r.replaced.join(', ') : '') + '.');
            console.log('Restore the data folder from your backup next (vsa-idle restore), then run: vsa-idle doctor');
            return;
        }
        fail('Usage: vsa-idle vault recovery status | create [--out FILE] | check FILE | restore FILE [--force]', 2);
    }
    if (sub === 'seal-config') {
        const dry = args.includes('--dry-run');
        let r;
        try { r = tools.sealConfig(path.join(store.dir, 'config.json'), { dryRun: dry }); } catch (err) { fail(err.message); }
        if (!dry) auditOf(store).append('vault.seal-config', 'cli', { sealed: r.sealed.length });
        if (dry) {
            console.log('Would seal in config.json: ' + (r.toSeal.join(', ') || 'nothing') + (r.alreadySealed.length ? ' (already sealed: ' + r.alreadySealed.join(', ') + ')' : '') + '. Nothing was changed.');
        } else if (!r.sealed.length) {
            console.log('Nothing to seal in config.json' + (r.alreadySealed.length ? ' (already sealed: ' + r.alreadySealed.join(', ') + ')' : ' (no secret is set)') + '.');
        } else {
            console.log('Sealed in config.json: ' + r.sealed.join(', ') + '.\nA copy of the old file, with the secrets in plain text, is ' + r.copy + '.\nCheck that everything starts (vsa-idle doctor), then delete that copy. Backups never include it.');
        }
        return;
    }
    if (sub === 'rotate') {
        const domain = args[1];
        const flags = new Set(args.slice(2));
        if (!['sessions', 'guard'].includes(domain) || [...flags].some((f) => !['--dry-run', '--resume', '--abandon', '--service-stopped'].includes(f))) {
            fail('Usage: vsa-idle vault rotate sessions|guard [--dry-run] [--service-stopped] [--resume] [--abandon]', 2);
        }
        if (!flags.has('--dry-run') && !flags.has('--abandon') && !flags.has('--service-stopped')) {
            fail('Stop the service first (it keeps the old key in memory and would write with it), then add --service-stopped. To see what would change: --dry-run.', 2);
        }
        const rot = require('../src/vault-rotate');
        let r;
        try { r = rot.rotate(dirs, domain, { dryRun: flags.has('--dry-run'), resume: flags.has('--resume'), abandon: flags.has('--abandon') }); } catch (err) { fail(err.message); }
        if (!r.dryRun) auditOf(store).append('vault.rotate', 'cli', { domain, abandoned: Boolean(r.abandoned) });
        if (r.abandoned) { console.log('The unfinished rotation was dropped.'); return; }
        if (r.note) { console.log(r.note); return; }
        console.log((r.dryRun ? 'Would re-seal ' : 'Re-sealed ') + r.values + ' value(s) in ' + r.files.length + ' file(s):');
        r.files.forEach((f) => console.log('  ' + f));
        if (r.dryRun) console.log('Nothing was changed.');
        else console.log('New ' + domain + ' key id: ' + r.newKid + '.' + (r.oldKeyKept ? '\nThe old key was kept as ' + r.oldKeyKept + ' (delete it once you are sure).' : '') + '\nCopy the key folder again to your safe place now.');
        if (domain === 'sessions') console.log('The Rep4Rep database (steamprofiles.db) keeps session columns sealed with the old key: the bot cannot open them and signs those accounts in again.');
        return;
    }
    if (sub === 'init') {
        const vault = getVault();
        for (const domain of ['sessions', 'guard']) {
            try { vault.keyFor(domain, { create: true }); } catch (err) { fail(err.message); }
        }
        console.log('Encryption keys are in place (' + vault.keyDir() + '). Copy that folder somewhere safe and apart from the data: without it sealed files cannot be opened.');
        return;
    }
    if (sub === 'seal') {
        let result;
        try {
            store.listAccounts(); // seals tokens.json
            store.getWebToken();  // seals web-token
            result = tools.sealAll(dirs, { removeLeftovers: args.includes('--delete-leftovers') });
        } catch (err) { fail(err.message); }
        console.log('Sealed now: ' + (result.sealed.join(', ') || 'nothing (all secret files that exist were already sealed)'));
        if (result.leftovers.length) {
            console.log((args.includes('--delete-leftovers') ? 'Deleted' : 'Old plain-text copies found (delete them with: vsa-idle vault seal --delete-leftovers)') + ':');
            result.leftovers.forEach((f) => console.log('  ' + f));
        }
        console.log('The Rep4Rep database seals its session columns when the bot opens it next.');
        return;
    }
    if (sub === 'unseal' && args.length === 2) {
        let file;
        try { file = tools.unseal(dirs, args[1]); } catch (err) { fail(err.message, 2); }
        console.log('Now plain text: ' + file + '\nEdit it, then run: vsa-idle vault seal');
        return;
    }
    fail('Usage: vsa-idle vault init | status | seal [--delete-leftovers] | unseal NAME | seal-config [--dry-run] | rotate sessions|guard [...]', 2);
}

function cmdPurge(args, store) {
    if (!args.includes('--yes')) fail('This deletes all saved logins and state. Run again with --yes to confirm.', 2);
    console.log('Removed ' + store.purge() + ' file(s) from ' + store.dir + '. config.json was left in place.');
}

// Short, grouped command names (spec 13.12): `vsa-idle accounts list`, `security audit`, `privacy report`, `backup verify FILE`, `modules list|permissions`,
// `status`, `doctor --deep`. Each one maps onto an existing command, so there is one implementation behind both names.
const ALIASES = Object.freeze({
    'accounts list': ['status'], 'security audit': ['audit', 'verify'], 'security monitor': ['account-security'], 'privacy report': ['data', 'check'],
    'backup verify': ['backup-verify'], 'modules list': ['module', 'list']
});
function resolveAlias(argv) {
    const [a, b, ...rest] = argv;
    const hit = ALIASES[a + ' ' + b];
    return hit ? [...hit, ...rest] : argv;
}

async function main() {
    const argv = resolveAlias(process.argv.slice(2));
    const [command, ...args] = argv;
    const store = createStore(dataDir());
    if (command === 'modules' && args[0] === 'permissions') {
        const bm = require('../src/bundled-modules');
        for (const name of bm.names()) { console.log('--- ' + name); cmdModuleSim([name], store); }
        return;
    }

    switch (command) {
        case 'login': return cmdLogin(args, store);
        case 'login-qr': return cmdLoginQr(args, store);
        case 'login-all': return cmdLoginAll(args, store);
        case 'run': return cmdRun(args, store);
        case 'farm-check': return cmdFarmCheck(args, store);
        case 'web-token': return cmdWebToken(args, store);
        case 'web-password': return cmdWebPassword(args, store);
        case 'web-user': return cmdWebUser(args, store);
        case 'status': return cmdStatus(store);
        case 'doctor': return cmdDoctor(args, store);
        case 'logout': return cmdLogout(args, store);
        case 'forget': return cmdForget(args, store);
        case 'data-flow': return cmdDataFlow();
        case 'lockdown': return cmdLockdown(args, store);
        case 'audit': return cmdAudit(args, store);
        case 'quarantine': return cmdQuarantine(args, store);
        case 'resources': return cmdResources(args, store);
        case 'db-check': return cmdDbCheck(args, store);
        case 'db-repair': return cmdDbRepair(args, store);
        case 'scope': return cmdScope(args, store);
        case 'exceptions': return cmdExceptions(args);
        case 'policy': return cmdPolicy(args, store);
        case 'evidence': return cmdEvidence(args, store);
        case 'data': return cmdData(args, store);
        case 'scan-secrets': return cmdScanSecrets(args, store);
        case 'support-bundle': return cmdSupportBundle(args, store);
        case 'uninstall': return cmdUninstall(args, store);
        case 'time': return cmdTime(args, store);
        case 'config': return cmdConfig(args, store);
        case 'shadow': return cmdShadow(args, store);
        case 'drill': return cmdDrill(args, store);
        case 'steam': return cmdSteam(args);
        case 'supply': return cmdSupply(args);
        case 'migrate-asf': return cmdMigrateAsf(args);
        case 'farm': return cmdFarm(args, store);
        case 'groups': return cmdGroups(args, store);
        case 'fuzz': return cmdFuzz(args);
        case 'inbox': return cmdInbox(args, store);
        case 'collections': return cmdCollections(args, store);
        case 'chaos': return cmdChaos(args);
        case 'capacity': return cmdCapacity(args, store);
        case 'module-sim': return cmdModuleSim(args, store);
        case 'module-matrix': return cmdModuleMatrix(args, store);
        case 'privacy-lab': return cmdPrivacyLab(args);
        case 'isolation': return cmdIsolation(args);
        case 'release-log': return cmdReleaseLog(args);
        case 'scorecard': return cmdScorecard(args, store);
        case 'profile': return cmdProfile(args, store);
        case 'incident': return cmdIncident(args);
        case 'module-kit': return cmdModuleKit(args);
        case 'conformance': return cmdConformance(args, store);
        case 'compat-report': return cmdCompatReport(args, store);
        case 'vuln': return cmdVuln(args, store);
        case 'module-conflicts': return cmdModuleConflicts(args, store);
        case 'replay': return cmdReplay(args, store);
        case 'trace': return cmdTrace(args, store);
        case 'risks': return cmdRisks(args);
        case 'account-keys': return cmdAccountKeys(args, store);
        case 'hardening': return cmdHardening(args, store);
        case 'control-api': return cmdControlApi(args);
        case 'recovery-plan': return cmdRecoveryPlan(args, store);
        case 'update-check': return cmdUpdateCheck(args, store);
        case 'migrate': return cmdMigrate(args, store);
        case 'clean-room': return cmdCleanRoom(args, store);
        case 'journal': return cmdJournal(args, store);
        case 'ops': return cmdOps(args, store);
        case 'decommission': return cmdDecommission(args, store);
        case 'integrity': return cmdIntegrity(args);
        case 'baseline': return cmdBaseline(args, store);
        case 'safe-mode': return cmdSafeMode(args, store);
        case 'module': return ['create', 'pack', 'verify-pack'].includes(args[0]) ? cmdModuleDev(args) : cmdModule(args, store);
        case 'file-root': return cmdFileRoot(args, store);
        case 'destination': return cmdDestination(args, store);
        case 'release-gate': return cmdReleaseGate(args);
        case 'account-security': return cmdAccountSecurity(args, store);
        case 'api': return cmdApi(args, store);
        case 'vault': return cmdVault(args, store);
        case 'acl': return cmdAcl(args, store);
        case 'sandbox': return cmdSandbox(args);
        case 'r4r': return cmdR4r(args, store);
        case 'group': return cmdGroup(args, store);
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
