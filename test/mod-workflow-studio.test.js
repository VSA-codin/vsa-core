/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { create } = require('../modules/workflow-studio/server');
const W = require('../modules/workflow-studio/workflow');
const { EVENT_TYPES } = require('../src/event-bus');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-wf-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const T0 = Date.parse('2026-12-05T12:00:00Z');
function harness(clock = { t: T0 }, dir = fs.mkdtempSync(path.join(tmp, 'd-'))) {
    const mod = create({ moduleData: dir, deps: { now: () => clock.t } });
    return { mod, dir, clock, post: (route, body) => mod.handle({ method: 'POST', route, body }), get: (route) => mod.handle({ method: 'GET', route }) };
}
const wf = (over = {}) => Object.assign({ name: 'N', trigger: { event: 'resource.threshold.exceeded' }, conditions: [{ field: 'data.metric', op: 'eq', value: 'memUsedPct' }], actions: [{ type: 'notify', params: { text: 'High {data.metric}' } }], rateLimit: { maxPerHour: 2 } }, over);

test('the copy of the Event Bus catalog in this module matches the program\'s (a new event type fails here until it is copied)', () => {
    assert.deepStrictEqual(Object.keys(W.EVENTS).sort(), Object.keys(EVENT_TYPES).sort());
    for (const [type, def] of Object.entries(EVENT_TYPES)) { assert.strictEqual(W.EVENTS[type].scope, def.scope, type); assert.deepStrictEqual(W.EVENTS[type].data, def.data, type); }
});

test('a workflow is checked: trigger, fields, operators, values, texts and the allowlist of actions', async () => {
    const h = harness();
    assert.ok((await h.post('validate', { workflow: wf() })).ok);
    const bad = (over, re) => assert.rejects(h.post('validate', { workflow: wf(over) }), re);
    await bad({ name: '' }, /needs a name/);
    await bad({ trigger: { event: 'nope' } }, /trigger must be/);
    await bad({ conditions: [{ field: 'data.zzz', op: 'eq', value: 'a' }] }, /not a field/);
    await bad({ conditions: [{ field: 'account', op: 'eq', value: 'a' }] }, /no account/);
    await bad({ conditions: [{ field: 'data.metric', op: 'gt', value: 'a' }] }, /whole-number/);
    await bad({ conditions: [{ field: 'data.metric', op: 'like', value: 'a' }] }, /operator/);
    await bad({ conditions: [{ field: 'data.metric', op: 'eq', value: 'a b!' }] }, /short token/);
    await bad({ conditions: [{ field: 'x;y', op: 'eq', value: 'a' }] }, /condition field/);
    await bad({ conditions: Array.from({ length: 7 }, () => ({ field: 'source', op: 'eq', value: 'a' })) }, /At most 6/);
    await bad({ actions: [] }, /at least one action/);
    await bad({ actions: [{ type: 'shell', params: { text: 'rm -rf' } }] }, /Unknown action "shell"/);
    await bad({ actions: [{ type: 'eval', params: { code: '1' } }] }, /Unknown action/);
    await bad({ actions: [{ type: 'notify', params: { text: 'x', cmd: 'y' } }] }, /no parameter "cmd"/);
    await bad({ actions: [{ type: 'notify', params: {} }] }, /needs "text"/);
    await bad({ actions: [{ type: 'notify', params: { text: '{data.nothing}' } }] }, /not a field/);
    await bad({ actions: [{ type: 'notify', params: { text: '{process.env.HOME}' } }] }, /Only \{account\}/);
    await bad({ actions: [{ type: 'notify', params: { text: '{account}' } }] }, /no account/);
    await bad({ rateLimit: { maxPerHour: 0 } }, /1 to 60/);
    const out = await h.post('validate', { workflow: wf({ actions: [{ type: 'notify', params: { text: '<b>hi</b><script>x()</script>' } }] }) });
    assert.strictEqual(out.workflow.actions[0].params.text, 'hi');
    assert.deepStrictEqual(Object.keys(W.ACTIONS).sort(), ['annotate', 'export', 'label', 'notify', 'proposal', 'report']);
});

test('a new workflow starts switched off; simulation says what would happen and why not; nothing real is touched', async () => {
    const h = harness();
    const { workflow } = await h.post('save', { workflow: wf({ enabled: true }) });
    assert.strictEqual(workflow.enabled, false);
    const hit = await h.post('simulate', { id: workflow.id, event: { type: 'resource.threshold.exceeded', data: { metric: 'memUsedPct', level: 'high' } } });
    assert.strictEqual(hit.matched, true); assert.strictEqual(hit.planned[0].text, 'High memUsedPct'); assert.strictEqual(hit.entry.mode, 'simulated');
    const miss = await h.post('simulate', { id: workflow.id, event: { type: 'resource.threshold.exceeded', data: { metric: 'cpuPct', level: 'high' } } });
    assert.strictEqual(miss.matched, false); assert.match(miss.reasons[0], /data.metric eq/);
    const other = await h.post('simulate', { id: workflow.id, event: { type: 'module.crashed', data: { moduleId: 'x' } } });
    assert.strictEqual(other.matched, false);
    await assert.rejects(h.post('simulate', { id: workflow.id, event: { type: 'module.crashed', data: { moduleId: 'bad value!' } } }), /not a valid token/);
    await assert.rejects(h.post('simulate', { id: 'w99' }), /No such workflow/);
    assert.deepStrictEqual((await h.post('outbox', {})).items, [], 'a plain simulation records nothing');
});

