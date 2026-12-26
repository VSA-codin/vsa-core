/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// DLC & Ownership Tracker (spec 22.12): what you say you own, which add-ons are not owned or not known, notes, export, a history of changes.
// No capability and no network code: it cannot read Steam, a library, a purchase or an account. "Not known" is never turned into "not owned".

const path = require('path');
const { readJson, writeJson, createJsonl } = require('../_shared/store');
const T = require('./tracker');

const httpError = (status, message) => Object.assign(new Error(message), { status });
const MAX_BODY = 600000;
const DAY = 86400000;
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

function create({ moduleData = null, deps = {} } = {}) {
    if (!moduleData) throw new Error('this module needs its data folder (manifest "sandbox": { "data": true }).');
    const now = deps.now || Date.now;
    const file = path.join(moduleData, 'dlc-tracker.json');
    const history = createJsonl(path.join(moduleData, 'history.jsonl'), { maxBytes: 1024 * 1024, retentionMs: 3 * 365 * DAY, now });
    let entries = null; let damaged = false;

    function load() {
        if (entries) return entries;
        const r = readJson(file, null); damaged = r.damaged;
        entries = Object.create(null);
        const list = r.value && Array.isArray(r.value.entries) ? r.value.entries.slice(0, T.MAX_ENTRIES) : [];
        for (const e of list) {
            try {
                const item = T.upsert(null, { appid: e.appid, type: e.type, name: e.name, parent: e.parent, owned: e.owned, packages: e.packages, note: e.note }, Number.isFinite(e.createdAt) ? e.createdAt : now(), ['manual', 'csv', 'json'].includes(e.ownedSource) ? e.ownedSource : 'manual');
                item.createdAt = Number.isFinite(e.createdAt) ? e.createdAt : item.createdAt; item.updatedAt = Number.isFinite(e.updatedAt) ? e.updatedAt : item.updatedAt;
                if (item.owned !== null) item.ownedAt = Number.isFinite(e.ownedAt) ? e.ownedAt : item.ownedAt;
                entries[item.appid] = item;
            } catch (err) { damaged = true; }
        }
        return entries;
    }
    const save = () => writeJson(file, { version: 1, entries: Object.values(entries) });
    const wrap = (fn) => { try { return fn(); } catch (err) { if (err instanceof T.TrackerError) throw httpError(400, err.message); throw err; } };
    const notes = ['Only what you typed or imported is here. A missing entry or an empty "owned" means not known, not "not owned".', 'The list of add-ons is only the add-ons you entered; it is not the full list of a game\'s add-ons.', 'Nothing here reads Steam, a purchase or an account, and nothing buys anything.'];

    async function handle({ method, route, body }) {
        const input = isObj(body) ? body : {};
        if (JSON.stringify(input).length > MAX_BODY) throw httpError(413, 'Too much data.');
        const all = load();

        if (route === 'state' && method === 'GET') return { damaged, overview: T.overview(all), packages: T.byPackage(all), limits: { entries: T.MAX_ENTRIES }, notes };
        if (method !== 'POST') throw httpError(405, 'Use POST.');

        if (route === 'entry') {
            return wrap(() => {
                const appid = Number(input.appid); const before = all[appid] || null;
                if (!before && Object.keys(all).length >= T.MAX_ENTRIES) throw httpError(400, 'At most ' + T.MAX_ENTRIES + ' entries.');
                const item = T.upsert(before, input, now(), 'manual');
                all[item.appid] = item; save();
                if (!before || before.owned !== item.owned) history.append(T.historyEntry(before, item, now(), 'manual'));
                return { entry: item };
            });
        }
        if (route === 'entry/delete') {
            const appid = Number(input.appid);
            if (!all[appid]) throw httpError(404, 'No such entry.');
            if (Object.values(all).some((e) => e.parent === appid)) throw httpError(400, 'This game still has add-ons in the list. Delete or move them first.');
            delete all[appid]; save(); return { ok: true };
        }
        if (route === 'import') {
            return wrap(() => {
                const format = input.format === 'json' ? 'json' : (input.format === 'csv' ? 'csv' : null);
                if (!format) throw httpError(400, 'format must be "csv" or "json".');
                const inputs = format === 'csv' ? T.csvToInputs(input.text) : T.jsonToInputs(input.text);
                const r = T.applyImport(all, inputs, now(), format);
                entries = r.entries; save(); for (const c of r.changes) history.append(c);
                return { added: r.added, updated: r.updated, note: r.added + ' added, ' + r.updated + ' updated. An empty "owned" kept or set "not known".' };
            });
        }
        if (route === 'export') {
            const meta = { exportedAt: new Date(now()).toISOString() };
            return input.format === 'csv' ? { format: 'csv', text: T.exportCsv(all), count: Object.keys(all).length } : { format: 'json', text: T.exportJson(all, meta), count: Object.keys(all).length };
        }
        if (route === 'history') {
            const appid = input.appid === undefined ? null : Number(input.appid);
            const { records, skipped } = history.readAll();
            return { entries: records.filter((r) => appid === null || r.appid === appid).slice(-300), skipped, note: 'Changes of "owned" as you entered or imported them. It is a log of your own entries, not of purchases.' };
        }
        throw httpError(404, 'Unknown route.');
    }
    return { handle, stop() {} };
}

module.exports = { create };
