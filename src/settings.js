/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { validate, ACCOUNT_KEYS } = require('./config');

// The only settings the web panel may change. Everything else (accounts, the
// web panel's own address) stays a deliberate edit of config.json.
const EDITABLE_IDLE_KEYS = ['mode', 'selectedApps', 'batchSize', 'rotateHours', 'excludeApps', 'activeHours'];

const EDITABLE_FARM_KEYS = ['enabled', 'simultaneous', 'recheckMinutes', 'mode', 'priority'];

const EDITABLE_UI_KEYS = ['language', 'timeZone'];

function readRaw(file) {
    try {
        const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
            throw new Error('Invalid config: the file must contain a JSON object.');
        }
        return raw;
    } catch (err) {
        if (err.code === 'ENOENT') return {};
        if (err instanceof SyntaxError) throw new Error('Invalid config: the existing config.json is not valid JSON, fix it by hand first.');
        throw err;
    }
}

// Merges a change of the idle settings into config.json and returns the
// validated idle settings. Nothing is written when validation fails. Other keys
// in the file are kept. The file is replaced atomically with mode 600 (it holds
// no secrets, but there is no reason for it to be readable by others).
function updateIdleSettings(file, patch) {
    if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
        throw new Error('Invalid config: the settings must be an object.');
    }

    const unknown = Object.keys(patch).filter((k) => !EDITABLE_IDLE_KEYS.includes(k));
    if (unknown.length) throw new Error('Invalid config: these settings cannot be changed here: ' + unknown.join(', ') + '.');

    const raw = readRaw(file);
    const idleRaw = raw.idle !== null && typeof raw.idle === 'object' && !Array.isArray(raw.idle) ? raw.idle : {};
    raw.idle = Object.assign({}, idleRaw, patch);

    const validated = validate(raw); // throws "Invalid config: ..." without touching the file
    writeConfig(file, raw);
    return validated.idle;
}

// Same for card farming: on/off, how many games at once, how often drops are re-read.
function updateFarmSettings(file, patch) {
    if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
        throw new Error('Invalid config: the settings must be an object.');
    }

    const unknown = Object.keys(patch).filter((k) => !EDITABLE_FARM_KEYS.includes(k));
    if (unknown.length) throw new Error('Invalid config: these settings cannot be changed here: ' + unknown.join(', ') + '.');

    const raw = readRaw(file);
    const farmRaw = raw.farm !== null && typeof raw.farm === 'object' && !Array.isArray(raw.farm) ? raw.farm : {};
    raw.farm = Object.assign({}, farmRaw, patch);

    const validated = validate(raw);
    writeConfig(file, raw);
    return validated.farm;
}

// Sets how you appear on Steam (online, away, invisible, offline) in config.json.
function updatePersona(file, persona) {
    const raw = readRaw(file);
    raw.persona = persona === undefined ? null : persona; // undefined would silently mean "default"
    const validated = validate(raw);
    writeConfig(file, raw);
    return validated.persona;
}

// Panel language and time zone ({ language, timeZone }), saved in config.json.
function updateUi(file, patch) {
    if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
        throw new Error('Invalid config: the settings must be an object.');
    }
    const unknown = Object.keys(patch).filter((k) => !EDITABLE_UI_KEYS.includes(k));
    if (unknown.length) throw new Error('Invalid config: these settings cannot be changed here: ' + unknown.join(', ') + '.');

    const raw = readRaw(file);
    const uiRaw = raw.ui !== null && typeof raw.ui === 'object' && !Array.isArray(raw.ui) ? raw.ui : {};
    raw.ui = Object.assign({}, uiRaw, patch);

    const validated = validate(raw);
    writeConfig(file, raw);
    return validated.ui;
}

// Overrides for one login. A key set to null is removed (the global value applies again).
function updateAccountSettings(file, login, patch) {
    if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
        throw new Error('Invalid config: the settings must be an object.');
    }
    const unknown = Object.keys(patch).filter((k) => !ACCOUNT_KEYS.includes(k));
    if (unknown.length) throw new Error('Invalid config: these settings cannot be changed here: ' + unknown.join(', ') + '.');

    const raw = readRaw(file);
    const all = raw.accountSettings !== null && typeof raw.accountSettings === 'object' && !Array.isArray(raw.accountSettings) ? raw.accountSettings : {};
    const merged = Object.assign({}, all[login] || {});
    for (const key of Object.keys(patch)) {
        if (patch[key] === null) delete merged[key];
        else merged[key] = patch[key];
    }
    if (Object.keys(merged).length) all[login] = merged; else delete all[login];
    raw.accountSettings = all;

    const validated = validate(raw);
    writeConfig(file, raw);
    return validated.accountSettings[login] || {};
}

// Account groups (spec 13.8): replaces the "groups" object after the whole file passes validation. The file as it was is kept next to it as
// config.json.before-groups (mode 600) so a wrong import can be undone by copying it back.
function updateGroups(file, groups) {
    if (groups === null || typeof groups !== 'object' || Array.isArray(groups)) throw new Error('Invalid config: "groups" must be an object.');
    const raw = readRaw(file);
    raw.groups = groups;
    const validated = validate(raw);
    try { fs.copyFileSync(file, file + '.before-groups'); fs.chmodSync(file + '.before-groups', 0o600); } catch (err) { /* no earlier file */ }
    writeConfig(file, raw);
    return validated.groups;
}

function writeConfig(file, raw) {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const tmp = file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(raw, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
    try { fs.chmodSync(tmp, 0o600); } catch (err) { /* best effort */ }
    fs.renameSync(tmp, file);
}

module.exports = { updateGroups, updateIdleSettings, updateFarmSettings, updatePersona, updateUi, updateAccountSettings, EDITABLE_UI_KEYS, EDITABLE_IDLE_KEYS, EDITABLE_FARM_KEYS };
