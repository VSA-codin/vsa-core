/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Community Preset Packs (spec 21.11): a JSON file with presets and the facts a person needs before importing them. A pack is DATA.
// The hash (SHA-256 over the canonical text of the pack and its presets) detects a damaged or edited file when the author published
// the hash somewhere else. It does NOT prove who wrote the pack: signatures are not supported here, so "unsigned" is stated in the result.

const crypto = require('crypto');
const { validatePreset, PresetError, SCHEMA_VERSION } = require('./schema');

const FORMAT = 'vsa-core-preset-pack';
const FORMAT_VERSION = 1;
const MAX_BYTES = 256 * 1024;
const MAX_PRESETS = 50;
const MAX_CHANGELOG = 20;
const SEMVER = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;

const bad = (m) => { throw new PresetError(m); };
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function canonical(v) {
    if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
    if (isObj(v)) return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
    return JSON.stringify(v);
}
const hashOf = (pack, presets) => crypto.createHash('sha256').update(canonical({ pack, presets }), 'utf8').digest('hex');

const text = (v, where, max, required) => {
    if (v === undefined || v === null || v === '') { if (required) bad(where + ' is required.'); return ''; }
    if (typeof v !== 'string') bad(where + ' must be text.');
    const s = v.replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim();
    if (s.length > max) bad(where + ' is longer than ' + max + ' characters.');
    if (required && !s) bad(where + ' is required.');
    return s;
};
const cmp = (a, b) => { const x = a.split('.').map(Number); const y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1; return 0; };

function cleanMeta(input) {
    if (!isObj(input)) bad('"pack" must be an object.');
    const extra = Object.keys(input).filter((k) => !['name', 'version', 'author', 'description', 'coreCompat', 'changelog', 'schemaVersion'].includes(k));
    if (extra.length) bad('pack: unknown field "' + String(extra[0]).slice(0, 30) + '".');
    if (input.schemaVersion !== SCHEMA_VERSION) bad('pack.schemaVersion must be ' + SCHEMA_VERSION + '.');
    const version = text(input.version, 'pack.version', 14, true);
    if (!SEMVER.test(version)) bad('pack.version must look like 1.2.3.');
    let compat = null;
    if (input.coreCompat !== undefined) {
        if (!isObj(input.coreCompat) || Object.keys(input.coreCompat).some((k) => !['min', 'max'].includes(k))) bad('pack.coreCompat is { "min": "0.90.0", "max": "0.99.0" } (max optional).');
        compat = {};
        for (const k of ['min', 'max']) if (input.coreCompat[k] !== undefined) { if (typeof input.coreCompat[k] !== 'string' || !SEMVER.test(input.coreCompat[k])) bad('pack.coreCompat.' + k + ' must look like 1.2.3.'); compat[k] = input.coreCompat[k]; }
        if (compat.min && compat.max && cmp(compat.min, compat.max) > 0) bad('pack.coreCompat: min is above max.');
    }
    const log = [];
    if (input.changelog !== undefined) {
        if (!Array.isArray(input.changelog) || input.changelog.length > MAX_CHANGELOG) bad('pack.changelog is a list of at most ' + MAX_CHANGELOG + ' entries.');
        for (const e of input.changelog) {
            if (!isObj(e) || Object.keys(e).some((k) => !['version', 'notes'].includes(k))) bad('a changelog entry is { "version", "notes" }.');
            const v = text(e.version, 'changelog version', 14, true); if (!SEMVER.test(v)) bad('a changelog version must look like 1.2.3.');
            log.push({ version: v, notes: text(e.notes, 'changelog notes', 200, true) });
        }
    }
    return { name: text(input.name, 'pack.name', 60, true), version, author: text(input.author, 'pack.author', 40, true), description: text(input.description, 'pack.description', 300, false), coreCompat: compat, changelog: log, schemaVersion: SCHEMA_VERSION };
}

// Which settings a preset sets: ["idle.mode", "farm.enabled", ...], for the list shown before import.
const modifies = (settings) => ['idle', 'farm'].flatMap((g) => Object.keys(settings[g] || {}).map((k) => g + '.' + k));

// text -> { meta, presets: [{ index, ok, preset?, modifies?, reason? }], hash, hashDeclared, hashMatches, signature: 'none', compat }
function inspect(raw, { coreVersion = null } = {}) {
    if (typeof raw !== 'string') bad('nothing to inspect.');
    if (Buffer.byteLength(raw, 'utf8') > MAX_BYTES) bad('the file is larger than ' + MAX_BYTES / 1024 + ' KB.');
    let doc; try { doc = JSON.parse(raw); } catch (e) { bad('this is not valid JSON.'); }
    if (!isObj(doc) || doc.format !== FORMAT || doc.formatVersion !== FORMAT_VERSION) bad('this is not a ' + FORMAT + ' version ' + FORMAT_VERSION + ' file.');
    const extra = Object.keys(doc).filter((k) => !['format', 'formatVersion', 'pack', 'presets', 'sha256'].includes(k));
    if (extra.length) bad('unknown field "' + String(extra[0]).slice(0, 30) + '".');
    const meta = cleanMeta(doc.pack);
    if (!Array.isArray(doc.presets) || doc.presets.length < 1 || doc.presets.length > MAX_PRESETS) bad('a pack holds 1 to ' + MAX_PRESETS + ' presets.');
    const items = doc.presets.map((p, index) => {
        try { const preset = validatePreset(p); return { index, ok: true, preset, modifies: modifies(preset.settings) }; } catch (e) { if (!(e instanceof PresetError)) throw e; return { index, ok: false, reason: e.message }; }
    });
    const hash = hashOf(doc.pack, doc.presets);
    const declared = typeof doc.sha256 === 'string' && /^[0-9a-f]{64}$/.test(doc.sha256) ? doc.sha256 : null;
    let compat = { declared: meta.coreCompat, checked: false, ok: null };
    if (coreVersion !== null) {
        if (typeof coreVersion !== 'string' || !SEMVER.test(coreVersion)) bad('coreVersion must look like 1.2.3.');
        const c = meta.coreCompat;
        compat = { declared: c, checked: true, ok: !c || ((!c.min || cmp(coreVersion, c.min) >= 0) && (!c.max || cmp(coreVersion, c.max) <= 0)) };
    }
    return { meta, items, hash, hashDeclared: declared, hashMatches: declared === null ? null : declared === hash, signature: 'none', compat, note: 'The hash only shows the file was not changed since the hash was made. There is no signature: it does not show who wrote the pack. Read the settings each preset changes before importing.' };
}

// own presets (already validated) -> pack file text
function build(meta, presets) {
    const pack = cleanMeta(Object.assign({ schemaVersion: SCHEMA_VERSION }, meta));
    if (!Array.isArray(presets) || !presets.length || presets.length > MAX_PRESETS) bad('choose 1 to ' + MAX_PRESETS + ' presets.');
    const list = presets.map((p) => ({ schemaVersion: SCHEMA_VERSION, name: p.name, description: p.description, category: p.category, tags: p.tags, author: p.author, settings: p.settings }));
    list.forEach((p) => validatePreset(p));
    const body = { format: FORMAT, formatVersion: FORMAT_VERSION, pack, presets: list, sha256: hashOf(pack, list) };
    return JSON.stringify(body, null, 2) + '\n';
}

module.exports = { FORMAT, FORMAT_VERSION, MAX_BYTES, MAX_PRESETS, inspect, build, canonical, hashOf, modifies };
