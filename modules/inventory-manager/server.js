/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Inventory Manager (spec 22.1): a local, read-only list of items YOU provide. No capability and no network code: it cannot reach Steam, an
// inventory, the Market or an account, and it has no way to trade, buy, sell or list anything. A private inventory is not here until you import it.

const path = require('path');
const { readJson, writeJson, createJsonl } = require('../_shared/store');
const I = require('./inventory');

const httpError = (status, message) => Object.assign(new Error(message), { status });
const MAX_BODY = 600000;
const DAY = 86400000;
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

function create({ moduleData = null, deps = {} } = {}) {
    if (!moduleData) throw new Error('this module needs its data folder (manifest "sandbox": { "data": true }).');
    const now = deps.now || Date.now;
    const file = path.join(moduleData, 'inventory.json');
    const history = createJsonl(path.join(moduleData, 'history.jsonl'), { maxBytes: 1024 * 1024, retentionMs: 3 * 365 * DAY, now });
    let items = null; let damaged = false;

    function load() {
        if (items) return items;
        const r = readJson(file, null); damaged = r.damaged;
        items = Object.create(null);
        for (const e of r.value && Array.isArray(r.value.items) ? r.value.items.slice(0, I.MAX_ITEMS) : []) {
            try {
                const u = { appid: e.appid, type: e.type, name: e.name, qty: e.qty, note: e.note, watched: e.watched };
                if (e.price && isObj(e.price)) { u.price = e.price.amount; u.currency = e.price.currency; u.priceSource = e.price.source; u.priceDate = Number.isFinite(e.price.at) ? new Date(e.price.at).toISOString().slice(0, 10) : undefined; }
                const item = I.upsert(null, u, Number.isFinite(e.createdAt) ? e.createdAt : now(), ['manual', 'csv', 'json'].includes(e.qtySource) ? e.qtySource : 'manual');
                if (item.price && e.price && Number.isFinite(e.price.at)) item.price.at = e.price.at;
                item.createdAt = Number.isFinite(e.createdAt) ? e.createdAt : item.createdAt; item.updatedAt = Number.isFinite(e.updatedAt) ? e.updatedAt : item.updatedAt;
                if (item.qty !== null && Number.isFinite(e.qtyAt)) item.qtyAt = e.qtyAt;
                items[item.key] = item;
            } catch (err) { damaged = true; }
        }
        return items;
    }
    const save = () => writeJson(file, { version: 1, items: Object.values(items) });
    const wrap = (fn) => { try { return fn(); } catch (err) { if (err instanceof I.InventoryError) throw httpError(400, err.message); throw err; } };
    const notes = ['Read-only. Only items you typed or imported are listed; a private inventory is not read. An empty quantity means not known, not zero.', 'Names and notes have SteamID numbers and profile links removed, and exports are cleaned the same way.', 'Nothing here trades, buys, sells or lists anything, and it does not log in to Steam.'];

    async function handle({ method, route, body }) {
        const input = isObj(body) ? body : {};
        if (JSON.stringify(input).length > MAX_BODY) throw httpError(413, 'Too much data.');
        const all = load();
        const list = () => I.sorted(all);

        if (route === 'state' && method === 'GET') {
            const l = list();
            return { damaged, items: l, groups: I.groups(l), duplicates: I.duplicates(l), sameNameElsewhere: I.sameNameElsewhere(l), estimate: I.estimate(l, now()), watched: l.filter((i) => i.watched), types: I.TYPES, limits: { items: I.MAX_ITEMS }, notes };
        }
        if (method !== 'POST') throw httpError(405, 'Use POST.');

        if (route === 'item') {
            return wrap(() => {
                const probe = I.upsert(null, { appid: input.appid, type: input.type, name: input.name }, now());
                const before = all[probe.key] || null;
                if (!before && Object.keys(all).length >= I.MAX_ITEMS) throw httpError(400, 'At most ' + I.MAX_ITEMS + ' items.');
                const item = I.upsert(before, input, now(), 'manual');
                all[item.key] = item; save();
                if (!before || before.qty !== item.qty) history.append(I.historyEntry(before, item, now(), 'manual'));
                return { item };
            });
        }
        if (route === 'item/delete') { if (!all[input.key]) throw httpError(404, 'No such item.'); delete all[input.key]; save(); return { ok: true }; }
        if (route === 'watch') { const it = all[input.key]; if (!it) throw httpError(404, 'No such item.'); it.watched = input.watched === true; it.updatedAt = now(); save(); return { item: it }; }
        if (route === 'import') {
            return wrap(() => {
                const format = input.format === 'json' ? 'json' : (input.format === 'csv' ? 'csv' : null);
                if (!format) throw httpError(400, 'format must be "csv" or "json".');
                const inputs = format === 'csv' ? I.csvToInputs(input.text) : I.jsonToInputs(input.text);
                const r = I.applyImport(all, inputs, now(), format);
                items = r.items; save(); for (const c of r.changes) history.append(c);
                return { added: r.added, updated: r.updated, note: r.added + ' added, ' + r.updated + ' updated. Items not in the file were left as they were.' };
            });
        }
        if (route === 'export') {
            const meta = { exportedAt: new Date(now()).toISOString() };
            return input.format === 'csv' ? { format: 'csv', text: I.exportCsv(all), count: Object.keys(all).length } : { format: 'json', text: I.exportJson(all, meta), count: Object.keys(all).length };
        }
        if (route === 'history') {
            const { records, skipped } = history.readAll();
            return { entries: records.filter((r) => !input.key || r.key === input.key).slice(-300), skipped, note: 'Quantities as you entered or imported them, each with the time of the reading. It is not a record of trades.' };
        }
        throw httpError(404, 'Unknown route.');
    }
    return { handle, stop() {} };
}

module.exports = { create };
