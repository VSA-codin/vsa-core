/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Rotation Intelligence (spec 21.4): local schedules, exclusion rules, a conflict preview, a rotation simulation, a comparison of presets, a
// memory estimate and explained recommendations. It only LOOKS and WRITES FILES FOR YOU TO READ:
//  - capabilities: farmRead.list() and resourceRead (both read-only). No network, no way to change an account, a group or config.json.
//  - presets come in with each request (pasted or taken from the Presets page); they pass the Presets schema and are never run.
//  - "export" makes a document for manual approval: the owner imports it with `vsa-idle groups import --file FILE`, where the program shows
//    the differences first. A narrow Core API that applies it does not exist yet.

const path = require('path');
const crypto = require('crypto');
const { readJson, writeJson } = require('../_shared/store');
const assign = require('../rotation-presets/assign');
const { validatePreset, PresetError } = require('../rotation-presets/schema');
const intel = require('./intel');

const httpError = (status, message) => Object.assign(new Error(message), { status });
const MAX_BODY = 200000;

function create({ moduleData = null, farmRead = null, resourceRead = null, deps = {} } = {}) {
    if (!moduleData) throw new Error('this module needs its data folder (manifest "sandbox": { "data": true }).');
    const file = path.join(moduleData, 'rotation-intel.json');
    const now = deps.now || Date.now;
    let state = null; let damaged = false;

    function load() {
        if (state) return state;
        const r = readJson(file, { version: 1, schedules: [], exclusions: [], nextId: 1 });
        damaged = r.damaged;
        const v = r.value && typeof r.value === 'object' ? r.value : {};
        state = { version: 1, schedules: [], exclusions: [], nextId: Number.isInteger(v.nextId) && v.nextId > 0 ? v.nextId : 1 };
        for (const s of Array.isArray(v.schedules) ? v.schedules.slice(0, intel.MAX_SCHEDULES) : []) { try { const { id, ...rest } = s; state.schedules.push(intel.cleanSchedule(rest, String(id).slice(0, 16))); } catch (e) { damaged = true; } }
        for (const x of Array.isArray(v.exclusions) ? v.exclusions.slice(0, intel.MAX_EXCLUSIONS) : []) { try { const { id, ...rest } = x; state.exclusions.push(intel.cleanExclusion(rest, String(id).slice(0, 16))); } catch (e) { damaged = true; } }
        return state;
    }
    const save = () => writeJson(file, state);
    const wrap = (fn) => { try { return fn(); } catch (err) { if (err instanceof intel.IntelError || err instanceof PresetError) throw httpError(400, err.message); if (err instanceof RangeError) throw httpError(400, err.message); throw err; } };
    const presetOf = (v) => wrap(() => validatePreset(v));

    async function farmData() {
        if (!farmRead) return { items: [], available: false };
        try { const list = await farmRead.list(); return { items: Array.isArray(list) ? list.slice(0, 200) : [], available: true }; } catch (err) { return { items: [], available: false, needsGrant: err && err.status === 403 }; }
    }
    async function loadData(preset, currentBatch, accounts) {
        if (!resourceRead) return { estimate: null, available: false };
        try {
            const [profile, snapshot] = [await resourceRead.profile(), await resourceRead.snapshot()];
            return { estimate: intel.loadEstimate(preset, { profile, snapshot, accounts, currentBatch }), available: true };
        } catch (err) { return { estimate: null, available: false, needsGrant: err && err.status === 403 }; }
    }

    async function handle({ method, route, body }) {
        const input = body && typeof body === 'object' ? body : {};
        if (JSON.stringify(input).length > MAX_BODY) throw httpError(413, 'Too much data.');
        const s = load();

        if (route === 'state' && method === 'GET') {
            return { damaged, schedules: s.schedules, exclusions: s.exclusions, conflicts: intel.scheduleConflicts(s.schedules), coverage: intel.coverage(s.schedules), days: intel.DAYS, limits: { schedules: intel.MAX_SCHEDULES, exclusions: intel.MAX_EXCLUSIONS }, readOnly: 'Nothing here changes an account, a group or config.json.' };
        }
        if (method !== 'POST') throw httpError(405, 'Use POST.');

        if (route === 'schedule') {
            const id = input.id !== undefined ? String(input.id).slice(0, 16) : null;
            const existing = id ? s.schedules.findIndex((x) => x.id === id) : -1;
            if (id && existing < 0) throw httpError(404, 'No such schedule.');
            if (existing < 0 && s.schedules.length >= intel.MAX_SCHEDULES) throw httpError(400, 'At most ' + intel.MAX_SCHEDULES + ' schedules.');
            const clean = wrap(() => intel.cleanSchedule(input.schedule, id || 's' + s.nextId));
            if (existing >= 0) s.schedules[existing] = clean; else { s.schedules.push(clean); s.nextId++; }
            save();
            return { ok: true, schedule: clean, conflicts: intel.scheduleConflicts(s.schedules) };
        }
        if (route === 'schedule/delete') {
            const n = s.schedules.length; s.schedules = s.schedules.filter((x) => x.id !== String(input.id));
            if (s.schedules.length === n) throw httpError(404, 'No such schedule.');
            save(); return { ok: true };
        }
        if (route === 'schedules/at') return wrap(() => intel.activeAt(s.schedules, input.day, input.time));

        if (route === 'exclusion') {
            const id = input.id !== undefined ? String(input.id).slice(0, 16) : null;
            const existing = id ? s.exclusions.findIndex((x) => x.id === id) : -1;
            if (id && existing < 0) throw httpError(404, 'No such rule.');
            if (existing < 0 && s.exclusions.length >= intel.MAX_EXCLUSIONS) throw httpError(400, 'At most ' + intel.MAX_EXCLUSIONS + ' rules.');
            const clean = wrap(() => intel.cleanExclusion(input.rule, id || 'x' + s.nextId));
            if (existing >= 0) s.exclusions[existing] = clean; else { s.exclusions.push(clean); s.nextId++; }
            save(); return { ok: true, rule: clean };
        }
        if (route === 'exclusion/delete') {
            const n = s.exclusions.length; s.exclusions = s.exclusions.filter((x) => x.id !== String(input.id));
            if (s.exclusions.length === n) throw httpError(404, 'No such rule.');
            save(); return { ok: true };
        }
        if (route === 'exclusions/check') { const p = presetOf(input.preset); return { preset: p.name, findings: intel.exclusionReport(p, s.exclusions) }; }

        if (route === 'simulate') { const p = presetOf(input.preset); return wrap(() => ({ preset: p.name, simulation: assign.simulate(p.settings, { games: input.games }) })); }
        if (route === 'compare') { const a = presetOf(input.a); const b = presetOf(input.b); return wrap(() => intel.compare(a, b, input.games)); }

        if (route === 'load') {
            const p = presetOf(input.preset);
            const farm = await farmData();
            const data = await loadData(p, input.currentBatch, farm.items.length);
            return { preset: p.name, load: data.estimate, resourceReadAvailable: data.available, needsGrant: Boolean(data.needsGrant) };
        }
        if (route === 'recommend') {
            const p = presetOf(input.preset);
            const farm = await farmData();
            const data = await loadData(p, input.currentBatch, farm.items.length);
            const r = wrap(() => intel.recommend(p, { games: input.games, farm: farm.items, load: data.estimate, exclusions: s.exclusions }));
            return Object.assign({ preset: p.name, farmReadAvailable: farm.available, resourceReadAvailable: data.available }, r);
        }

        if (route === 'export') {
            // A document for manual approval. Not applied by anything.
            const p = presetOf(input.preset);
            const name = typeof input.group === 'string' ? input.group : null;
            const doc = { format: 'vsa-core-rotation-proposal', formatVersion: 1, createdAt: new Date(now()).toISOString(), preset: p, schedules: s.schedules.filter((x) => x.preset.name === p.name).map((x) => ({ name: x.name, days: x.days, from: x.from, to: x.to, target: x.target })), exclusionRules: s.exclusions.map((x) => ({ name: x.name, appids: x.appids })) };
            const text = JSON.stringify(doc, null, 2) + '\n';
            const out = { text, sha256: crypto.createHash('sha256').update(text).digest('hex'), status: 'proposal: not applied', note: 'Read it, then apply by hand. For account groups use the group document below with `vsa-idle groups import --file FILE` (the program shows the differences first; add --yes to write). Importing REPLACES the groups in config.json, so export the current ones first. Schedules are not applied by anything yet.' };
            if (name) { const g = wrap(() => assign.groupDocument(p, name)); out.groupDocument = g.text; out.dropped = g.dropped; }
            return out;
        }
        throw httpError(404, 'No such route.');
    }

    return { handle, stop() {} };
}

module.exports = { create };
