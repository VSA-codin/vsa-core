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
const nc = require('../src/notification-center');
const { createEventBus } = require('../src/event-bus');
const { createBroker } = require('../src/notification-broker');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-nc-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const fresh = () => fs.mkdtempSync(path.join(tmp, 'd-'));

function make(over = {}) {
    const clock = over.clock || { t: 1_800_000_000_000, min: 12 * 60 };
    const sent = [];
    const channels = { any: () => true, send: async (kind, text) => { sent.push({ kind, text }); return { sent: ['ntfy'], skipped: [] }; }, history: () => [], status: () => [] };
    const broker = over.noBroker ? null : createBroker({ channels, now: () => clock.t });
    const dir = over.dir || fresh();
    const c = nc.createNotificationCenter({ dir, broker, now: () => clock.t, localMinutes: () => clock.min });
    return { c, clock, sent, dir };
}
const base = { source: 'farm-insights', kind: 'stalled', category: 'farm', text: 'Account a***b has not changed for 30 hours.' };

test('posts are validated: ids, category, priority, secrets, text length, prototype names', async () => {
    const { c } = make();
    for (const bad of [{ source: 'X' }, { kind: 'constructor' }, { category: 'nope' }, { priority: 'urgent' }, { text: '' }, { text: 'token: abcdef' }, { account: 'x\u0001' }, { key: 'a b' }]) {
        const r = await c.post(Object.assign({}, base, bad));
        assert.strictEqual(r.ok, false, JSON.stringify(bad));
    }
    const long = await c.post(Object.assign({}, base, { text: 'word '.repeat(400) }));
    assert.strictEqual(long.entry.text.length, 300);
    const html = await c.post(Object.assign({}, base, { kind: 'markup', text: '<b>hi</b> <script>x</script>' }));
    assert.ok(!/[<>]/.test(html.entry.text));
});

test('the same source, kind, account and key inside the window raise a counter; priority only goes up', async () => {
    const { c, clock } = make();
    const a = await c.post(Object.assign({}, base, { key: 'k1' }));
    clock.t += 60000;
    const b = await c.post(Object.assign({}, base, { key: 'k1', priority: 'high' }));
    assert.strictEqual(b.deduped, true); assert.strictEqual(b.entry.count, 2); assert.strictEqual(b.entry.priority, 'high'); assert.strictEqual(a.entry.id, b.entry.id);
    assert.strictEqual((await c.post(Object.assign({}, base, { key: 'k2' }))).deduped, false);
    clock.t += 2 * 3600000;
    assert.strictEqual((await c.post(Object.assign({}, base, { key: 'k1' }))).deduped, false, 'outside the window it is a new line');
    assert.strictEqual(c.list().length, 3);
});

test('outward delivery: off by default level, high only, quiet hours, mutes, no channel, and never a second mechanism', async () => {
    const m = make();
    const { c, clock, sent } = m;
    assert.strictEqual((await c.post(Object.assign({}, base, { key: 'a', priority: 'normal' }))).entry.outward, 'below-threshold');
    const hi = await c.post(Object.assign({}, base, { key: 'b', priority: 'high' }));
    assert.strictEqual(hi.entry.outward, 'sent'); assert.strictEqual(sent.length, 1); assert.match(sent[0].text, /^\[farm-insights\]/); assert.strictEqual(sent[0].kind, 'farm');
    c.setSettings({ quiet: { from: '22:00', to: '07:00' } });
    clock.min = 23 * 60;
    assert.strictEqual((await c.post(Object.assign({}, base, { key: 'c', priority: 'high' }))).entry.outward, 'quiet');
    c.setSettings({ quiet: { from: '22:00', to: '07:00', allowHigh: true } });
    assert.strictEqual((await c.post(Object.assign({}, base, { key: 'd', priority: 'high' }))).entry.outward, 'sent');
    clock.min = 12 * 60;
    c.setSettings({ mutes: [{ source: 'farm-insights', until: clock.t + 1000 }] });
    assert.strictEqual((await c.post(Object.assign({}, base, { key: 'e', priority: 'high' }))).entry.outward, 'muted');
    clock.t += 5000;
    assert.strictEqual((await c.post(Object.assign({}, base, { key: 'f', priority: 'high' }))).entry.outward, 'sent', 'a mute with until ends');
    c.setSettings({ deliverFrom: 'never' });
    assert.strictEqual((await c.post(Object.assign({}, base, { key: 'g', priority: 'high' }))).entry.outward, 'off');
    const n = make({ noBroker: true });
    assert.strictEqual((await n.c.post(Object.assign({}, base, { priority: 'high' }))).entry.outward, 'no-channel');
    assert.strictEqual(nc.inQuiet({ from: '09:00', to: '17:00' }, 12 * 60), true);
    assert.strictEqual(nc.inQuiet({ from: '09:00', to: '17:00' }, 18 * 60), false);
});

