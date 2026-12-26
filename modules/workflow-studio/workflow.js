/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Workflow Studio (spec 22.5): local trigger / condition / action workflows, checked and SIMULATED here. A workflow is data, never code: the
// trigger is an event type of the Event Bus, a condition compares one field of the event, an action is one of a short allowlist whose only effect
// is inside this module's own folder (a notice text, a report entry, an annotation, a label, a prepared export waiting for your approval, a
// configuration proposal as text). There is no script, no shell, no download, no file access, no account change and no trading.
// Live delivery of Core events to a module does not exist yet, so a workflow is run only on a sample event you give or one made from the catalog:
// every run is recorded as "simulated".

const { plainText, cleanLabel } = require('../_shared/text');

const MAX_WORKFLOWS = 50;
const MAX_CONDITIONS = 6;
const MAX_ACTIONS = 4;
const DAY = 86400000;
const HOUR = 3600000;

// A copy of the Event Bus catalog (src/event-bus.js EVENT_TYPES): this module cannot read the program's code. A test keeps the two the same.
const EVENTS = Object.freeze({
    'account.status.changed': { scope: 'account', data: { from: 'token', to: 'token' } },
    'farm.progress.updated': { scope: 'account', data: { games: 'int', dropsLeft: 'int' } },
    'farm.read.failed': { scope: 'account', data: { kind: 'token' } },
    'resource.threshold.exceeded': { scope: 'global', data: { metric: 'token', level: 'token' } },
    'steam.game.metadata.updated': { scope: 'global', data: { appid: 'int' } },
    'steam.news.item.detected': { scope: 'global', data: { appid: 'int' } },
    'market.price.threshold.crossed': { scope: 'global', data: { appid: 'int', direction: 'token' } },
    'module.crashed': { scope: 'module', data: { moduleId: 'token' } },
    'module.permission.revoked': { scope: 'module', data: { moduleId: 'token', capability: 'token' } },
    'backup.verification.completed': { scope: 'global', data: { ok: 'bool' } }
});
const ACTIONS = Object.freeze({
    notify: { title: 'Local notice', needsApproval: false, params: ['text'] },
    report: { title: 'Add a report entry', needsApproval: false, params: ['title'] },
    annotate: { title: 'Add an annotation', needsApproval: false, params: ['text'] },
    label: { title: 'Save a label', needsApproval: false, params: ['label'] },
    export: { title: 'Prepare an export (waits for your approval)', needsApproval: true, params: ['name'] },
    proposal: { title: 'Prepare a configuration proposal (text only, nothing is applied)', needsApproval: false, params: ['text'] }
});
const OPS = Object.freeze(['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'in']);
const TEMPLATES = Object.freeze([
    { id: 'read-failed-note', title: 'A farm reading failed: annotate it', workflow: { name: 'Note a failed reading', trigger: { event: 'farm.read.failed' }, conditions: [], actions: [{ type: 'annotate', params: { text: 'Reading failed ({data.kind}) for {account}' } }], rateLimit: { maxPerHour: 6 } } },
    { id: 'memory-high-notice', title: 'Memory threshold exceeded: local notice', workflow: { name: 'Memory notice', trigger: { event: 'resource.threshold.exceeded' }, conditions: [{ field: 'data.metric', op: 'eq', value: 'memUsedPct' }], actions: [{ type: 'notify', params: { text: 'Threshold {data.metric} reached level {data.level}' } }], rateLimit: { maxPerHour: 2 } } },
    { id: 'backup-failed-proposal', title: 'A backup check failed: prepare a proposal', workflow: { name: 'Backup problem', trigger: { event: 'backup.verification.completed' }, conditions: [{ field: 'data.ok', op: 'eq', value: false }], actions: [{ type: 'notify', params: { text: 'The backup check failed' } }, { type: 'proposal', params: { text: 'Run: vsa-idle backup verify, then check the recovery drill' } }], rateLimit: { maxPerHour: 1 } } }
]);

class WorkflowError extends Error {}
const fail = (m) => { throw new WorkflowError(m); };

// ---- validation ------------------------------------------------------------------------------------------------------------------------
const FIELD = /^(account|source|scope|data\.[A-Za-z]{1,20})$/;
function fieldKind(event, field) {
    if (field === 'account' || field === 'source' || field === 'scope') return 'token';
    const key = field.slice(5); const kind = EVENTS[event].data[key];
    return kind === undefined ? null : kind;
}

function cleanCondition(c, event) {
    if (!c || typeof c !== 'object') fail('A condition must be an object.');
    if (typeof c.field !== 'string' || !FIELD.test(c.field)) fail('A condition field must be account, source, scope or data.<name>.');
    if (c.field === 'account' && EVENTS[event].scope !== 'account') fail('This event has no account.');
    const kind = fieldKind(event, c.field);
    if (kind === null) fail('"' + c.field + '" is not a field of ' + event + '. Fields: ' + Object.keys(EVENTS[event].data).map((k) => 'data.' + k).join(', ') + '.');
    if (!OPS.includes(c.op)) fail('The operator must be one of ' + OPS.join(', ') + '.');
    const conv = (v) => {
        if (kind === 'int') { if (!Number.isSafeInteger(v) || v < 0) fail('"' + c.field + '" is compared with a whole number.'); return v; }
        if (kind === 'bool') { if (typeof v !== 'boolean') fail('"' + c.field + '" is compared with true or false.'); return v; }
        if (typeof v !== 'string' || !/^[A-Za-z0-9._:\-]{1,64}$/.test(v)) fail('"' + c.field + '" is compared with a short token (letters, digits, . _ : -).');
        return v;
    };
    if (c.op === 'in') { if (!Array.isArray(c.value) || !c.value.length || c.value.length > 10) fail('"in" needs a list of 1 to 10 values.'); return { field: c.field, op: 'in', value: c.value.map(conv) }; }
    if (['gt', 'gte', 'lt', 'lte'].includes(c.op) && kind !== 'int') fail('Only whole-number fields can be compared with ' + c.op + '.');
    return { field: c.field, op: c.op, value: conv(c.value) };
}

const PLACEHOLDER = /\{(account|source|data\.[A-Za-z]{1,20})\}/g;
function cleanAction(a, event) {
    if (!a || typeof a !== 'object') fail('An action must be an object.');
    if (!Object.prototype.hasOwnProperty.call(ACTIONS, a.type)) fail('Unknown action "' + plainText(String(a.type), 20) + '". Allowed: ' + Object.keys(ACTIONS).join(', ') + '.');
    const def = ACTIONS[a.type]; const src = a.params && typeof a.params === 'object' ? a.params : {};
    for (const k of Object.keys(src)) if (!def.params.includes(k)) fail('The action "' + a.type + '" has no parameter "' + plainText(k, 20) + '".');
    const params = {};
    for (const k of def.params) {
        const raw = src[k]; if (typeof raw !== 'string' || !raw.trim()) fail('The action "' + a.type + '" needs "' + k + '".');
        const text = plainText(cleanLabel(raw, 240), 240);
        for (const m of text.matchAll(PLACEHOLDER)) { if (m[1] === 'account' && EVENTS[event].scope !== 'account') fail('This event has no account to put in the text.'); if (m[1].startsWith('data.') && !EVENTS[event].data[m[1].slice(5)]) fail('{' + m[1] + '} is not a field of ' + event + '.'); }
        if (/\{[^}]*\}/.test(text.replace(PLACEHOLDER, ''))) fail('Only {account}, {source} and {data.<field>} can be used in a text.');
        params[k] = text;
    }
    return { type: a.type, params };
}

function cleanWorkflow(input, existing, now) {
    const w = input && typeof input === 'object' ? input : fail('A workflow must be an object.');
    const name = plainText(cleanLabel(w.name, 60), 60); if (!name) fail('A workflow needs a name.');
    const event = w.trigger && w.trigger.event;
    if (typeof event !== 'string' || !Object.prototype.hasOwnProperty.call(EVENTS, event)) fail('The trigger must be one of: ' + Object.keys(EVENTS).join(', ') + '.');
    const conditions = Array.isArray(w.conditions) ? w.conditions : []; if (conditions.length > MAX_CONDITIONS) fail('At most ' + MAX_CONDITIONS + ' conditions.');
    const actions = Array.isArray(w.actions) ? w.actions : []; if (!actions.length) fail('A workflow needs at least one action.'); if (actions.length > MAX_ACTIONS) fail('At most ' + MAX_ACTIONS + ' actions.');
    const rl = w.rateLimit === undefined ? { maxPerHour: 6 } : w.rateLimit;
    if (!rl || !Number.isInteger(rl.maxPerHour) || rl.maxPerHour < 1 || rl.maxPerHour > 60) fail('The rate limit must be 1 to 60 runs an hour.');
    return { id: existing ? existing.id : null, name, enabled: w.enabled === undefined ? (existing ? existing.enabled : false) : w.enabled === true, trigger: { event }, conditions: conditions.map((c) => cleanCondition(c, event)), actions: actions.map((a) => cleanAction(a, event)), rateLimit: { maxPerHour: rl.maxPerHour }, createdAt: existing ? existing.createdAt : now, updatedAt: now };
}

// ---- running (simulated) -----------------------------------------------------------------------------------------------------------------
function sampleEvent(type, now, account = 'Account demo') {
    const def = EVENTS[type]; const data = {};
    for (const [k, kind] of Object.entries(def.data)) data[k] = kind === 'int' ? 1 : (kind === 'bool' ? false : 'sample');
    const e = { type, occurredAt: new Date(now).toISOString(), source: 'simulation', scope: def.scope, data };
    if (def.scope === 'account') e.account = account;
    return e;
}

function cleanEvent(e, now) {
    if (!e || typeof e !== 'object' || typeof e.type !== 'string' || !Object.prototype.hasOwnProperty.call(EVENTS, e.type)) fail('The event type is not known.');
    const def = EVENTS[e.type]; const data = {};
    const src = e.data && typeof e.data === 'object' ? e.data : {};
    for (const [k, kind] of Object.entries(def.data)) {
        if (!(k in src)) continue; const v = src[k];
        const ok = kind === 'int' ? Number.isSafeInteger(v) && v >= 0 : (kind === 'bool' ? typeof v === 'boolean' : typeof v === 'string' && /^[A-Za-z0-9._:\-]{1,64}$/.test(v));
        if (!ok) fail('The field data.' + k + ' of the event is not a valid ' + kind + '.');
        data[k] = v;
    }
    const out = { type: e.type, occurredAt: new Date(now).toISOString(), source: typeof e.source === 'string' && /^[a-z][a-z0-9-]{1,31}$/.test(e.source) ? e.source : 'simulation', scope: def.scope, data };
    if (def.scope === 'account') out.account = plainText(cleanLabel(e.account || 'Account demo', 40), 40);
    return out;
}

function pick(event, field) { if (field === 'account') return event.account; if (field === 'source') return event.source; if (field === 'scope') return event.scope; return event.data[field.slice(5)]; }
function test(cond, v) {
    if (v === undefined) return false;
    switch (cond.op) { case 'eq': return v === cond.value; case 'ne': return v !== cond.value; case 'gt': return v > cond.value; case 'gte': return v >= cond.value; case 'lt': return v < cond.value; case 'lte': return v <= cond.value; case 'in': return cond.value.includes(v); default: return false; }
}
const fill = (text, event) => text.replace(PLACEHOLDER, (m, f) => { const v = pick(event, f); return v === undefined ? '?' : String(v); });

// -> { matched, reasons[], planned[] }. Nothing happens here: it only says what would be done.
function evaluate(workflow, event) {
    if (event.type !== workflow.trigger.event) return { matched: false, reasons: ['the event is ' + event.type + ', the trigger is ' + workflow.trigger.event], planned: [] };
    const reasons = [];
    for (const c of workflow.conditions) if (!test(c, pick(event, c.field))) reasons.push(c.field + ' ' + c.op + ' ' + JSON.stringify(c.value) + ' is not true (' + JSON.stringify(pick(event, c.field)) + ')');
    if (reasons.length) return { matched: false, reasons, planned: [] };
    return { matched: true, reasons: [], planned: workflow.actions.map((a) => ({ type: a.type, needsApproval: ACTIONS[a.type].needsApproval, text: fill(a.params[Object.keys(a.params)[0]], event), params: Object.fromEntries(Object.entries(a.params).map(([k, v]) => [k, fill(v, event)])) })) };
}

// Runs in the last hour for the rate limit (from the history records of this workflow that actually matched).
function rateState(workflow, history, now) {
    const recent = history.filter((h) => h.workflowId === workflow.id && h.matched && !h.skipped && !h.rateLimited && h.t > now - HOUR).length;
    return { recent, allowed: recent < workflow.rateLimit.maxPerHour, max: workflow.rateLimit.maxPerHour };
}

function allowedEvents() { return Object.entries(EVENTS).map(([type, d]) => ({ type, scope: d.scope, fields: Object.entries(d.data).map(([k, kind]) => ({ field: 'data.' + k, kind })) })); }

module.exports = { MAX_WORKFLOWS, EVENTS, ACTIONS, OPS, TEMPLATES, WorkflowError, cleanWorkflow, cleanEvent, sampleEvent, evaluate, rateState, allowedEvents, DAY, HOUR };
