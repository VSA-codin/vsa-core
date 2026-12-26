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
const { create } = require('../modules/integration-bridge/server');
const B = require('../modules/integration-bridge/bridge');
const { EVENT_TYPES } = require('../src/event-bus');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-br-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const T0 = Date.parse('2026-12-05T12:00:00Z');
function harness(clock = { t: T0 }, dir = fs.mkdtempSync(path.join(tmp, 'd-'))) {
    const mod = create({ moduleData: dir, deps: { now: () => clock.t } });
    return { mod, dir, clock, post: (route, body) => mod.handle({ method: 'POST', route, body }), get: (route) => mod.handle({ method: 'GET', route }) };
}
async function setup(h, kind = 'outgoing', events = ['farm.progress.updated']) {
    const id = (await h.post('save', { name: 'Hook', kind, events, destination: 'my script' })).integration.id; const secret = (await h.post('secret/rotate', { id, confirm: true })).secret; return { id, secret };
}

test('the event list in the bridge is the same as the one in Core (a copy on purpose)', () => { assert.deepStrictEqual(JSON.parse(JSON.stringify(B.EVENTS)), JSON.parse(JSON.stringify(EVENT_TYPES))); });

test('integrations start switched off; enabling needs a secret, an event and confirmation; the secret is shown once and never stored in the clear in the state or history', async () => {
    const h = harness(); const id = (await h.post('save', { name: 'A', kind: 'outgoing', events: ['farm.progress.updated'] })).integration.id;
    assert.strictEqual((await h.get('state')).integrations[0].enabled, false);
    await assert.rejects(h.post('enable', { id, confirm: true }), /secret first/); await assert.rejects(h.post('secret/rotate', { id }), (e) => e.status === 400);
    const { secret } = await h.post('secret/rotate', { id, confirm: true }); assert.match(secret, /^[a-f0-9]{64}$/);
    await assert.rejects(h.post('enable', { id }), (e) => e.status === 400); await h.post('enable', { id, confirm: true });
    const dump = JSON.stringify(await h.get('state')) + JSON.stringify(await h.post('history', {})) + fs.readFileSync(path.join(h.dir, 'bridge.json'), 'utf8') + fs.readFileSync(path.join(h.dir, 'history.json'), 'utf8');
    assert.ok(!dump.includes(secret));
    assert.strictEqual((await h.post('enable', { id, enabled: false })).integration.enabled, false);
    const e2 = await h.post('save', { name: 'Empty', kind: 'incoming', events: [] }); await h.post('secret/rotate', { id: e2.integration.id, confirm: true }); await assert.rejects(h.post('enable', { id: e2.integration.id, confirm: true }), /at least one event/);
});

test('a payload holds only the declared fields with the right types; free text and unknown events are refused', async () => {
    const h = harness(); const { id } = await setup(h);
    const p = await h.post('preview', { id, event: 'farm.progress.updated', data: { games: 3, dropsLeft: 12, steamLoginSecure: 'abc', extra: 'x' } });
    assert.deepStrictEqual(JSON.parse(p.body).data, { games: 3, dropsLeft: 12 }); assert.match(p.note, /Not sent/);
    for (const data of [{ games: -1, dropsLeft: 1 }, { games: 1 }, { games: '1', dropsLeft: 1 }, { games: 1.5, dropsLeft: 1 }, 'x']) await assert.rejects(h.post('preview', { id, event: 'farm.progress.updated', data }), (e) => e.status === 400);
    await assert.rejects(h.post('preview', { id, event: 'farm.read.failed', data: { kind: 'x' } }), /not set up for this event/);
    await assert.rejects(h.post('save', { name: 'x', kind: 'outgoing', events: ['no.such'] }), /Unknown event/);
    assert.throws(() => B.buildPayload('farm.read.failed', { kind: 'has space <b>' }, T0), /plain word/);
});

test('the signature covers timestamp, nonce and body; the secret is not in the message; queueing says plainly that nothing was sent', async () => {
    const h = harness(); const { id, secret } = await setup(h);
    const p = await h.post('preview', { id, event: 'farm.progress.updated', data: { games: 1, dropsLeft: 2 } });
    assert.ok(!JSON.stringify(p).includes(secret));
    assert.strictEqual(p.headers['x-vsa-signature'], B.sign(secret, p.headers['x-vsa-timestamp'], p.headers['x-vsa-nonce'], p.body));
    await assert.rejects(h.post('queue', { id, event: 'farm.progress.updated', data: { games: 1, dropsLeft: 2 } }), /switched off/);
    await h.post('enable', { id, confirm: true });
    const q = await h.post('queue', { id, event: 'farm.progress.updated', data: { games: 1, dropsLeft: 2 } }); assert.strictEqual(q.status, 'not-sent');
    assert.strictEqual((await h.post('history', {})).history[0].status, 'not-sent'); assert.strictEqual((await h.get('state')).deliveryAvailable, false);
});

