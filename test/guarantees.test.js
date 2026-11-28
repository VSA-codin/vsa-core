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

// The only things the program asks of Steam. Nothing here joins groups, adds
// friends, sends messages, trades, redeems keys, or changes the profile.
const ALLOWED_CLIENT_CALLS = new Set([
    'on', 'once', 'logOn', 'logOff', 'gamesPlayed', 'setPersona', 'getOwnedApps', 'webLogOn',
    // reads the public profile (name, picture hash) of the account itself, nobody else's
    'getPersonas'
]);

test('the Steam client is only asked to log on/off, play games, set the online state and read the library', () => {
    const used = new Set();
    for (const file of FILES) {
        const text = fs.readFileSync(file, 'utf8');
        for (const m of text.matchAll(/\b(?:this\.client|client|c)\.([A-Za-z_]+)\(/g)) used.add(m[1]);
    }
    const extra = [...used].filter((name) => !ALLOWED_CLIENT_CALLS.has(name));
    assert.deepStrictEqual(extra, [], 'new Steam capability used: ' + extra.join(', '));
});

test('no group, friend, chat, trade, key or profile calls appear anywhere in the code', () => {
    const forbidden = /(joinGroup|respondToGroupInvite|inviteToGroup|leaveGroup|addFriend|removeFriend|ignoreUser|sendFriendMessage|chat\.|sendToGC|redeemKey|requestFreeLicense|trade|setPersonaName|uploadRichPresence|createQuickInvite|setNickname|deleteProfile|profile\/edit|\/groups\/|\/friends\/add)/i;
    for (const file of FILES) {
        const text = fs.readFileSync(file, 'utf8');
        const hit = forbidden.exec(text);
        assert.ok(!hit, path.relative(ROOT, file) + ' mentions "' + (hit && hit[0]) + '"');
    }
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
            const ok = allowed.has(name) || qrVendor || (name === 'zlib' && (rel === path.join('src', 'web', 'server.js') || rel === path.join('src', 'backup.js')));
            assert.ok(ok, path.relative(ROOT, file) + ' requires "' + name + '"');
        }
    }
});

test('the only code that loads other code is the module loader, which only loads folders the owner listed', () => {
    for (const file of FILES) {
        const text = fs.readFileSync(file, 'utf8');
        const dynamic = [...text.matchAll(/\brequire\((?!['"])/g)].length;
        const isLoader = path.relative(ROOT, file) === path.join('src', 'web', 'modules.js');
        assert.ok(dynamic === 0 || isLoader, path.relative(ROOT, file) + ' loads code by a computed path');
        assert.ok(!/\beval\(|new Function\(|child_process/.test(text), path.relative(ROOT, file) + ' evaluates strings or starts processes');
    }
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
            // www.w3.org is the name of the SVG format that the page draws the QR code in; it is an identifier, never fetched
            const svgNamespace = m[1] === 'www.w3.org' && path.relative(ROOT, file) === path.join('src', 'web', 'public', 'app.js') && /const NS = 'http:\/\/www\.w3\.org\/2000\/svg';/.test(text);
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
        // the panel's own scripts may say "Telegram" in a button or a status text (the browser never talks to it, see below)
        assert.ok(!/telegram/i.test(text) || ['notify.js', 'config.js', 'vsa-idle.js', 'app.js', 'i18n.js'].includes(path.basename(file)), rel + ' mentions Telegram');
        if (path.basename(file) !== 'notify.js') assert.ok(!/api\.telegram\.org/i.test(text), rel + ' contains the Telegram address');
    }
});

test('the Telegram code never puts a token, login name or Steam ID into a message', () => {
    const text = fs.readFileSync(path.join(ROOT, 'src', 'notify.js'), 'utf8').replace(/\/\/.*$/gm, '');
    assert.ok(!/refreshToken|getToken|steamID|steamId|tokens\.json|password/i.test(text));
});
