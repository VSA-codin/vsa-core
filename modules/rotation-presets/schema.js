/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// What a rotation preset may contain, and the checks that decide it. A preset is DATA: it is never run, and it never reaches config.json
// by itself; the owner pastes the generated snippet. Only the fields below exist; any other key is rejected, so a preset cannot carry
// accounts, tokens, Telegram settings, paths, 2FA data or module settings. The ranges are those of src/config.js (a test keeps them equal).

const { cleanLabel, parseAppId } = require('../_shared/text');

const SCHEMA_VERSION = 1;
const MAX_APPS = 5000;
const MAX_TAGS = 8;
const CATEGORIES = Object.freeze(['general', 'light', 'schedule', 'selection', 'farming', 'custom']);
const IDLE_KEYS = Object.freeze(['mode', 'selectedApps', 'batchSize', 'rotateHours', 'excludeApps', 'activeHours']);
const FARM_KEYS = Object.freeze(['enabled', 'simultaneous', 'recheckMinutes']);
const PRESET_KEYS = Object.freeze(['schemaVersion', 'name', 'description', 'category', 'tags', 'author', 'settings']);
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

class PresetError extends Error {}
const bad = (message) => { throw new PresetError(message); };
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function onlyKeys(obj, allowed, where) {
    const extra = Object.keys(obj).filter((k) => !allowed.includes(k));
    if (extra.length) bad(where + ': unknown field' + (extra.length > 1 ? 's' : '') + ' ' + extra.slice(0, 3).map((k) => '"' + String(k).slice(0, 30) + '"').join(', ') + '.');
}

function appList(value, where) {
    if (!Array.isArray(value) || value.length > MAX_APPS) bad(where + ' must be a list of at most ' + MAX_APPS + ' AppIDs.');
    const out = [];
    for (const item of value) {
        if (typeof item !== 'number') bad(where + ' must contain whole numbers (AppIDs).');
        const id = parseAppId(item);
        if (id === null) bad(where + ' has an invalid AppID.');
        if (!out.includes(id)) out.push(id);
    }
    return out;
}

function validateSettings(settings) {
    if (!isObject(settings)) bad('"settings" must be an object.');
    onlyKeys(settings, ['idle', 'farm'], 'settings');
    const out = {};

    if (settings.idle !== undefined) {
        const idle = settings.idle;
        if (!isObject(idle)) bad('"idle" must be an object.');
        onlyKeys(idle, IDLE_KEYS, 'idle');
        const o = {};
        if (idle.mode !== undefined) { if (idle.mode !== 'all' && idle.mode !== 'selected') bad('idle.mode must be "all" or "selected".'); o.mode = idle.mode; }
        if (idle.selectedApps !== undefined) o.selectedApps = appList(idle.selectedApps, 'idle.selectedApps');
        if (idle.excludeApps !== undefined) o.excludeApps = appList(idle.excludeApps, 'idle.excludeApps');
        if (idle.batchSize !== undefined) {
            if (!Number.isInteger(idle.batchSize) || idle.batchSize < 1 || idle.batchSize > 32) bad('idle.batchSize must be a whole number from 1 to 32.');
            o.batchSize = idle.batchSize;
        }
        if (idle.rotateHours !== undefined) {
            if (typeof idle.rotateHours !== 'number' || !Number.isFinite(idle.rotateHours) || idle.rotateHours < 0.5 || idle.rotateHours > 168) bad('idle.rotateHours must be a number from 0.5 to 168.');
            o.rotateHours = idle.rotateHours;
        }
        if (idle.activeHours !== undefined) {
            if (idle.activeHours === null) o.activeHours = null;
            else {
                const a = idle.activeHours;
                if (!isObject(a)) bad('idle.activeHours must be { "from": "22:00", "to": "07:00" } or null.');
                onlyKeys(a, ['from', 'to'], 'idle.activeHours');
                if (typeof a.from !== 'string' || typeof a.to !== 'string' || !TIME_RE.test(a.from) || !TIME_RE.test(a.to)) bad('idle.activeHours needs "from" and "to" as HH:MM (24 hours).');
                if (a.from === a.to) bad('idle.activeHours: "from" and "to" must differ.');
                o.activeHours = { from: a.from, to: a.to };
            }
        }
        if (o.mode === 'selected' && !(o.selectedApps && o.selectedApps.length)) bad('idle.mode "selected" needs at least one AppID in idle.selectedApps.');
        if (Object.keys(o).length) out.idle = o;
    }

    if (settings.farm !== undefined) {
        const farm = settings.farm;
        if (!isObject(farm)) bad('"farm" must be an object.');
        onlyKeys(farm, FARM_KEYS, 'farm');
        const o = {};
        if (farm.enabled !== undefined) { if (typeof farm.enabled !== 'boolean') bad('farm.enabled must be true or false.'); o.enabled = farm.enabled; }
        if (farm.simultaneous !== undefined) {
            if (!Number.isInteger(farm.simultaneous) || farm.simultaneous < 1 || farm.simultaneous > 32) bad('farm.simultaneous must be a whole number from 1 to 32.');
            o.simultaneous = farm.simultaneous;
        }
        if (farm.recheckMinutes !== undefined) {
            if (typeof farm.recheckMinutes !== 'number' || !Number.isFinite(farm.recheckMinutes) || farm.recheckMinutes < 5 || farm.recheckMinutes > 360) bad('farm.recheckMinutes must be a number from 5 to 360.');
            o.recheckMinutes = farm.recheckMinutes;
        }
        if (Object.keys(o).length) out.farm = o;
    }

    if (!Object.keys(out).length) bad('a preset needs at least one setting.');
    return out;
}

