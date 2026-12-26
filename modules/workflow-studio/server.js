/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Workflow Studio (spec 22.5): define, check and simulate local workflows. No capability, no network code, no way to run a script or reach a file
// or an account. Actions only write inside this module's own folder. Core events are not delivered to modules yet, so every run is a simulation.

const path = require('path');
const { readJson, writeJson, createJsonl } = require('../_shared/store');
const W = require('./workflow');

const httpError = (status, message) => Object.assign(new Error(message), { status });
const MAX_BODY = 100000;
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

function create({ moduleData = null, deps = {} } = {}) {
    if (!moduleData) throw new Error('this module needs its data folder (manifest "sandbox": { "data": true }).');
    const now = deps.now || Date.now;
    const file = path.join(moduleData, 'workflows.json');
    const runs = createJsonl(path.join(moduleData, 'runs.jsonl'), { maxBytes: 1024 * 1024, retentionMs: 90 * W.DAY, now });
    const outbox = createJsonl(path.join(moduleData, 'outbox.jsonl'), { maxBytes: 1024 * 1024, retentionMs: 180 * W.DAY, now });
    let state = null; let damaged = false;

    function load() {
        if (state) return state;
        const r = readJson(file, null); damaged = r.damaged;
        state = { nextId: 1, workflows: [] };
        const v = isObj(r.value) ? r.value : {};
        if (Number.isInteger(v.nextId) && v.nextId > 0) state.nextId = v.nextId;
        for (const w of Array.isArray(v.workflows) ? v.workflows.slice(0, W.MAX_WORKFLOWS) : []) {
            try { const c = W.cleanWorkflow(w, { id: String(w.id), createdAt: Number.isFinite(w.createdAt) ? w.createdAt : now(), enabled: false }, Number.isFinite(w.updatedAt) ? w.updatedAt : now()); c.id = String(w.id).slice(0, 12); c.enabled = w.enabled === true; state.workflows.push(c); } catch (e) { damaged = true; }
        }
        return state;
    }
    const save = () => writeJson(file, state);
    const wrap = (fn) => { try { return fn(); } catch (err) { if (err instanceof W.WorkflowError) throw httpError(400, err.message); throw err; } };
    const find = (id) => { const w = state.workflows.find((x) => x.id === String(id)); if (!w) throw httpError(404, 'No such workflow.'); return w; };
    const notes = ['A workflow is data, not code: no script, no shell, no download, no file access, no account change, no trading.', 'Events from Core are not delivered to modules yet, so every run here is a SIMULATION on a sample event. Nothing is applied to your accounts or configuration.', 'Actions that write only write into this module\'s own folder. An export waits in the outbox until you approve it.'];

    // What a run records and, for a real (simulated) match, the effects inside this module's folder.
    function runOn(w, event, { record = true } = {}) {
        const result = W.evaluate(w, event);
        const rate = W.rateState(w, runs.readAll().records, now());
        const t = now();
        const entry = { t, workflowId: w.id, name: w.name, event: event.type, matched: result.matched, mode: 'simulated', rateLimited: false, planned: result.planned.map((p) => p.type) };
        if (result.matched && !w.enabled) { entry.skipped = 'the workflow is switched off'; }
        else if (result.matched && !rate.allowed) { entry.rateLimited = true; }
        else if (result.matched && record) {
            for (const p of result.planned) outbox.append({ t, workflowId: w.id, type: p.type, params: p.params, status: p.needsApproval ? 'waiting-for-approval' : 'simulated', simulated: true });
        }
        if (record) runs.append(entry);
        return Object.assign({}, result, { rate, entry });
    }

    async function handle({ method, route, body }) {
        const input = isObj(body) ? body : {};
        if (JSON.stringify(input).length > MAX_BODY) throw httpError(413, 'Too much data.');
        load();
        if (route === 'state' && method === 'GET') return { damaged, workflows: state.workflows.map((w) => Object.assign({}, w, { rate: W.rateState(w, runs.readAll().records, now()) })), events: W.allowedEvents(), actions: Object.entries(W.ACTIONS).map(([type, a]) => ({ type, title: a.title, params: a.params, needsApproval: a.needsApproval })), operators: W.OPS, templates: W.TEMPLATES, limits: { workflows: W.MAX_WORKFLOWS }, notes };
        if (method !== 'POST') throw httpError(405, 'Use POST.');

        if (route === 'validate') return wrap(() => { const c = W.cleanWorkflow(input.workflow, null, now()); return { ok: true, workflow: c }; });
        if (route === 'save') return wrap(() => {
            const existing = input.workflow && input.workflow.id ? find(input.workflow.id) : null;
            if (!existing && state.workflows.length >= W.MAX_WORKFLOWS) throw httpError(400, 'At most ' + W.MAX_WORKFLOWS + ' workflows.');
            const c = W.cleanWorkflow(Object.assign({}, input.workflow, existing ? {} : { enabled: false }), existing, now());
            if (existing) { c.id = existing.id; state.workflows[state.workflows.indexOf(existing)] = c; } else { c.id = 'w' + state.nextId++; state.workflows.push(c); }
            save(); return { workflow: c };
        });
        if (route === 'enable') { const w = find(input.id); w.enabled = input.enabled === true; w.updatedAt = now(); save(); return { workflow: w }; }
        if (route === 'delete') { const w = find(input.id); state.workflows.splice(state.workflows.indexOf(w), 1); save(); return { ok: true }; }
        if (route === 'simulate') return wrap(() => {
            const w = find(input.id);
            const event = input.event ? W.cleanEvent(input.event, now()) : W.sampleEvent(w.trigger.event, now());
            return runOn(w, event, { record: input.record === true });
        });
        if (route === 'runs') { const { records } = runs.readAll(); return { runs: records.filter((r) => !input.id || r.workflowId === input.id).slice(-200), note: 'Every run is a simulation on a sample or a typed event.' }; }
        if (route === 'outbox') { const { records } = outbox.readAll(); return { items: records.slice(-200).map((r) => Object.assign({}, r, r.status === 'waiting-for-approval' ? { ref: r.t + ':' + r.workflowId, decided: records.some((x) => x.decisionFor === r.t + ':' + r.workflowId) } : {})), note: 'What simulated runs prepared. Nothing in here was sent or applied. An export stays "waiting-for-approval" until you decide.' }; }
        if (route === 'outbox/decide') {
            const { records } = outbox.readAll();
            const item = records.find((r) => r.type === 'export' && r.status === 'waiting-for-approval' && (r.t + ':' + r.workflowId) === String(input.ref));
            if (!item) throw httpError(404, 'No such export waiting for approval.');
            if (!['approved', 'rejected'].includes(input.decision)) throw httpError(400, 'The decision must be "approved" or "rejected".');
            if (records.some((r) => r.decisionFor === input.ref)) throw httpError(400, 'This one was already decided.');
            outbox.append({ t: now(), workflowId: item.workflowId, type: 'export', decisionFor: input.ref, status: input.decision, simulated: true, note: input.decision === 'approved' ? 'Approved. No data source is connected to workflows yet, so nothing was exported.' : 'Rejected.' });
            return { ok: true };
        }
        if (route === 'template') { const tpl = W.TEMPLATES.find((t) => t.id === input.id); if (!tpl) throw httpError(404, 'No such template.'); return { workflow: tpl.workflow }; }
        throw httpError(404, 'Unknown route.');
    }
    return { handle, stop() {} };
}

module.exports = { create };
