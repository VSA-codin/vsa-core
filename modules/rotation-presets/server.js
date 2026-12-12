/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Rotation Presets (with a time-window plan that applies nothing): a library of rotation and farming settings that you save, copy, import and export.
// It never changes config.json and has no access to accounts, tokens or the network (module.json: needs [], no network code here).
// You choose a preset, read the preview and the snippet, and paste it into config.json yourself; VSA Core stays the only owner of the file.

const crypto = require('crypto');
const path = require('path');
const { readJson, writeJson } = require('../_shared/store');
const { validatePreset, snippetOf, diff, parseImport, validateSettings, PresetError, SCHEMA_VERSION } = require('./schema');
const BUILTINS = require('./builtins');
const assign = require('./assign');
const pack = require('./pack');
const sched = require('./schedule');

const MAX_PRESETS = 100;
const MAX_BODY = 262144;
const MAX_ASSIGNMENTS = 200;

function httpError(status, message) { return Object.assign(new Error(message), { status }); }

function create({ moduleData = null, deps = {} } = {}) {
    if (!moduleData) throw new Error('this module needs its data folder (manifest "sandbox": { "data": true }).');
    const file = path.join(moduleData, 'presets.json');
    const now = deps.now || Date.now;
    const newId = deps.newId || (() => 'p-' + crypto.randomBytes(6).toString('hex'));

    let state = null;      // { presets: [], base: {} }
    let damaged = false;

    function load() {
        if (state) return state;
        const read = readJson(file, { version: 1, presets: [], base: {} });
        damaged = read.damaged;
        const v = read.value && typeof read.value === 'object' ? read.value : {};
        const presets = [];
        for (const p of Array.isArray(v.presets) ? v.presets.slice(0, MAX_PRESETS) : []) {
            try {
                if (typeof p.id !== 'string' || !/^p-[0-9a-f]{12}$/.test(p.id)) continue;
                const { id, createdAt, updatedAt, ...body } = p; // the stored record = the preset plus its bookkeeping
                presets.push(Object.assign({ id, createdAt: Number(createdAt) || 0, updatedAt: Number(updatedAt) || 0 }, validatePreset(body)));
            } catch (err) { if (!(err instanceof PresetError)) throw err; /* a damaged entry is dropped, the rest is kept */ }
        }
        let base = {};
        try { base = validateSettings(v.base && Object.keys(v.base).length ? v.base : { idle: { mode: 'all' } }); } catch (err) { base = {}; }
        const assignments = [];
        for (const a of Array.isArray(v.assignments) ? v.assignments.slice(0, MAX_ASSIGNMENTS) : []) {
            if (a && typeof a.presetId === 'string' && assign.parseTarget(a.target) && !assignments.some((x) => x.target === a.target)) assignments.push({ target: a.target, presetId: a.presetId });
        }
        const zone = sched.validZone(v.timeZone) ? v.timeZone : 'UTC';
        const schedule = [];
        for (const w of Array.isArray(v.schedule) ? v.schedule.slice(0, sched.MAX_WINDOWS) : []) {
            try { if (typeof w.id === 'string' && /^w-[0-9a-f]{8}$/.test(w.id)) schedule.push(Object.assign({ id: w.id }, sched.cleanWindow(w))); } catch (err) { if (!(err instanceof sched.ScheduleError)) throw err; /* a damaged window is dropped */ }
        }
        state = { presets, base, assignments, schedule, timeZone: zone };
        return state;
    }

    const save = () => writeJson(file, { version: 1, presets: state.presets, base: state.base, assignments: state.assignments, schedule: state.schedule, timeZone: state.timeZone });
    const view = (p) => ({ id: p.id, name: p.name, description: p.description, category: p.category, tags: p.tags, author: p.author, settings: p.settings, builtin: Boolean(p.builtin), createdAt: p.createdAt || null, updatedAt: p.updatedAt || null });
    const find = (id) => {
        if (typeof id !== 'string') throw httpError(400, 'Missing preset id.');
        const hit = load().presets.find((p) => p.id === id) || BUILTINS.find((p) => p.id === id);
        if (!hit) throw httpError(404, 'No such preset.');
        return hit;
    };
    const wrap = (fn) => { try { return fn(); } catch (err) { if (err instanceof PresetError || err instanceof sched.ScheduleError) throw httpError(400, err.message); throw err; } };
    const scheduleView = (s) => { const t = now(); const cur = sched.resolve(s.schedule, t, s.timeZone); const targets = [...new Set(s.schedule.map((w) => w.target))]; return { timeZone: s.timeZone, windows: s.schedule.map((w) => Object.assign({}, w, { text: sched.describe(w) })), overlaps: sched.overlaps(s.schedule), now: { local: cur.local, byTarget: cur.byTarget }, next: Object.fromEntries(targets.map((x) => [x, sched.nextChange(s.schedule, x, t, s.timeZone)])), note: 'This is a plan. Nothing is applied: this module cannot change configuration. When a window starts, import the preset for that target yourself (group document or snippet).' }; };

    function handle({ method, route, body }) {
        const input = body && typeof body === 'object' ? body : {};
        if (JSON.stringify(input).length > MAX_BODY * 2) throw httpError(413, 'Too much data.');
        const s = load();

        if (route === 'state' && method === 'GET') {
            return { schemaVersion: SCHEMA_VERSION, damaged, assignments: s.assignments, presets: s.presets.map(view), builtins: BUILTINS.map((p) => view(Object.assign({ builtin: true }, p))), base: s.base, limits: { presets: MAX_PRESETS } };
        }
        if (method !== 'POST') throw httpError(405, 'Use POST.');

        if (route === 'preset') {                                       // create or update
            const clean = wrap(() => validatePreset(input.preset));
            if (typeof input.id === 'string' && input.id) {
                const at = s.presets.findIndex((p) => p.id === input.id);
                if (at === -1) throw httpError(404, 'No such preset.');
                s.presets[at] = Object.assign({}, s.presets[at], clean, { updatedAt: now() });
                save();
                return view(s.presets[at]);
            }
            if (s.presets.length >= MAX_PRESETS) throw httpError(409, 'The library is full (' + MAX_PRESETS + ' presets). Delete one first.');
            const made = Object.assign({ id: newId(), createdAt: now(), updatedAt: now() }, clean);
            s.presets.push(made);
            save();
            return view(made);
        }

        if (route === 'preset/delete') {
            const at = s.presets.findIndex((p) => p.id === input.id);
            if (at === -1) throw httpError(404, 'No such preset.');
            const gone = s.presets[at].id;
            s.presets.splice(at, 1);
            s.assignments = s.assignments.filter((a) => a.presetId !== gone);
            s.schedule = s.schedule.filter((w) => w.presetId !== gone);
            save();
            return { ok: true };
        }

        if (route === 'preset/duplicate') {
            const src = find(input.id);
            if (s.presets.length >= MAX_PRESETS) throw httpError(409, 'The library is full (' + MAX_PRESETS + ' presets). Delete one first.');
            const copy = wrap(() => validatePreset({ name: (src.name + ' copy').slice(0, 60), description: src.description, category: src.category, tags: src.tags, author: src.author, settings: JSON.parse(JSON.stringify(src.settings)) }));
            const made = Object.assign({ id: newId(), createdAt: now(), updatedAt: now() }, copy);
            s.presets.push(made);
            save();
            return view(made);
        }

        if (route === 'base') {                                         // the settings you started from, for the preview of differences
            s.base = wrap(() => (input.settings && Object.keys(input.settings).length ? validateSettings(input.settings) : {}));
            save();
            return { base: s.base };
        }

        // ---- assignments (spec 23.4): which preset is meant for which group or account. Nothing is applied here. ----
        if (route === 'assign') {
            const t = assign.parseTarget(input.target);
            if (!t) throw httpError(400, 'target must be "group:NAME" (1 to 24 characters) or "account:" followed by the 16-character account id.');
            find(input.presetId);
            const at = s.assignments.findIndex((a) => a.target === input.target);
            if (at === -1 && s.assignments.length >= MAX_ASSIGNMENTS) throw httpError(409, 'There are ' + MAX_ASSIGNMENTS + ' assignments; remove some first.');
            if (at === -1) s.assignments.push({ target: input.target, presetId: input.presetId }); else s.assignments[at].presetId = input.presetId;
            save();
            return { assignments: s.assignments, conflicts: assign.conflicts(s.assignments, (id) => s.presets.find((p) => p.id === id) || BUILTINS.find((p) => p.id === id)) };
        }
        if (route === 'unassign') {
            const at = s.assignments.findIndex((a) => a.target === input.target);
            if (at === -1) throw httpError(404, 'No such assignment.');
            s.assignments.splice(at, 1); save();
            return { assignments: s.assignments };
        }
        if (route === 'assignments') {
            return { assignments: s.assignments, conflicts: assign.conflicts(s.assignments, (id) => s.presets.find((p) => p.id === id) || BUILTINS.find((p) => p.id === id)) };
        }
        // ---- time windows (spec 23.4): when each preset is MEANT to be in force. A plan and a preview; nothing is applied. ----
        if (route === 'schedule') return scheduleView(s);
        if (route === 'schedule/save') {
            const clean = wrap(() => sched.cleanWindow(input.window)); find(clean.presetId);
            if (typeof input.id === 'string' && input.id) {
                const at = s.schedule.findIndex((w) => w.id === input.id); if (at === -1) throw httpError(404, 'No such window.');
                s.schedule[at] = Object.assign({ id: input.id }, clean);
            } else {
                if (s.schedule.length >= sched.MAX_WINDOWS) throw httpError(409, 'There are ' + sched.MAX_WINDOWS + ' windows; remove some first.');
                s.schedule.push(Object.assign({ id: 'w-' + crypto.randomBytes(4).toString('hex') }, clean));
            }
            save(); return scheduleView(s);
        }
        if (route === 'schedule/delete') {
            const at = s.schedule.findIndex((w) => w.id === input.id); if (at === -1) throw httpError(404, 'No such window.');
            s.schedule.splice(at, 1); save(); return scheduleView(s);
        }
        if (route === 'schedule/zone') {
            if (!sched.validZone(input.timeZone)) throw httpError(400, 'Unknown time zone. Use a name such as Europe/Warsaw or UTC.');
            s.timeZone = input.timeZone; save(); return scheduleView(s);
        }
        if (route === 'schedule/at') {          // what would be meant at a moment you choose (ms since 1970), for checking a plan
            if (!Number.isFinite(input.at) || input.at < 0 || input.at > 4102444800000) throw httpError(400, 'at must be a time in milliseconds.');
            return sched.resolve(s.schedule, input.at, s.timeZone);
        }
        if (route === 'simulate') {
            const p = find(input.id);
            try { return assign.simulate(p.settings, { games: input.games }); } catch (err) { if (err instanceof RangeError) throw httpError(400, err.message); throw err; }
        }
        if (route === 'group-document') {          // a file for `vsa-idle groups import --file` (the program shows the differences first)
            const p = find(input.id);
            try { const r = assign.groupDocument(p, input.name); return { text: r.text, dropped: r.dropped, note: 'Save as a file and run: vsa-idle groups import --file FILE (add --yes to write). Importing REPLACES the groups in config.json, so export the current ones first.' }; } catch (err) { if (err instanceof RangeError) throw httpError(400, err.message); throw err; }
        }

        // ---- Community Preset Packs (spec 21.11): manual import only, nothing is downloaded or applied ----
        if (route === 'pack/inspect') {
            const r = wrap(() => pack.inspect(input.text, { coreVersion: input.coreVersion === undefined ? null : input.coreVersion }));
            return Object.assign(r, { items: r.items.map((it) => (it.ok ? { index: it.index, ok: true, name: it.preset.name, modifies: it.modifies, rows: diff(s.base, it.preset.settings) } : it)) });
        }
        if (route === 'pack/import') {
            const r = wrap(() => pack.inspect(input.text, {}));
            if (r.hashMatches === false) throw httpError(400, 'The hash in the file does not match its content; the file was changed or damaged.');
            if (!Array.isArray(input.accept) || !input.accept.length || input.accept.some((i) => !Number.isInteger(i))) throw httpError(400, 'Choose which presets to import (accept: list of numbers).');
            const room = MAX_PRESETS - s.presets.length;
            const chosen = [...new Set(input.accept)].map((i) => r.items.find((x) => x.index === i)).filter((x) => x && x.ok);
            if (!chosen.length) throw httpError(400, 'None of the chosen presets can be imported.');
            if (chosen.length > room) throw httpError(409, 'The library has room for ' + Math.max(0, room) + ' more presets.');
            const tag = ('pack:' + r.meta.name).slice(0, 24);
            chosen.forEach((x) => s.presets.push(Object.assign({ id: newId(), createdAt: now(), updatedAt: now() }, x.preset, { tags: [...new Set(x.preset.tags.concat([tag]))].slice(0, 8) })));
            save();
            return { imported: chosen.length, pack: r.meta.name, version: r.meta.version };
        }
        if (route === 'pack/export') {
            const ids = Array.isArray(input.ids) ? input.ids : null;
            if (!ids) throw httpError(400, 'Choose presets to put in the pack (ids).');
            const list = ids.map((id) => s.presets.find((p) => p.id === id));
            if (list.some((p) => !p)) throw httpError(404, 'No such preset.');
            return { text: wrap(() => pack.build(input.meta, list)), note: 'The file carries a SHA-256 of its content. Publish that hash where people can compare it; there is no signature.' };
        }

        if (route === 'diff') {
            const p = find(input.id);
            return { rows: diff(s.base, p.settings) };
        }

        if (route === 'snippet') {                                      // text to paste into config.json (nothing is written here)
            const p = find(input.id);
            return { text: wrap(() => snippetOf(p.settings)), rows: diff(s.base, p.settings), note: 'Merge this into the "idle" and "farm" parts of config.json yourself, then restart vsa-idle. This module does not touch config.json.' };
        }

        if (route === 'export') {                                       // a file of presets; only allowed fields, re-validated on the way out
            const list = input.id ? [find(input.id)] : s.presets;
            const out = list.map((p) => wrap(() => ({ schemaVersion: SCHEMA_VERSION, name: p.name, description: p.description, category: p.category, tags: p.tags, author: p.author, settings: validateSettings(p.settings) })));
            return { text: JSON.stringify(out.length === 1 && input.id ? out[0] : { schemaVersion: SCHEMA_VERSION, presets: out }, null, 2), count: out.length };
        }

        if (route === 'import') {                                       // untrusted text: validated, never executed; bad entries are reported and skipped
            const parsed = wrap(() => parseImport(input.text));
            const room = MAX_PRESETS - s.presets.length;
            const take = parsed.accepted.slice(0, Math.max(0, room));
            const rejected = parsed.rejected.slice();
            parsed.accepted.slice(take.length).forEach((p, i) => rejected.push({ n: take.length + i + 1, reason: 'the library is full (' + MAX_PRESETS + ' presets).' }));
            take.forEach((p) => s.presets.push(Object.assign({ id: newId(), createdAt: now(), updatedAt: now() }, p)));
            if (take.length) save();
            return { imported: take.length, rejected };
        }

        throw httpError(404, 'Unknown route.');
    }

    return { handle, stop() {} };
}

module.exports = { create };
