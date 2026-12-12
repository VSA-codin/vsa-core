/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createEventBus, EVENT_TYPES, PER_MINUTE } = require('../src/event-bus');
const prov = require('../src/provenance');

test('an event has id, schema version, time, source, scope and privacy class', () => {
    const bus = createEventBus({ now: () => 1700000000000, idFn: () => 'abc' });
    const e = bus.publish('account.status.changed', { source: 'idler', account: 'ab***cd', data: { from: 'online', to: 'blocked' } });
    assert.deepStrictEqual(e, { eventId: 'abc', schemaVersion: 1, type: 'account.status.changed', occurredAt: '2023-11-14T22:13:20.000Z', source: 'idler', scope: 'account', privacy: 'local', data: { from: 'online', to: 'blocked' }, account: 'ab***cd' });
    assert.ok(Object.isFrozen(e) && Object.isFrozen(e.data));
});

test('unknown types, wrong scope, bad source and free text are refused', () => {
    const bus = createEventBus();
    assert.throws(() => bus.publish('made.up', { source: 'x1' }), /unknown/);
    assert.throws(() => bus.publish('module.crashed', { source: 'host', scope: 'global', data: { moduleId: 'a1' } }), /scope/);
    assert.throws(() => bus.publish('module.crashed', { source: 'Bad Source', data: { moduleId: 'a1' } }), /source/);
    assert.throws(() => bus.publish('module.crashed', { source: 'host', data: { moduleId: 'has spaces and text' } }), /moduleId/);
    assert.throws(() => bus.publish('module.crashed', { source: 'host', data: { moduleId: 'A'.repeat(50) + 'B'.repeat(20) } }), /moduleId/);
    assert.throws(() => bus.publish('account.status.changed', { source: 'idler', data: { from: 'a', to: 'b' } }), /masked account/);
    assert.strictEqual(bus.stats().published, 0);
});

test('extra keys are dropped and nothing outside the whitelist reaches a listener', () => {
    const bus = createEventBus();
    const seen = [];
    bus.subscribe(null, (e) => seen.push(e));
    bus.publish('steam.news.item.detected', { source: 'news', data: { appid: 730, title: 'free text', cookie: 'x' } });
    assert.deepStrictEqual(seen[0].data, { appid: 730 });
});

test('secret-looking values are refused', () => {
    const bus = createEventBus();
    assert.throws(() => bus.publish('farm.read.failed', { source: 'idler', account: 'a', data: { kind: 'eyJhbGciOiJIUzI1NiJ9abc' } }), /kind/);
    assert.throws(() => bus.publish('farm.read.failed', { source: 'idler', account: 'a', data: { kind: 'x'.repeat(41) } }), /kind/);
});

test('subscribe filters by type and privacy; unsubscribe works; a throwing listener does not break others', () => {
    const bus = createEventBus();
    const a = []; const b = []; const c = [];
    const off = bus.subscribe(['steam.news.item.detected'], (e) => a.push(e.type));
    bus.subscribe(null, () => { throw new Error('boom'); });
    bus.subscribe(null, (e) => b.push(e.type), { privacy: ['public'] });
    bus.subscribe(['backup.verification.completed'], (e) => c.push(e.data.ok));
    bus.publish('steam.news.item.detected', { source: 'news', data: { appid: 1 } });
    bus.publish('backup.verification.completed', { source: 'backup', data: { ok: true } });
    assert.deepStrictEqual(a, ['steam.news.item.detected']);
    assert.deepStrictEqual(b, ['steam.news.item.detected']);
    assert.deepStrictEqual(c, [true]);
    assert.strictEqual(bus.stats().listenerErrors, 2);
    off();
    bus.publish('steam.news.item.detected', { source: 'news', data: { appid: 2 } });
    assert.strictEqual(a.length, 1);
    assert.throws(() => bus.subscribe(['nope'], () => {}), /unknown/);
    assert.throws(() => bus.subscribe([], () => {}), /unknown/);
});

test('rate limit per type, a new minute resets it, history is bounded', () => {
    let t = 0;
    const bus = createEventBus({ now: () => t });
    let delivered = 0;
    for (let i = 0; i < PER_MINUTE + 10; i++) if (bus.publish('steam.game.metadata.updated', { source: 'meta', data: { appid: i } })) delivered++;
    assert.strictEqual(delivered, PER_MINUTE);
    assert.strictEqual(bus.stats().rateLimited, 10);
    t = 61000;
    assert.ok(bus.publish('steam.game.metadata.updated', { source: 'meta', data: { appid: 1 } }));
    assert.ok(bus.recent({ limit: 1000 }).length <= 200);
});

test('every declared event type has a scope, a privacy class and a data whitelist of known kinds', () => {
    for (const [type, def] of Object.entries(EVENT_TYPES)) {
        assert.ok(['global', 'account', 'module'].includes(def.scope), type);
        assert.ok(['public', 'local'].includes(def.privacy), type);
        for (const kind of Object.values(def.data)) assert.ok(['token', 'int', 'bool'].includes(kind), type);
    }
    assert.strictEqual(Object.keys(EVENT_TYPES).length, 10);
});

test('provenance: valid record, statuses, stale after the deadline, bad records are errors', () => {
    const now = Date.parse('2026-12-04T10:00:00Z');
    const rec = prov.make({ source: 'steam.store.appdetails', parserVersion: '1.0.0', status: 'verified', now, ttlMs: 3600000, region: 'PL', currency: 'PLN' });
    assert.strictEqual(prov.validate(rec).ok, true);
    assert.strictEqual(prov.effectiveStatus(rec, now + 1000), 'verified');
    assert.strictEqual(prov.effectiveStatus(rec, now + 3600001), 'stale');
    assert.strictEqual(prov.effectiveStatus({ ...rec, status: 'error' }, now + 9e9), 'error');
    assert.strictEqual(prov.effectiveStatus({ ...rec, status: 'not-verified' }, now + 9e9), 'not-verified');
    assert.strictEqual(prov.effectiveStatus({ source: 'x' }), 'error');
    assert.strictEqual(prov.ageSeconds(rec, now + 90000), 90);
    assert.strictEqual(prov.ageSeconds(null), null);
    assert.deepStrictEqual(prov.STATUSES, ['verified', 'partial', 'stale', 'unavailable', 'not-verified', 'error']);
    for (const bad of [{ ...rec, status: 'ok' }, { ...rec, fetchedAt: 'yesterday' }, { ...rec, staleAfter: '2020-01-01T00:00:00Z' }, { ...rec, parserVersion: 'v1' }, { ...rec, extra: 1 }, { ...rec, region: 'POL' }, { ...rec, currency: 'pln' }, { ...rec, schemaVersion: 2 }]) {
        assert.strictEqual(prov.validate(bad).ok, false, JSON.stringify(bad));
    }
    assert.throws(() => prov.make({ source: 'a', parserVersion: '1.0.0', status: 'verified', ttlMs: 0 }), /ttlMs/);
});
