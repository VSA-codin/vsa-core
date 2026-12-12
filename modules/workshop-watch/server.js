/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Workshop Watch (spec 22.10): local notes about Workshop items. No capability, no network code; nothing is fetched or sent.

const path = require('path');
const crypto = require('crypto');
const { readJson, writeJson } = require('../_shared/store');
const { csvCell } = require('../_shared/csv');
const W = require('./watch');

const httpError = (status, message) => Object.assign(new Error(message), { status });
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

function create({ moduleData = null, deps = {} } = {}) {
    if (!moduleData) throw new Error('this module needs its data folder (manifest "sandbox": { "data": true }).');
    const now = deps.now || Date.now;
    const file = path.join(moduleData, 'workshop.json');
    let items = []; let damaged = false;
    { const r = readJson(file, null, { maxBytes: 3 * 1024 * 1024 }); damaged = r.damaged;
      for (const it of isObj(r.value) && Array.isArray(r.value.items) ? r.value.items.slice(0, W.MAX_ITEMS) : []) { try { const c = W.cleanItem(it, null); c.id = String(it.id).slice(0, 12); c.observations = (Array.isArray(it.observations) ? it.observations : []).slice(-W.MAX_OBS).map(W.cleanObservation); items.push(c); } catch (e) { damaged = true; } } }
    const save = () => writeJson(file, { version: 1, items });
    const wrap = (fn) => { try { return fn(); } catch (err) { if (err instanceof W.WatchError) throw httpError(400, err.message); throw err; } };
    const find = (id) => { const it = items.find((x) => x.id === String(id)); if (!it) throw httpError(404, 'No such item.'); return it; };
    const info = ['Workshop Watch reads nothing from the Workshop. You type what you see; the module compares your observations and shows what changed.', 'The module builds no link: open the item yourself from its id. Whatever you have not entered is not known.'];

    async function handle({ method, route, body }) {
        const input = isObj(body) ? body : {};
        if (route === 'state' && method === 'GET') return { damaged, limits: { items: W.MAX_ITEMS, observations: W.MAX_OBS }, items: items.map((i) => W.view(i, now())), notes: info };
        if (method !== 'POST') throw httpError(405, 'Use POST.');
        if (route === 'save') return wrap(() => {
            const existing = input.id ? find(input.id) : null; if (!existing && items.length >= W.MAX_ITEMS) throw httpError(400, 'At most ' + W.MAX_ITEMS + ' items.');
            const c = W.cleanItem(input, existing);
            if (!existing && c.workshopId && items.some((x) => x.workshopId === c.workshopId)) throw httpError(409, 'This Workshop item is already on the list.');
            if (existing) Object.assign(existing, c); else items.push(Object.assign(c, { id: 'w' + crypto.randomBytes(3).toString('hex'), observations: [] }));
            save(); return { item: W.view(existing || items[items.length - 1], now()) };
        });
        if (route === 'observe') return wrap(() => {
            const it = find(input.id); const o = W.cleanObservation(input.observation);
            const last = it.observations[it.observations.length - 1]; if (last && o.seenOn < last.seenOn) throw httpError(400, 'An observation cannot be older than the previous one (' + last.seenOn + ').');
            it.observations.push(o); if (it.observations.length > W.MAX_OBS) it.observations.splice(0, it.observations.length - W.MAX_OBS); save(); return { item: W.view(it, now()) };
        });
        if (route === 'history') { const it = find(input.id); return { item: W.view(it, now()), observations: it.observations }; }
        if (route === 'delete') { const it = find(input.id); items.splice(items.indexOf(it), 1); save(); return { ok: true }; }
        if (route === 'export') {
            const rows = ['appid,title,workshop_id,seen_on,updated_on,version,subscribers,note'];
            for (const it of items) for (const o of it.observations) rows.push([it.appid, it.title, it.workshopId || '', o.seenOn, o.updatedOn || '', o.version || '', o.subscribers === null ? '' : o.subscribers, o.note].map(csvCell).join(','));
            return { format: 'csv', text: rows.join('\n') + '\n' };
        }
        throw httpError(404, 'Unknown route.');
    }
    function stop() { /* no timers */ }
    return { handle, stop };
}

module.exports = { create };