test('verification: good message passes once; replay, old timestamp, wrong secret, edited body, bad nonce and out-of-scope event are refused', async () => {
    const h = harness(); const { id, secret } = await setup(h, 'incoming', ['steam.news.item.detected']); await h.post('enable', { id, confirm: true });
    const msg = (o = {}) => { const body = o.body || JSON.stringify({ event: 'steam.news.item.detected', data: { appid: 5 } }); const e = B.envelope(o.secret || secret, JSON.parse(body), o.at || T0, o.nonce); return { id, body, timestamp: e.headers['x-vsa-timestamp'], nonce: e.headers['x-vsa-nonce'], signature: e.headers['x-vsa-signature'] }; };
    const good = msg(); assert.strictEqual((await h.post('verify', good)).ok, true);
    assert.deepStrictEqual(await h.post('verify', good), { ok: false, reason: 'This message was already seen (replay).' });
    assert.match((await h.post('verify', msg({ at: T0 - 6 * 60000 }))).reason, /window/);
    assert.match((await h.post('verify', msg({ secret: B.newSecret() }))).reason, /does not match/);
    const tampered = Object.assign(msg(), { body: JSON.stringify({ event: 'steam.news.item.detected', data: { appid: 6 } }) }); assert.match((await h.post('verify', tampered)).reason, /does not match/);
    assert.match((await h.post('verify', Object.assign(msg(), { nonce: 'zz' }))).reason, /nonce/);
    const other = msg({ body: JSON.stringify({ event: 'farm.read.failed', data: { kind: 'x' } }) }); assert.match((await h.post('verify', other)).reason, /scope/);
    assert.strictEqual((await h.post('verify', other)).ok, false, 'an out-of-scope message does not use up its nonce for a later in-scope one, and is still refused');
    const restarted = harness({ t: T0 }, h.dir); assert.match((await restarted.post('verify', good)).reason, /replay/, 'seen nonces survive a restart');
    await h.post('secret/rotate', { id, confirm: true }); assert.match((await h.post('verify', msg())).reason, /does not match/, 'a rotated secret ends the old one');
});

test('limits, kinds and deletion: kind cannot change, only incoming verifies, only outgoing builds, delete removes the secret', async () => {
    const h = harness(); const out = await setup(h); const inc = await setup(h, 'incoming', ['farm.progress.updated']);
    await assert.rejects(h.post('save', { id: out.id, kind: 'incoming' }), /cannot be changed/);
    await assert.rejects(h.post('verify', { id: out.id }), (e) => e.status === 400); await assert.rejects(h.post('preview', { id: inc.id, event: 'farm.progress.updated', data: { games: 1, dropsLeft: 1 } }), /Only outgoing/);
    await assert.rejects(h.post('delete', { id: out.id }), (e) => e.status === 400); await h.post('delete', { id: out.id, confirm: true });
    assert.ok(!fs.readFileSync(path.join(h.dir, 'secrets.json'), 'utf8').includes(out.secret));
    for (let i = 0; i < B.MAX_INTEGRATIONS; i++) { try { await h.post('save', { name: 'n' + i, kind: 'outgoing', events: [] }); } catch (e) { assert.match(e.message, /At most/); break; } }
    await assert.rejects(h.post('nope', {}), (e) => e.status === 404);
});

test('delivery: with the deliver capability a queued message goes to the owner-named destination; every other case says plainly it was not sent', async () => {
    const sent = [];
    const deliver = { list: () => [{ name: 'news-hook', events: ['farm.progress.updated'] }, { name: 'other-hook', events: ['steam.news.item.detected'] }], send: async (name, env) => { sent.push({ name, env }); return { status: 204, ok: true }; } };
    const dir = fs.mkdtempSync(path.join(tmp, 'dl-'));
    const mod = create({ moduleData: dir, deliver, deps: { now: () => T0 } });
    const post = (route, body) => mod.handle({ method: 'POST', route, body });
    const mk = async (destination) => { const id = (await post('save', { name: 'H' + destination, kind: 'outgoing', events: ['farm.progress.updated'], destination })).integration.id; await post('secret/rotate', { id, confirm: true }); await post('enable', { id, confirm: true }); return id; };
    const data = { games: 1, dropsLeft: 2 };
    const ok = await post('queue', { id: await mk('news-hook'), event: 'farm.progress.updated', data });
    assert.strictEqual(ok.status, 'sent'); assert.strictEqual(sent.length, 1); assert.strictEqual(sent[0].name, 'news-hook');
    assert.deepStrictEqual(Object.keys(sent[0].env).sort(), ['body', 'headers']);
    const wrongEvent = await post('queue', { id: await mk('other-hook'), event: 'farm.progress.updated', data });
    assert.strictEqual(wrongEvent.status, 'not-sent'); assert.match(wrongEvent.reason, /not allowed to receive/);
    const missing = await post('queue', { id: await mk('ghost-hook'), event: 'farm.progress.updated', data });
    assert.strictEqual(missing.status, 'not-sent'); assert.match(missing.reason, /no destination called/);
    assert.strictEqual(sent.length, 1);
    assert.strictEqual((await mod.handle({ method: 'GET', route: 'state' })).deliveryAvailable, true);
});

test('delivery: a refusal from the broker is reported as failed, without the address and without throwing', async () => {
    const deliver = { list: () => [{ name: 'news-hook', events: ['farm.progress.updated'] }], send: async () => { throw Object.assign(new Error('Strict Offline is on: nothing is sent.'), { status: 503 }); } };
    const mod = create({ moduleData: fs.mkdtempSync(path.join(tmp, 'dl-')), deliver, deps: { now: () => T0 } });
    const post = (route, body) => mod.handle({ method: 'POST', route, body });
    const id = (await post('save', { name: 'H', kind: 'outgoing', events: ['farm.progress.updated'], destination: 'news-hook' })).integration.id; await post('secret/rotate', { id, confirm: true }); await post('enable', { id, confirm: true });
    const r = await post('queue', { id, event: 'farm.progress.updated', data: { games: 1, dropsLeft: 2 } });
    assert.strictEqual(r.status, 'failed'); assert.match(r.reason, /Strict Offline/);
});
