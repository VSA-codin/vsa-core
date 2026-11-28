/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// What the web panel (vsa-idle "VSA Core") may tell the bot, as two small files in a private folder:
//
//   paused                  an empty file: while it exists, every run does nothing
//   disabled-accounts.json  { "disabled": ["<SteamID64>", ...] }: these accounts are skipped
//
// The panel writes them, the bot only reads them. No login, password, cookie or token is ever stored here.
// Folder: R4R_CONTROL_DIR, default ~/.config/r4r/panel.

const fs = require('fs');
const os = require('os');
const path = require('path');

const STEAMID_RE = /^\d{5,20}$/;
const PAUSED_FILE = 'paused';
const DISABLED_FILE = 'disabled-accounts.json';

function controlDir(env = process.env, home = os.homedir()) {
    return env.R4R_CONTROL_DIR ? path.resolve(env.R4R_CONTROL_DIR) : path.join(home, '.config', 'r4r', 'panel');
}

function validSteamId(value) {
    return typeof value === 'string' && STEAMID_RE.test(value);
}

// Never throws for a missing folder or file (nothing is paused or disabled).
// Throws for a damaged accounts file: guessing could comment on an account the owner switched off.
function readControl(dir) {
    const paused = fs.existsSync(path.join(dir, PAUSED_FILE));
    const disabled = new Set();

    let text = null;
    try {
        text = fs.readFileSync(path.join(dir, DISABLED_FILE), 'utf8');
    } catch (err) {
        if (err.code !== 'ENOENT') throw new Error('The panel control file ' + DISABLED_FILE + ' cannot be read (' + err.code + ').');
    }

    if (text !== null && text.trim()) {
        let data;
        try { data = JSON.parse(text); } catch (err) { data = null; }
        if (!data || typeof data !== 'object' || !Array.isArray(data.disabled) || !data.disabled.every(validSteamId)) {
            throw new Error('The panel control file ' + path.join(dir, DISABLED_FILE) + ' is damaged. Fix or delete it; until then nothing is commented.');
        }
        data.disabled.forEach((id) => disabled.add(id));
    }

    return { paused, disabled };
}

function ensureDir(dir) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    try { fs.chmodSync(dir, 0o700); } catch (err) { /* best effort */ }
}

function writeAtomic(dir, name, text) {
    ensureDir(dir);
    const file = path.join(dir, name);
    const tmp = file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, text, { encoding: 'utf8', mode: 0o600 });
    try { fs.chmodSync(tmp, 0o600); } catch (err) { /* best effort */ }
    fs.renameSync(tmp, file);
}

function setPaused(dir, paused) {
    if (paused) {
        writeAtomic(dir, PAUSED_FILE, '');
    } else {
        try { fs.unlinkSync(path.join(dir, PAUSED_FILE)); } catch (err) { if (err.code !== 'ENOENT') throw err; }
    }
}

function setAccountEnabled(dir, steamId, enabled) {
    if (!validSteamId(steamId)) throw new Error('Invalid SteamID.');
    const { disabled } = readControl(dir);
    if (enabled) disabled.delete(steamId); else disabled.add(steamId);
    writeAtomic(dir, DISABLED_FILE, JSON.stringify({ disabled: [...disabled].sort() }, null, 2) + '\n');
}

module.exports = { controlDir, readControl, setPaused, setAccountEnabled, validSteamId, PAUSED_FILE, DISABLED_FILE };
