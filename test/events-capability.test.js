/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { buildCapabilities, COMMUNITY_CAPABILITIES } = require('../src/capabilities');
const { createEventBus } = require('../src/event-bus');
const { createGovernor } = require('../src/resource-governor');

function caps(opts = {}) {
    const bus = createEventBus(); const clock = { t: 1000000 };
    const build = buildCapabilities({ idlers: [], store: null, events: bus, now: () => clock.t, salt: 'a'.repeat(64) });
    return { bus, clock, own: build({ id: opts.id || 'steam-news-watch' }).events, community: build({ id: 'x-mod', community: true }) };
}

test('a module may publish only the three public event types, under its own id, with declared fields only', () => {
    const { bus, own } = caps();
    const r = own.publish('steam.news.item.detected', { appid: 440, text: 'free text is dropped', steamLoginSecure: 'x' }); assert.match(r.eventId, /^[0-9a-f]{16}$/);
    const e = bus.recent({})[0]; assert.deepStrictEqual([e.type, e.source, e.data], ['steam.news.item.detected', 'steam-news-watch', { appid: 440 }]);
    for (const t of ['account.status.changed', 'farm.progress.updated', 'resource.threshold.exceeded', 'module.crashed', 'backup.verification.completed', 'nope']) assert.throws(() => own.publish(t, {}), (err) => err.status === 403, t);
    assert.throws(() => own.publish('steam.news.item.detected', { appid: 'x' }), /not a valid int/);
});

test('at most 30 events a minute per module; the window moves on', () => {
    const { own, clock } = caps();
    for (let i = 0; i < 30; i++) own.publish('steam.game.metadata.updated', { appid: i });
    assert.throws(() => own.publish('steam.game.metadata.updated', { appid: 99 }), (err) => err.status === 429);
    clock.t += 61000; assert.ok(own.publish('steam.game.metadata.updated', { appid: 99 }).eventId);
});

test('reading shows public events only, newest last, with no account or local data', () => {
    const { bus, own } = caps();
    bus.publish('farm.progress.updated', { source: 'idler', account: 'Account 1', data: { games: 1, dropsLeft: 5 } });
    own.publish('market.price.threshold.crossed', { appid: 5, direction: 'below' }); own.publish('steam.news.item.detected', { appid: 6 });
    const r = own.recent({}); assert.deepStrictEqual(r.map((x) => x.type), ['market.price.threshold.crossed', 'steam.news.item.detected']); assert.ok(r.every((x) => !('account' in x)));
    assert.strictEqual(own.recent({ type: 'steam.news.item.detected' }).length, 1); assert.throws(() => own.recent({ type: 'farm.progress.updated' }), (err) => err.status === 403);
    assert.strictEqual(own.recent({ limit: 1 }).length, 1); assert.strictEqual(own.recent({ limit: 9999 }).length, 2);
});

test('no bus: the capability answers 503; a module from outside never holds it', () => {
    const none = buildCapabilities({ idlers: [], store: null, salt: 'a'.repeat(64) })({ id: 'm-one' }).events;
    assert.throws(() => none.publish('steam.news.item.detected', { appid: 1 }), (e) => e.status === 503); assert.throws(() => none.recent({}), (e) => e.status === 503);
    assert.ok(!COMMUNITY_CAPABILITIES.includes('events')); assert.strictEqual(caps().community.events, undefined);
});

test('the resource governor reports a pause to its sink with a metric name and a level only, and a failing sink does not stop it', () => {
    const seen = []; let mem = 10;
    const g = createGovernor({ read: () => ({ memory: { usedPercent: mem }, load: [0, 0, 0], cpus: 2, disk: null }), now: () => Date.now() });
    g.setEventSink((x) => { seen.push(x); throw new Error('boom'); });
    g.sample(); assert.deepStrictEqual(seen, []); mem = 99; g.sample(); assert.deepStrictEqual(seen, [{ metric: 'memory', level: 'pause' }]); assert.strictEqual(g.status().paused, true);
});
