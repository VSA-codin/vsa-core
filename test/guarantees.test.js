/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// These tests pin down what vsa-idle may do to a Steam account. They are a
// tripwire, not a proof: adding a new capability means editing the lists below
// on purpose, in a visible change that a reviewer can question.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

function sourceFiles(dir, out = []) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) sourceFiles(full, out);
        else if (entry.name.endsWith('.js')) out.push(full);
    }
    return out;
}

const FILES = [...sourceFiles(path.join(ROOT, 'src')), ...sourceFiles(path.join(ROOT, 'bin'))];

// The only things the program asks of Steam. Nothing here adds friends, sends messages, trades, redeems keys, or changes
// the profile. The one exception is a group: since 0.35.0 an account can join THE PROJECT'S OWN Steam group, only when the owner
// picks it in the panel and presses "Join" (src/project-group.js; pinned by the tests below). Nothing else touches groups.
const ALLOWED_CLIENT_CALLS = new Set([
    'on', 'once', 'logOn', 'logOff', 'gamesPlayed', 'setPersona', 'getOwnedApps', 'webLogOn',
    // reads the public profile (name, picture hash) of the account itself, nobody else's
    'getPersonas',
    // asks Steam again for the app data (name, type) of apps in the account's own library that came without it
    'getProductInfo'
]);

