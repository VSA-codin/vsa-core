/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// DLC & Ownership Tracker (spec 22.12): a register of the games and add-ons YOU say you own, with the AppID/PackageID links, the list of add-ons
// that are not (or not known to be) owned, notes, export and a history of changes. Pure functions, no I/O, no network.
// Owned is true, false or null. null means "not known" and is never shown as "not owned": no data is not the same as no ownership.
// This list holds only what was typed or imported; it is not a list of every add-on a game has.

const { plainText, cleanLabel, parseAppId } = require('../_shared/text');
const { parseCsv, csvCell } = require('../_shared/csv');

const MAX_ENTRIES = 5000;
const MAX_PACKAGES = 20;
const MAX_IMPORT_BYTES = 400000;
const MAX_IMPORT_ROWS = 6000;
const TYPES = Object.freeze(['game', 'dlc']);
const SOURCES = Object.freeze(['manual', 'csv', 'json']);
const FORMAT = 'vsa-core-dlc-tracker';

class TrackerError extends Error {}
const fail = (m) => { throw new TrackerError(m); };

function cleanOwned(v) {
    if (v === null || v === undefined || v === '') return null;
    if (v === true || v === false) return v;
    const s = String(v).trim().toLowerCase();
    if (['1', 'true', 'yes', 'owned', 'y', 'tak'].includes(s)) return true;
    if (['0', 'false', 'no', 'not-owned', 'n', 'nie'].includes(s)) return false;
    if (['unknown', '?', 'null'].includes(s)) return null;
    return fail('owned must be yes, no or empty (unknown).');
}

function cleanPackages(v) {
    if (v === null || v === undefined || v === '') return [];
    const list = Array.isArray(v) ? v : String(v).split(/[;\s]+/).filter(Boolean);
    if (list.length > MAX_PACKAGES) fail('At most ' + MAX_PACKAGES + ' PackageIDs per entry.');
    const out = [];
    for (const p of list) { const n = parseAppId(typeof p === 'number' ? p : String(p)); if (n === null) fail('A PackageID must be a positive whole number.'); if (!out.includes(n)) out.push(n); }
    return out.sort((a, b) => a - b);
}

// input: { appid, type, name, parent, owned, packages, note }. existing keeps its time of creation; "at" changes only when owned changes.
function upsert(existing, input, now, source = 'manual') {
    const appid = parseAppId(input.appid);
    if (appid === null) fail('appid must be a positive whole number.');
    const type = input.type === undefined || input.type === null || input.type === '' ? (existing ? existing.type : 'game') : String(input.type).toLowerCase();
    if (!TYPES.includes(type)) fail('type must be "game" or "dlc".');
    let parent;
    if (input.parent === undefined) parent = existing ? existing.parent : null;
    else if (input.parent === null || input.parent === '') parent = null;
    else { parent = parseAppId(input.parent); if (parent === null) fail('parent must be an AppID.'); }
    if (type === 'game') parent = null;
    if (type === 'dlc' && parent === null) fail('A DLC needs the AppID of its game ("parent").');
    if (parent === appid) fail('An entry cannot be its own parent.');
    const owned = input.owned === undefined ? (existing ? existing.owned : null) : cleanOwned(input.owned);
    const changed = !existing || existing.owned !== owned;
    return {
        appid, type, parent,
        name: input.name === undefined ? (existing ? existing.name : '') : plainText(cleanLabel(input.name, 120), 120),
        owned,
        ownedSource: owned === null ? null : (changed ? source : existing.ownedSource),
        ownedAt: owned === null ? null : (changed ? now : existing.ownedAt),
        packages: input.packages === undefined ? (existing ? existing.packages : []) : cleanPackages(input.packages),
        note: input.note === undefined ? (existing ? existing.note : '') : plainText(String(input.note), 400),
        createdAt: existing ? existing.createdAt : now,
        updatedAt: now
    };
}

// Missing add-ons per game: "notOwned" (you said no) and "unknown" (no data). Unknown is never counted as missing.
function overview(entries) {
    const list = Object.values(entries);
    const games = list.filter((e) => e.type === 'game').sort((a, b) => a.appid - b.appid);
    const byParent = new Map();
    for (const e of list) if (e.type === 'dlc') { if (!byParent.has(e.parent)) byParent.set(e.parent, []); byParent.get(e.parent).push(e); }
    const rows = games.map((g) => {
        const dlc = (byParent.get(g.appid) || []).sort((a, b) => a.appid - b.appid);
        return {
            appid: g.appid, name: g.name, owned: g.owned, packages: g.packages, note: g.note,
            dlcKnown: dlc.length, dlcOwned: dlc.filter((d) => d.owned === true).length,
            notOwned: dlc.filter((d) => d.owned === false).map(brief), unknown: dlc.filter((d) => d.owned === null).map(brief), ownedList: dlc.filter((d) => d.owned === true).map(brief)
        };
    });
    const orphans = [...byParent.keys()].filter((p) => !entries[p]).sort((a, b) => a - b).map((p) => ({ parent: p, dlc: byParent.get(p).map(brief) }));
    return { rows, orphans, totals: { games: games.length, dlc: list.length - games.length, owned: list.filter((e) => e.owned === true).length, notOwned: list.filter((e) => e.owned === false).length, unknown: list.filter((e) => e.owned === null).length } };
}
const brief = (e) => ({ appid: e.appid, name: e.name, owned: e.owned, packages: e.packages });

