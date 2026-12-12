/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Migration Center, ASF part (spec 13.11): reads the settings of ArchiSteamFarm bots (the Bot JSON files) and proposes VSA Core settings for them.
// It moves PREFERENCES only: which games an account idles and its online status. It never reads, copies or prints a password, a refresh token, a
// Steam Guard file, an API key or any other secret from ASF; those fields are skipped and counted, and the accounts are signed in again through
// the QR flow of this program (`vsa-idle login`, or the panel). It writes nothing by itself: the result is a proposal you copy into config.json.
//
// What it does not do: it does not read ASF's database, its farming priorities, trading or plugin settings, or Steam Guard (2FA) data.
// The meaning of the ASF fields below comes from ASF's published configuration documentation; this code was not run against a real ASF folder.

const fs = require('fs');
const path = require('path');

const SECRET_KEYS = /^(SteamPassword|SteamParentalCode|WebProxyPassword|IPCPassword|.*Password.*|.*Token.*|.*Secret.*|.*ApiKey.*)$/i;
const ASF_STATE = { 0: 'offline', 1: 'online', 2: 'online', 3: 'away', 4: 'away', 5: 'online', 6: 'online', 7: 'invisible' };
const MAX_FILES = 200;
const MAX_BYTES = 256 * 1024;
const MAX_GAMES = 200;
const LOGIN_RE = /^[A-Za-z0-9_.-]{2,64}$/;

// obj: parsed JSON of one bot. -> { login, enabled, selectedApps, onlineStatus, skippedSecrets, notes }
function readBot(obj, fileName) {
    const notes = [];
    if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) return { error: 'not a bot file' };
    const login = typeof obj.SteamLogin === 'string' ? obj.SteamLogin.trim() : path.basename(fileName, '.json');
    if (!LOGIN_RE.test(login)) return { error: 'no usable login name' };
    let skipped = 0; for (const k of Object.keys(obj)) if (SECRET_KEYS.test(k) && obj[k] !== null && obj[k] !== '' && obj[k] !== undefined) skipped++;
    const enabled = obj.Enabled === true;
    let selected = [];
    if (Array.isArray(obj.GamesPlayedWhileIdle)) {
        selected = [...new Set(obj.GamesPlayedWhileIdle.filter((n) => Number.isInteger(n) && n > 0))];
        if (selected.length > MAX_GAMES) { notes.push('only the first ' + MAX_GAMES + ' games were taken'); selected = selected.slice(0, MAX_GAMES); }
    }
    let status = null;
    if (obj.OnlineStatus !== undefined) { if (Number.isInteger(obj.OnlineStatus) && ASF_STATE[obj.OnlineStatus]) status = ASF_STATE[obj.OnlineStatus]; else notes.push('OnlineStatus was not understood and was left out'); }
    if (obj.Paused === true) notes.push('the bot starts paused in ASF; VSA has no "start paused" setting');
    return { login, enabled, selectedApps: selected, onlineStatus: status, skippedSecrets: skipped, notes };
}

// folder: a folder with *.json bot files (ASF's "config" folder). ASF.json, *.example.json and *.bak files are skipped.
function scanFolder(folder) {
    let names; try { names = fs.readdirSync(folder); } catch (err) { return { error: 'cannot read the folder' }; }
    const bots = []; const skipped = [];
    for (const n of names.sort().slice(0, MAX_FILES)) {
        if (!/\.json$/i.test(n) || /^ASF\.json$/i.test(n) || /\.example\.json$/i.test(n) || /^_/.test(n)) { if (/\.json$/i.test(n)) skipped.push(n + ' (not a bot file)'); continue; }
        const full = path.join(folder, n);
        let st; try { st = fs.lstatSync(full); } catch (err) { continue; }
        if (!st.isFile() || st.size > MAX_BYTES) { skipped.push(n + ' (not a regular file or too large)'); continue; }
        let json; try { json = JSON.parse(fs.readFileSync(full, 'utf8')); } catch (err) { skipped.push(n + ' (not valid JSON)'); continue; }
        const b = readBot(json, n);
        if (b.error) skipped.push(n + ' (' + b.error + ')'); else bots.push(b);
    }
    return { bots, skipped };
}

// -> { config: { idle?, accountSettings }, accounts: [...], needLogin: [logins], notes }
function propose(bots) {
    const accountSettings = {}; const notes = [];
    const needLogin = [];
    for (const b of bots) {
        if (!b.enabled) { notes.push(b.login + ': disabled in ASF; not migrated (add it later if you want it)'); continue; }
        needLogin.push(b.login);
        const own = {};
        if (b.selectedApps.length) { own.mode = 'selected'; own.selectedApps = b.selectedApps; }
        if (Object.keys(own).length) accountSettings[b.login] = own;
        for (const n of b.notes) notes.push(b.login + ': ' + n);
    }
    const statuses = [...new Set(bots.filter((b) => b.enabled && b.onlineStatus).map((b) => b.onlineStatus))];
    const config = { accountSettings };
    if (statuses.length === 1) config.persona = statuses[0]; else if (statuses.length > 1) notes.push('your ASF bots use different online statuses (' + statuses.join(', ') + '); VSA has one status for all accounts, so it was not set');
    return { config, needLogin, notes, skippedSecretFields: bots.reduce((s, b) => s + b.skippedSecrets, 0) };
}

module.exports = { readBot, scanFolder, propose };