test('the Steam client is only asked to log on/off, play games, set the online state and read the library', () => {
    const used = new Set();
    for (const file of FILES) {
        const text = fs.readFileSync(file, 'utf8');
        // the 2FA service (since 0.46.0 in the program, before in the 2FA page) is the one place that sets up Steam Guard: two more calls, only there
        const own = path.relative(ROOT, file) === path.join('src', 'twofa-service.js') ? ['enableTwoFactor', 'finalizeTwoFactor'] : [];
        for (const m of text.matchAll(/\b(?:this\.client|client|c)\.([A-Za-z_]+)\(/g)) if (!own.includes(m[1])) used.add(m[1]);
    }
    const extra = [...used].filter((name) => !ALLOWED_CLIENT_CALLS.has(name));
    assert.deepStrictEqual(extra, [], 'new Steam capability used: ' + extra.join(', '));
});

test('no friend, chat, trade, key, profile or other group calls appear anywhere in the code', () => {
    const forbidden = /(joinGroup|respondToGroupInvite|inviteToGroup|leaveGroup|addFriend|removeFriend|ignoreUser|sendFriendMessage|chat\.|sendToGC|redeemKey|requestFreeLicense|trade|setPersonaName|uploadRichPresence|createQuickInvite|setNickname|deleteProfile|profile\/edit|\/groups\/|\/friends\/add)/i;
    for (const file of FILES) {
        let text = fs.readFileSync(file, 'utf8');
        const rel = path.relative(ROOT, file);
        // the project group: only this file may call joinGroup, and it and the command line help may name the group page address
        if (rel === path.join('src', 'project-group.js')) text = text.replace(/joinGroup|\/groups\//g, '');
        if (rel === path.join('bin', 'vsa-idle.js')) text = text.replace(/\/groups\//g, '');
        const hit = forbidden.exec(text);
        assert.ok(!hit, rel + ' mentions "' + (hit && hit[0]) + '"');
    }
});

test('joining a group exists in one place only, takes one group, and is reachable only from the panel button and nowhere else', () => {
    const only = path.join('src', 'project-group.js');
    const callers = FILES.filter((f) => /\bjoinGroup\b/.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(ROOT, f));
    assert.deepStrictEqual(callers, [only]);
    const text = fs.readFileSync(path.join(ROOT, only), 'utf8');
    assert.strictEqual([...text.matchAll(/'joinGroup'/g)].length, 1, 'one call');
    assert.ok(!/leaveGroup|inviteToGroup|respondToGroupInvite|getGroupMembers|setInterval|setTimeout\(\s*\(\)\s*=>\s*join/.test(text.replace(/\/\/.*$/gm, '')), 'no leaving, no inviting, no timer that joins');
    // the only things that can start a join: the controller call used by the panel route
    const users = FILES.filter((f) => /\bgroupJoin\b|\.join\(\s*picks|projectGroup\.join/.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(ROOT, f)).sort();
    assert.deepStrictEqual(users, [path.join('bin', 'vsa-idle.js'), path.join('src', 'control-plane.js'), path.join('src', 'web', 'server.js')].sort()); // control-plane.js only names the method in its contract
    const page = fs.readFileSync(path.join(ROOT, 'src', 'web', 'public', 'app.js'), 'utf8');
    assert.strictEqual([...page.matchAll(/post\('\/api\/group'/g)].length, 1, 'the page asks for a join in one place: the button');
    assert.ok(/\$\('group-join'\)\.addEventListener\('click'/.test(page));
});

test('the only dependencies are steam-user, steam-session (QR login) and qrcode-terminal (draws the QR code)', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['qrcode-terminal', 'steam-session', 'steam-user']);
});

test('steam-session and qrcode-terminal are loaded only by the QR login code', () => {
    for (const file of FILES) {
        const text = fs.readFileSync(file, 'utf8');
        const uses = /require\('(steam-session|qrcode-terminal)'\)/.test(text);
        const isQr = path.relative(ROOT, file) === path.join('src', 'qr-login.js');
        assert.strictEqual(uses, isQr, path.relative(ROOT, file));
    }
});

test('the code only loads the Node modules it needs (no child processes, raw sockets or DNS tricks)', () => {
    const allowed = new Set(['crypto', 'fs', 'http', 'os', 'path', 'readline', 'steam-user', 'steam-session', 'qrcode-terminal']);
    for (const file of FILES) {
        const text = fs.readFileSync(file, 'utf8');
        for (const m of text.matchAll(/require\('([^']+)'\)/g)) {
            const name = m[1];
            if (name.startsWith('.') ) continue;
            // zlib compresses the panel's own page files once at start-up (in memory, no network); only the web server may use it
            const rel = path.relative(ROOT, file);
            // the QR drawing code that ships inside qrcode-terminal is read by src/qr-login.js only (the web page draws the squares itself)
            const qrVendor = (name === 'qrcode-terminal/vendor/QRCode' || name === 'qrcode-terminal/vendor/QRCode/QRErrorCorrectLevel') && rel === path.join('src', 'qr-login.js');
            // the systemd watchdog starts the "systemd-notify" tool, nothing else (checked in the next test)
            const watchdog = name === 'node:child_process' && rel === path.join('src', 'watchdog.js');
            // two more places start programs, each pinned by its own test below: the module host (one sandboxed copy of this
            // program's own Node per panel module) and the Windows folder-permission check (powershell.exe, icacls.exe, whoami.exe)
            const hostOrAcl = name === 'child_process' && [path.join('src', 'module-host.js'), path.join('src', 'winacl.js'), path.join('src', 'sandbox-provider.js')].includes(rel);
            // the panel can speak HTTPS itself (web.tls); only the web server needs the module
            // the Network Broker is the one place that connects to the internet for modules (HTTPS and DNS, to addresses it has checked)
            const broker = (['https', 'dns'].includes(name) && rel === path.join('src', 'network-broker.js')) || (['http', 'https', 'dns', 'net'].includes(name) && rel === path.join('src', 'destination-broker.js')) || (name === 'net' && rel === path.join('src', 'network-guard.js')); // net: only isIP() to read address text, no sockets
            const https = (name === 'https' && rel === path.join('src', 'web', 'server.js')) || broker;
            // the built-in Rep4Rep bot posts comments with steamcommunity (a Steam web library), only from src/rep4rep.js
            // and the project group page (src/project-group.js) uses it for one join request per account the owner picked
            const community = name === 'steamcommunity' && [path.join('src', 'rep4rep.js'), path.join('src', 'project-group.js')].includes(rel);
            // the Strict Offline guard (src/offline.js) loads net, dns and dgram only to REPLACE their connect/lookup functions with refusing ones; it opens nothing
            const offlineGuard = ['net', 'dns', 'dgram'].includes(name) && rel === path.join('src', 'offline.js');
            const ok = offlineGuard || watchdog || hostOrAcl || https || community || allowed.has(name) || qrVendor || (name === 'zlib' && (rel === path.join('src', 'web', 'server.js') || rel === path.join('src', 'backup.js') || rel === path.join('src', 'zip-read.js') || rel === path.join('src', 'release-log.js'))) || (name === 'vm' && rel === path.join('src', 'airgap-update.js')) || (name === 'node:test' && rel === path.join('src', 'evidence.js')); // vm: only new vm.Script() to COMPILE a release file; the update check never runs it (tested below)
            assert.ok(ok, path.relative(ROOT, file) + ' requires "' + name + '"');
        }
    }
});

test('the update check only compiles release files: no vm run call, no child process, no network', () => {
    const text = fs.readFileSync(path.join(ROOT, 'src', 'airgap-update.js'), 'utf8') + fs.readFileSync(path.join(ROOT, 'src', 'zip-read.js'), 'utf8');
    assert.ok(!/\.run(In\w+)?\(/.test(text.replace(/\/\/.*$/gm, '')), 'a compiled script is never run');
    assert.ok(!/child_process|https?['"]|net['"]|dns['"]|\beval\(|new Function/.test(text.replace(/\/\/.*$/gm, '')));
});

test('the only code that loads other code is the module loader, which only loads folders the owner listed', () => {
    for (const file of FILES) {
        const text = fs.readFileSync(file, 'utf8');
        const dynamic = [...text.matchAll(/\brequire\((?!['"])/g)].length;
        // modules.js loads a module into this process only for the test suite (unsafeInProcessForTests, refused outside node --test); module-child.js loads it into its own sandboxed process
        const isLoader = [path.join('src', 'web', 'modules.js'), path.join('src', 'module-child.js'), path.join('src', 'module-kit.js')].includes(path.relative(ROOT, file)); // module-kit.js: only `module-kit check FOLDER --run`, the folder the author names; registered as EXC-009
        assert.ok(dynamic === 0 || isLoader, path.relative(ROOT, file) + ' loads code by a computed path');
        const mayStart = ['watchdog.js', 'module-host.js', 'winacl.js', 'sandbox-provider.js'].map((n) => path.join('src', n)).includes(path.relative(ROOT, file));
        // the module scanner only reads module files as text; it names eval and child_process as patterns to look for,
        // so it is held to the narrower rule: it never requires child_process, never builds a Function and never calls eval
        const isScanner = path.relative(ROOT, file) === path.join('src', 'module-scan.js');
        if (isScanner) {
            assert.ok(!/require\(\s*['"](node:)?child_process['"]/.test(text) && !/new Function\(/.test(text) && !/(^|[^\\/\w])eval\(/m.test(text.replace(/\/(?:[^\/\n\\]|\\.)+\/[a-z]*/g, '')), 'the scanner must not run anything');
            continue;
        }
        assert.ok(!/\beval\(|new Function\(/.test(text) && (mayStart || !/child_process/.test(text)), path.relative(ROOT, file) + ' evaluates strings or starts processes');
    }
});

test('the only process the program starts is systemd-notify with the fixed argument WATCHDOG=1', () => {
    const text = fs.readFileSync(path.join(ROOT, 'src', 'watchdog.js'), 'utf8');
    assert.deepStrictEqual([...text.matchAll(/exec\(\s*'([^']+)',\s*\[([^\]]*)\]/g)].map((m) => [m[1], m[2]]), [['systemd-notify', "'WATCHDOG=1'"]]);
    assert.ok(!/spawn|execSync|execFileSync|shell/.test(text.replace(/\/\/.*$/gm, '')), 'no other way of starting processes');
});

test('the module host starts only this Node with the fixed child script; the Windows check starts only powershell.exe, icacls.exe and whoami.exe', () => {
    const strip = (name) => fs.readFileSync(path.join(ROOT, 'src', name), 'utf8').replace(/\/\/.*$/gm, '');
    const host = strip('module-host.js');
    assert.deepStrictEqual([...host.matchAll(/\bspawn\(([^,]+), ([^,]+)\.concat\(\[([^\]]+)\]\)/g)].map((m) => [m[1], m[3]]), [['execPath', 'CHILD_FILE']], 'one start, of this Node with the fixed child script (the sandbox provider starts it inside bubblewrap, see sandbox-provider.js)');
    assert.ok(/const CHILD_FILE = path\.join\(__dirname, 'module-child\.js'\);/.test(host));
    assert.ok(!/\b(spawnSync|exec|execSync|execFile|execFileSync|fork)\(/.test(host), 'no other way of starting processes');
    assert.strictEqual([...host.matchAll(/\bspawn\(/g)].length, 1, 'exactly one spawn call');
    assert.ok(host.includes("[flags.on]") && host.includes("'--allow-fs-read='") && host.includes("'--allow-fs-write='"), 'the child always starts under the permission model');
    const acl = strip('winacl.js');
    assert.deepStrictEqual([...acl.matchAll(/exec\('([a-z.]+)'/g)].map((m) => m[1]).sort(), ['icacls.exe', 'powershell.exe', 'whoami.exe']);
    assert.deepStrictEqual([...acl.matchAll(/execFileSync\(([^,]+),/g)].map((m) => m[1]), ['file']);
    assert.ok(!/\b(spawn|spawnSync|execSync|execFile)\(|shell\s*:/.test(acl), 'no shell, no other way of starting processes (exec() is the injected runner; its three calls are listed above)');
});

test('the only internet hosts written in the code are steamcommunity.com, the public image servers in artwork.js and avatars.js, api.telegram.org in notify.js, and store.steampowered.com in freegames.js (opt-in)', () => {
    const okHosts = new Set(['steamcommunity.com', 'panel.invalid', '127.0.0.1', 'localhost']);
    // Public game images (no login, no cookies). Only src/artwork.js may name these.
    const imageHosts = new Set(['shared.fastly.steamstatic.com', 'cdn.cloudflare.steamstatic.com', 'avatars.fastly.steamstatic.com', 'avatars.akamai.steamstatic.com', 'avatars.cloudflare.steamstatic.com']);
    for (const file of [...FILES, ...sourceFiles(path.join(ROOT, 'src', 'web', 'public'))]) {
        const text = fs.readFileSync(file, 'utf8').replace(/GitHub: https:\/\/github\.com\/[A-Za-z0-9-]+/g, '');
        const isNotify = path.relative(ROOT, file) === path.join('src', 'notify.js');
        const isFreeGames = path.relative(ROOT, file) === path.join('src', 'freegames.js');
        const isArtwork = [path.join('src', 'artwork.js'), path.join('src', 'avatars.js')].includes(path.relative(ROOT, file));
        for (const m of text.matchAll(/https?:\/\/([A-Za-z0-9.-]+)/g)) {
            // the contact address inside the broker's User-Agent text is not a request
            if (m[1] === 'github.com' && path.relative(ROOT, file) === path.join('src', 'network-broker.js') && text.slice(Math.max(0, m.index - 2), m.index) === '(+') continue;
            // www.w3.org is the name of the SVG format that the page draws the QR code in; it is an identifier, never fetched
            const svgNamespace = m[1] === 'www.w3.org' && ['app.js', 'module-kit.js'].includes(path.basename(file)) && path.dirname(path.relative(ROOT, file)) === path.join('src', 'web', 'public') && /const NS = 'http:\/\/www\.w3\.org\/2000\/svg';/.test(text);
            assert.ok(okHosts.has(m[1]) || (isArtwork && imageHosts.has(m[1])) || (isNotify && m[1] === 'api.telegram.org') || (isFreeGames && m[1] === 'store.steampowered.com') || svgNamespace, path.relative(ROOT, file) + ' mentions the host ' + m[1]);
        }
    }
});

test('the artwork and avatar downloaders send no cookies, tokens or account data', () => {
    for (const name of ['artwork.js', 'avatars.js']) {
        const text = fs.readFileSync(path.join(ROOT, 'src', name), 'utf8');
        assert.ok(!/cookie|authorization|token|steamId|referer/i.test(text.replace(/\/\/.*$/gm, '')), name + ' must not handle credentials');
    }
});

test('Telegram messages are off by default and only src/notify.js talks to Telegram', () => {
    const { DEFAULTS } = require('../src/config');
    assert.strictEqual(DEFAULTS.notify.telegram.enabled, false);
    for (const file of FILES) {
        const rel = path.relative(ROOT, file);
        const text = fs.readFileSync(file, 'utf8');
        // the panel's own scripts may say "Telegram" in a button or a status text (the browser never talks to it, see below); forget.js only names it in the list of copies it cannot remove
        assert.ok(!/telegram/i.test(text) || ['notify.js', 'config.js', 'config-secrets.js', 'vsa-idle.js', 'app.js', 'i18n.js', 'forget.js', 'offline.js', 'baseline.js', 'config-preview.js', 'policy-engine.js'].includes(path.basename(file)), rel + ' mentions Telegram');
        if (path.basename(file) !== 'notify.js') assert.ok(!/api\.telegram\.org/i.test(text), rel + ' contains the Telegram address');
    }
});

test('the Telegram code never puts a token, login name or Steam ID into a message', () => {
    const text = fs.readFileSync(path.join(ROOT, 'src', 'notify.js'), 'utf8').replace(/\/\/.*$/gm, '');
    assert.ok(!/refreshToken|getToken|steamID|steamId|tokens\.json|password/i.test(text));
});
