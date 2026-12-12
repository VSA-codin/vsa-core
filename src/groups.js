/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Account groups and rotation presets (spec 13.8). Pure functions; the file is written only through src/settings.js after validation.
//
// A group is { kind, settings }, kind one of main/farming/test/secondary/custom, settings a subset of what one account may override
// (persona, farmEnabled, rotateHours, batchSize, mode, selectedApps, activeHours). Order of precedence, weakest first:
//   global settings  <  the account's group  <  the account's own settings.
// An account that names a group which is not defined simply has no group settings (nothing is invented).
//
// Presets are named starting points for a group's settings. The values are plain choices (not measurements) and are not tuned for any
// machine: "Low RAM" only means fewer games played at once. "Manual Selection" needs the games from the owner (selectedApps).
// Export holds only the group kinds and those settings (no logins, tokens, paths, notification settings, 2FA data); import is validated by
// src/config.js exactly like the same text typed into config.json, and nothing is written until the owner confirms (see the CLI).

const configLib = require('./config');
const { maskLogin } = require('./privacy');

const FORMAT = 'vsa-core-groups';
const FORMAT_VERSION = 1;
const MAX_IMPORT_BYTES = 256 * 1024;

const PRESETS = Object.freeze({
    'low-ram': { title: 'Low RAM', kind: 'secondary', settings: { batchSize: 4, rotateHours: 6 }, note: 'plays at most 4 games at once; not measured on any machine' },
    'normal-rotation': { title: 'Normal Rotation', kind: 'main', settings: { mode: 'all', batchSize: 32, rotateHours: 6 }, note: 'the program defaults written out' },
    'card-farming': { title: 'Card Farming', kind: 'farming', settings: { farmEnabled: true }, note: 'turns card farming on for the group; farming still needs a working web session' },
    'manual-selection': { title: 'Manual Selection', kind: 'custom', settings: { mode: 'selected' }, needs: ['selectedApps'], note: 'plays only the games you list; the list is required' }
});

// weakest first; keys of `own` that are not group keys (goals, note, ...) are kept as they are
function overrideFor(groups, own) {
    const o = own || {};
    const g = o.group && groups && Object.prototype.hasOwnProperty.call(groups, o.group) ? groups[o.group].settings : null;
    if (!g) return own;
    const merged = Object.assign({}, g, o);
    return merged;
}

const show = (key, v) => (key === 'selectedApps' || key === 'priority' ? (Array.isArray(v) ? v.length + ' game(s)' : String(v)) : JSON.stringify(v));

// -> [{ key, from, to }] for the settings that differ; a missing value reads "(not set)"
function diffSettings(before, after) {
    const b = before || {}; const a = after || {};
    const out = [];
    for (const key of configLib.GROUP_SETTING_KEYS) {
        if (JSON.stringify(b[key]) === JSON.stringify(a[key])) continue;
        out.push({ key, from: b[key] === undefined ? '(not set)' : show(key, b[key]), to: a[key] === undefined ? '(not set)' : show(key, a[key]) });
    }
    return out;
}

// groups: the validated groups object. Returns { groups: <new object>, diff } or throws an Error with a plain reason. Nothing is written.
function planPreset(groups, name, presetId, params = {}) {
    const preset = PRESETS[presetId];
    if (!preset) throw new Error('Unknown preset "' + String(presetId).slice(0, 30) + '". Presets: ' + Object.keys(PRESETS).join(', ') + '.');
    if (typeof name !== 'string' || !name.trim() || name.length > 24) throw new Error('A group name is 1 to 24 characters.');
    const settings = Object.assign({}, preset.settings);
    for (const need of preset.needs || []) {
        if (params[need] === undefined) throw new Error('Preset "' + presetId + '" needs ' + need + '.');
        settings[need] = params[need];
    }
    const existing = groups && Object.prototype.hasOwnProperty.call(groups, name.trim()) ? groups[name.trim()] : null;
    const next = Object.assign({}, groups || {}, { [name.trim()]: { kind: existing ? existing.kind : preset.kind, settings } });
    const checked = configLib.validate({ accounts: [], groups: next }).groups; // the same checks as for config.json
    return { groups: checked, diff: diffSettings(existing ? existing.settings : {}, checked[name.trim()].settings), created: !existing };
}

function exportGroups(groups) {
    const out = { format: FORMAT, formatVersion: FORMAT_VERSION, groups: {} };
    for (const [name, g] of Object.entries(groups || {})) out.groups[name] = { kind: g.kind, settings: g.settings };
    return JSON.stringify(out, null, 2) + '\n';
}

// text: the exported document. Returns the validated groups object or throws an Error.
function importGroups(text) {
    if (typeof text !== 'string' || Buffer.byteLength(text) > MAX_IMPORT_BYTES) throw new Error('The import file is missing or larger than ' + MAX_IMPORT_BYTES + ' bytes.');
    let doc;
    try { doc = JSON.parse(text); } catch (err) { throw new Error('The import file is not valid JSON.'); }
    if (!doc || typeof doc !== 'object' || doc.format !== FORMAT || doc.formatVersion !== FORMAT_VERSION) throw new Error('This is not a ' + FORMAT + ' version ' + FORMAT_VERSION + ' file.');
    const extra = Object.keys(doc).filter((k) => !['format', 'formatVersion', 'groups'].includes(k));
    if (extra.length) throw new Error('The import file has unknown fields: ' + extra.slice(0, 3).join(', ') + '.');
    return configLib.validate({ accounts: [], groups: doc.groups }).groups;
}

// group name -> masked labels of the accounts that name it (logins never leave this function)
function members(accountSettings) {
    const out = {};
    for (const [login, s] of Object.entries(accountSettings || {})) {
        if (!s || typeof s.group !== 'string') continue;
        (out[s.group] = out[s.group] || []).push(maskLogin(login));
    }
    return out;
}

module.exports = { PRESETS, overrideFor, diffSettings, planPreset, exportGroups, importGroups, members, FORMAT, FORMAT_VERSION };
