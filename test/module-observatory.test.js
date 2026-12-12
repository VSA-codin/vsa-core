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
const obs = require('../src/module-observatory');
const { createEventBus } = require('../src/event-bus');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-obs-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const row = (over = {}) => Object.assign({ id: 'stats-studio', title: 'Stats', version: '1.0.0', source: 'bundled', enabled: true, running: true, restartNeeded: false, hash: 'a'.repeat(16), approved: null, verdict: 'ok', blocks: 0, warnings: 0, needs: ['statsRead'], granted: ['statsRead'], network: null }, over);

test('the manifest history records first sight and each change, and not an unchanged restart', () => {
    const dir = fs.mkdtempSync(path.join(tmp, 'd-'));
    let t = 1000;
    const o = obs.createObservatory({ dir, now: () => t });
    assert.strictEqual(o.record([row()]), true);
    assert.strictEqual(o.record([row()]), false);
    t = 2000; assert.strictEqual(o.record([row({ granted: ['statsRead', 'farmRead'], hash: 'b'.repeat(16) })]), true);
    t = 3000; o.record([row({ granted: ['statsRead', 'farmRead'], hash: 'b'.repeat(16), network: { hosts: ['example.test'] } })]);
    const again = obs.createObservatory({ dir, now: () => 9000 });
    const v = again.view([row({ granted: ['statsRead', 'farmRead'], hash: 'b'.repeat(16), network: { hosts: ['example.test'] } })]).modules[0];
    assert.deepStrictEqual(v.manifestHistory.map((h) => h.what), [['hosts'], ['hash', 'granted'], ['first-seen']]);
    assert.deepStrictEqual(v.declaredHosts, ['example.test']);
    assert.strictEqual(v.cpu, null); assert.strictEqual(v.memory, null);
});

test('crashes and withdrawn permissions come from the bus; unmeasured things are said to be unmeasured; the static check is not called proof', () => {
    const o = obs.createObservatory({ now: () => 5 });
    const bus = createEventBus();
    obs.attachToEventBus(o, bus);
    bus.publish('module.crashed', { source: 'core', data: { moduleId: 'stats-studio' } });
    bus.publish('module.crashed', { source: 'core', data: { moduleId: 'stats-studio' } });
    bus.publish('module.permission.revoked', { source: 'core', data: { moduleId: 'stats-studio', capability: 'statsRead' } });
    const view = o.view([row(), row({ id: 'other-one' }), row({ id: 'constructor' })]);
    const m = view.modules[0];
    assert.strictEqual(m.sinceStart.crashes, 2); assert.strictEqual(m.sinceStart.permissionsWithdrawn[0].capability, 'statsRead');
    assert.strictEqual(view.modules[1].sinceStart.crashes, 0);
    assert.strictEqual(view.modules[2].sinceStart.crashes, 0, 'a prototype name is not a module with counters');
    for (const k of ['cpu', 'memory', 'connectionsActuallyMade', 'lastConsentTime']) assert.ok(view.notMeasured.includes(k));
    assert.match(view.note, /not a proof/);
    o.onEvent({ type: 'module.crashed', data: { moduleId: '../x' } });           // a hostile id is ignored
    assert.strictEqual(o.view([row({ id: '../x' })]).modules[0].sinceStart.crashes, 0);
});

test('a damaged history file is reported and does not stop the view; limits hold', () => {
    const dir = fs.mkdtempSync(path.join(tmp, 'd-'));
    fs.writeFileSync(path.join(dir, obs.FILE), '{ not json');
    const o = obs.createObservatory({ dir, now: () => 1 });
    assert.strictEqual(o.view([row()]).damaged, true);
    let t = 1;
    const p = obs.createObservatory({ dir: fs.mkdtempSync(path.join(tmp, 'd-')), now: () => t++ });
    for (let i = 0; i < 30; i++) p.record([row({ version: '1.0.' + i })]);
    assert.strictEqual(p.view([row({ version: '1.0.29' })]).modules[0].manifestHistory.length, 20);
});