test('settings are validated, filters and search work, read/remove/clear, and it survives a restart', async () => {
    const { c, dir, clock } = make();
    for (const bad of [{ nope: 1 }, { deliverFrom: 'x' }, { dedupeMinutes: 0 }, { quiet: { from: '25:00', to: '01:00' } }, { quiet: { from: '10:00', to: '10:00' } }, { mutes: [{}] }, { mutes: [{ source: 'constructor' }] }, { mutes: Array(31).fill({ source: 'abc' }) }]) assert.throws(() => c.setSettings(bad), RangeError, JSON.stringify(bad));
    await c.post(Object.assign({}, base, { key: '1', account: 'ab***d' }));
    await c.post({ source: 'core', kind: 'backup-verified', category: 'system', priority: 'low', text: 'The backup check passed.' });
    assert.strictEqual(c.list({ category: 'system' }).length, 1);
    assert.strictEqual(c.list({ q: 'AB***D' }).length, 1);
    assert.strictEqual(c.list({ priority: 'low' }).length, 1);
    assert.throws(() => c.list({ category: 'x' }), RangeError); assert.throws(() => c.list({ limit: 0 }), RangeError);
    const id = c.list()[0].id;
    assert.strictEqual(c.markRead(id), 1); assert.strictEqual(c.list({ unread: true }).length, 1);
    assert.throws(() => c.markRead('nope'), RangeError);
    const again = nc.createNotificationCenter({ dir, now: () => clock.t });
    assert.strictEqual(again.list().length, 2); assert.strictEqual(again.status().unread, 1);
    again.remove(id); assert.strictEqual(again.list().length, 1);
    assert.strictEqual(again.clear(), 1);
    // damaged content is dropped, the rest kept
    fs.writeFileSync(path.join(dir, nc.FILE), JSON.stringify({ version: 1, settings: { deliverFrom: 'bad' }, entries: [{ id: 'x', t: 1 }, { id: 'ok1', t: 5, source: 'core', kind: 'kk', priority: 'low', category: 'system', text: 'fine' }] }));
    const d = nc.createNotificationCenter({ dir, now: () => 1 });
    assert.strictEqual(d.list().length, 1); assert.strictEqual(d.status().damaged, true);
    // the cap
    const big = make();
    for (let i = 0; i < 230; i++) await big.c.post(Object.assign({}, base, { key: 'k' + i, priority: 'low' }));
    assert.strictEqual(big.c.status().entries, 200);
});

test('event bus events become inbox lines from fixed templates; a throwing center does not reach the publisher', async () => {
    const { c } = make();
    const bus = createEventBus();
    const off = nc.attachToEventBus(c, bus);
    bus.publish('module.crashed', { source: 'core', data: { moduleId: 'stats-studio' } });
    bus.publish('account.status.changed', { source: 'core', account: 'ab***d', data: { from: 'online', to: 'reconnecting' } });
    await new Promise((r) => setImmediate(r));
    const lines = c.list();
    assert.strictEqual(lines.length, 2);
    assert.ok(lines.some((l) => l.priority === 'high' && /stats-studio/.test(l.text)));
    assert.ok(lines.some((l) => l.category === 'account' && l.account === 'ab***d'));
    off();
    bus.publish('module.crashed', { source: 'core', data: { moduleId: 'other' } });
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(c.list().length, 2, 'unsubscribed');
    const boom = { post: () => { throw new Error('boom'); } };
    const bus2 = createEventBus(); nc.attachToEventBus(boom, bus2);
    assert.doesNotThrow(() => bus2.publish('module.crashed', { source: 'core', data: { moduleId: 'x' } }));
});