test('recorded runs respect "switched off" and the hourly limit; effects land only in the outbox of this module', async () => {
    const h = harness();
    const { workflow } = await h.post('save', { workflow: wf() });
    const ev = { type: 'resource.threshold.exceeded', data: { metric: 'memUsedPct', level: 'high' } };
    const off = await h.post('simulate', { id: workflow.id, event: ev, record: true });
    assert.match(off.entry.skipped, /switched off/); assert.strictEqual((await h.post('outbox', {})).items.length, 0);
    await h.post('enable', { id: workflow.id, enabled: true });
    await h.post('simulate', { id: workflow.id, event: ev, record: true }); await h.post('simulate', { id: workflow.id, event: ev, record: true });
    const third = await h.post('simulate', { id: workflow.id, event: ev, record: true });
    assert.strictEqual(third.entry.rateLimited, true);
    const box = (await h.post('outbox', {})).items;
    assert.strictEqual(box.length, 2); assert.ok(box.every((b) => b.simulated === true));
    h.clock.t += 61 * 60000;
    const later = await h.post('simulate', { id: workflow.id, event: ev, record: true });
    assert.strictEqual(later.entry.rateLimited, false);
    assert.strictEqual((await h.post('runs', { id: workflow.id })).runs.length, 5);
});

test('an export waits for approval, can be decided once, and approving it exports nothing', async () => {
    const h = harness();
    const { workflow } = await h.post('save', { workflow: wf({ actions: [{ type: 'export', params: { name: 'daily' } }] }) });
    await h.post('enable', { id: workflow.id, enabled: true });
    await h.post('simulate', { id: workflow.id, record: true, event: { type: 'resource.threshold.exceeded', data: { metric: 'memUsedPct', level: 'x' } } });
    const item = (await h.post('outbox', {})).items[0];
    assert.strictEqual(item.status, 'waiting-for-approval'); assert.strictEqual(item.decided, false);
    await assert.rejects(h.post('outbox/decide', { ref: item.ref, decision: 'maybe' }), /approved/);
    await h.post('outbox/decide', { ref: item.ref, decision: 'approved' });
    await assert.rejects(h.post('outbox/decide', { ref: item.ref, decision: 'approved' }), /already decided/);
    const all = (await h.post('outbox', {})).items;
    assert.ok(all.some((x) => x.status === 'approved' && /nothing was exported/.test(x.note)));
    await assert.rejects(h.post('outbox/decide', { ref: 'x', decision: 'approved' }), /No such export/);
});

test('templates validate, save keeps ids, delete works, damaged file is moved aside, data survives a restart', async () => {
    const h = harness();
    const st = await h.get('state');
    for (const t of st.templates) await h.post('validate', { workflow: t.workflow });
    const a = (await h.post('save', { workflow: (await h.post('template', { id: st.templates[0].id })).workflow })).workflow;
    const b = (await h.post('save', { workflow: Object.assign({}, a, { name: 'Renamed' }) })).workflow;
    assert.strictEqual(a.id, b.id); assert.strictEqual((await h.get('state')).workflows.length, 1);
    const again = harness(h.clock, h.dir); assert.strictEqual((await again.get('state')).workflows[0].name, 'Renamed');
    await again.post('delete', { id: a.id }); await assert.rejects(again.post('delete', { id: a.id }), /No such workflow/);
    const dir = fs.mkdtempSync(path.join(tmp, 'bad-')); fs.writeFileSync(path.join(dir, 'workflows.json'), '{x');
    assert.strictEqual((await harness({ t: T0 }, dir).get('state')).damaged, true);
    for (let i = 0; i < W.MAX_WORKFLOWS - 1; i++) await h.post('save', { workflow: wf({ name: 'w' + i }) });
    await assert.rejects(h.post('save', { workflow: wf() }), /At most 50/);
});

test('no way to run code, reach a file, a process or the network from this module', () => {
    const dir = path.join(__dirname, '..', 'modules', 'workflow-studio');
    const m = JSON.parse(fs.readFileSync(path.join(dir, 'module.json'), 'utf8'));
    assert.deepStrictEqual(m.needs, []); assert.strictEqual(m.network, undefined);
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
        const src = fs.readFileSync(path.join(dir, f), 'utf8').replace(/\/\/.*$/gm, '');
        assert.ok(!/\b(eval|new Function|child_process|fetch|https?\.request|net\.connect|vm\.run|XMLHttpRequest|WebSocket|require\('fs'\))\b/.test(src), f);
    }
});