function text(value, where, max, { required = false } = {}) {
    if (value === undefined || value === null) { if (required) bad(where + ' is required.'); return ''; }
    if (typeof value !== 'string') bad(where + ' must be text.');
    const clean = cleanLabel(value, max + 1);
    if (clean.length > max) bad(where + ' is longer than ' + max + ' characters.');
    if (required && !clean) bad(where + ' is required.');
    return clean;
}

// Whole preset (as typed in the panel or read from a file). Returns the cleaned preset without id and dates.
function validatePreset(input) {
    if (!isObject(input)) bad('a preset must be an object.');
    onlyKeys(input, PRESET_KEYS, 'preset');
    if (input.schemaVersion !== undefined && input.schemaVersion !== SCHEMA_VERSION) bad('schemaVersion ' + String(input.schemaVersion).slice(0, 10) + ' is not supported (this module reads ' + SCHEMA_VERSION + ').');
    const name = text(input.name, 'name', 60, { required: true });
    const description = text(input.description, 'description', 300);
    const author = text(input.author, 'author', 40);
    const category = input.category === undefined ? 'custom' : input.category;
    if (!CATEGORIES.includes(category)) bad('category must be one of: ' + CATEGORIES.join(', ') + '.');
    let tags = [];
    if (input.tags !== undefined) {
        if (!Array.isArray(input.tags) || input.tags.length > MAX_TAGS) bad('tags must be a list of at most ' + MAX_TAGS + ' short words.');
        tags = [...new Set(input.tags.map((t, i) => text(t, 'tag ' + (i + 1), 24)).filter(Boolean))];
    }
    return { name, description, category, tags, author, settings: validateSettings(input.settings) };
}

// The text to paste into config.json: only the keys the preset sets, in the layout of config.json.
function snippetOf(settings) {
    return JSON.stringify(validateSettings(settings), null, 2);
}

// base: the settings the owner started from (same shape, may be {}). Returns [{ path, from, to }] for each value that differs.
function diff(base, settings) {
    const rows = [];
    const show = (v) => (v === undefined ? null : v);
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    for (const group of ['idle', 'farm']) {
        const after = settings[group] || {};
        const before = (base && base[group]) || {};
        for (const key of Object.keys(after)) {
            if (!same(before[key], after[key])) rows.push({ path: group + '.' + key, from: show(before[key]), to: after[key] });
        }
    }
    return rows;
}

// A file with presets: one preset, or { schemaVersion, presets: [...] }. Never throws on a bad entry: returns what was accepted and why the rest was not.
function parseImport(textInput, { maxBytes = 256 * 1024, maxPresets = 50 } = {}) {
    if (typeof textInput !== 'string') bad('nothing to import.');
    if (Buffer.byteLength(textInput, 'utf8') > maxBytes) bad('the file is larger than ' + Math.round(maxBytes / 1024) + ' KB.');
    let data;
    try { data = JSON.parse(textInput); } catch (err) { bad('this is not valid JSON.'); }
    let list;
    if (isObject(data) && Array.isArray(data.presets)) {
        if (data.schemaVersion !== undefined && data.schemaVersion !== SCHEMA_VERSION) bad('schemaVersion ' + String(data.schemaVersion).slice(0, 10) + ' is not supported.');
        onlyKeys(data, ['schemaVersion', 'presets'], 'file');
        list = data.presets;
    } else list = [data];
    if (list.length > maxPresets) bad('a file may hold at most ' + maxPresets + ' presets.');
    const accepted = [];
    const rejected = [];
    list.forEach((item, i) => {
        try { accepted.push(validatePreset(item)); } catch (err) {
            if (!(err instanceof PresetError)) throw err;
            rejected.push({ n: i + 1, reason: err.message });
        }
    });
    return { accepted, rejected };
}

module.exports = { SCHEMA_VERSION, CATEGORIES, PresetError, validatePreset, validateSettings, snippetOf, diff, parseImport, MAX_APPS };