// A package may belong to several entries (a bundle): this lists them, nothing is assumed.
function byPackage(entries) {
    const map = {};
    for (const e of Object.values(entries)) for (const p of e.packages) (map[p] = map[p] || []).push({ appid: e.appid, name: e.name, type: e.type });
    return map;
}

function historyEntry(before, after, now, source) {
    return { t: now, appid: after.appid, type: after.type, from: before ? before.owned : undefined, to: after.owned, source };
}

// ---- import / export -------------------------------------------------------------------------------------------------------------------
// CSV columns (any order): appid, type, name, parent, owned, packages, note.  JSON: { format, entries: [...] }.  A bad row refuses the whole file.
function rowToInput(get, line) {
    const o = { appid: get('appid') };
    if (get('type') !== '') o.type = get('type');
    if (get('name') !== '') o.name = get('name');
    if (get('parent') !== '') o.parent = get('parent');
    o.owned = get('owned');
    if (get('packages') !== '') o.packages = get('packages');
    if (get('note') !== '') o.note = get('note');
    return o;
}

function csvToInputs(text) {
    let rows;
    try { rows = parseCsv(text, { maxBytes: MAX_IMPORT_BYTES, maxRows: MAX_IMPORT_ROWS }); } catch (e) { fail(e.message); }
    if (rows.length < 2) fail('import: a header row and at least one row are expected.');
    const head = rows[0].map((h) => h.trim().toLowerCase());
    if (!head.includes('appid')) fail('import: the header needs an "appid" column.');
    const known = ['appid', 'type', 'name', 'parent', 'owned', 'packages', 'note'];
    for (const h of head) if (h && !known.includes(h)) fail('import: unknown column "' + plainText(h, 30) + '".');
    return rows.slice(1).map((r, i) => {
        const get = (k) => { const x = head.indexOf(k); return x < 0 || r[x] === undefined ? '' : r[x].trim(); };
        try { return rowToInput(get, i + 2); } catch (e) { return fail('import: row ' + (i + 2) + ': ' + e.message); }
    });
}

function jsonToInputs(text) {
    if (typeof text !== 'string') fail('import: text is expected.');
    if (Buffer.byteLength(text, 'utf8') > MAX_IMPORT_BYTES) fail('import: at most ' + MAX_IMPORT_BYTES + ' bytes.');
    let v; try { v = JSON.parse(text); } catch (e) { fail('import: this is not valid JSON.'); }
    if (!v || typeof v !== 'object' || v.format !== FORMAT || !Array.isArray(v.entries)) fail('import: not a "' + FORMAT + '" file.');
    if (v.entries.length > MAX_IMPORT_ROWS) fail('import: at most ' + MAX_IMPORT_ROWS + ' entries.');
    return v.entries.map((e, i) => { if (!e || typeof e !== 'object' || Array.isArray(e)) fail('import: entry ' + (i + 1) + ' is not an object.'); return { appid: e.appid, type: e.type, name: e.name, parent: e.parent, owned: e.owned, packages: e.packages, note: e.note }; });
}

// Applies parsed inputs to a copy: if any entry is bad, nothing is returned and the collection stays as it was.
function applyImport(entries, inputs, now, source) {
    const next = Object.assign(Object.create(null), entries);
    const changes = [];
    let added = 0; let updated = 0;
    let idx = 0;
    for (const input of inputs) {
        idx++;
        let item;
        try {
            const before = next[parseAppId(input.appid)] || null;
            item = upsert(before, input, now, source);
            if (!before && Object.keys(next).length >= MAX_ENTRIES) fail('At most ' + MAX_ENTRIES + ' entries.');
            if (before) updated++; else added++;
            if (!before || before.owned !== item.owned) changes.push(historyEntry(before, item, now, source));
            next[item.appid] = item;
        } catch (e) { if (e instanceof TrackerError) fail('import: row ' + (idx + 1) + ': ' + e.message + ' (nothing was changed)'); throw e; }
    }
    return { entries: next, changes, added, updated };
}

function exportCsv(entries) {
    const lines = ['appid,type,name,parent,owned,packages,note'];
    for (const e of Object.values(entries).sort((a, b) => a.appid - b.appid)) lines.push([e.appid, e.type, e.name, e.parent, e.owned === null ? '' : (e.owned ? 'yes' : 'no'), e.packages.join(';'), e.note].map(csvCell).join(','));
    return lines.join('\n') + '\n';
}

function exportJson(entries, meta) {
    return JSON.stringify(Object.assign({ format: FORMAT, unit: 'owned: true, false, or null (not known). Only what the owner typed or imported.' }, meta, {
        entries: Object.values(entries).sort((a, b) => a.appid - b.appid).map((e) => ({ appid: e.appid, type: e.type, name: e.name, parent: e.parent, owned: e.owned, ownedSource: e.ownedSource, ownedAt: e.ownedAt, packages: e.packages, note: e.note }))
    }), null, 2) + '\n';
}

module.exports = { TrackerError, MAX_ENTRIES, FORMAT, upsert, overview, byPackage, historyEntry, csvToInputs, jsonToInputs, applyImport, exportCsv, exportJson, cleanOwned, cleanPackages };
