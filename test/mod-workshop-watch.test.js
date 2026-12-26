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
const { create } = require('../modules/workshop-watch/server');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-ws-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const T0 = Date.parse('2026-12-05T12:00:00Z');
function harness(dir = fs.mkdtempSync(path.join(tmp, 'd-')), clock = { t: T0 }) {
    const mod = create({ moduleData: dir, deps: { now: () => clock.t } });
    return { mod, dir, clock, post: (route, body) => mod.handle({ method: 'POST', route, body }), get: (route) => mod.handle({ method: 'GET', route }) };
}

test('an item is a title and an AppID; nothing is known until you enter it; the Workshop id must be numeric (no link is built)', async () => {
    const h = harness(); const r = await h.post('save', { appid: 10, title: 'Cool map <b>', workshopId: '12345' });
    assert.strictEqual(r.item.title, 'Cool map'); assert.strictEqual(r.item.last, null); assert.strictEqual(r.item.stale, null); assert.strictEqual(r.item.workshopId, '12345'); assert.ok(!('link' in r.item));
    for (const bad of [{ appid: 0, title: 'x' }, { appid: 1, title: '' }, { appid: 1, title: 'x', workshopId: 'abc' }, { appid: 1, title: 'x', workshopId: '12 34' }]) await assert.rejects(h.post('save', bad), (e) => e.status === 400, JSON.stringify(bad));
    await assert.rejects(h.post('save', { appid: 11, title: 'dup', workshopId: '12345' }), (e) => e.status === 409);
    assert.strictEqual((await h.post('save', { id: r.item.id, title: 'Renamed', workshopId: null })).item.workshopId, null);
});

test('changes are found only between fields you entered both times', async () => {
    const h = harness(); const id = (await h.post('save', { appid: 10, title: 'M' })).item.id;
    await h.post('observe', { id, observation: { seenOn: '2026-11-01', updatedOn: '2026-10-20', version: '1.0', subscribers: 100 } });
    assert.deepStrictEqual((await h.get('state')).items[0].changes, []);
    const r = await h.post('observe', { id, observation: { seenOn: '2026-12-01', updatedOn: '2026-11-25', version: '1.1', subscribers: 90 } });
    assert.deepStrictEqual(r.item.changes.map((c) => [c.field, c.from, c.to]), [['updatedOn', '2026-10-20', '2026-11-25'], ['version', '1.0', '1.1'], ['subscribers', 100, 90]]);
    assert.strictEqual(r.item.changes[2].delta, -10);
    const r2 = await h.post('observe', { id, observation: { seenOn: '2026-12-02', note: 'only a note' } }); assert.deepStrictEqual(r2.item.changes, [], 'nothing to compare, nothing claimed');
});

test('observations are validated: real dates, not in the wrong order, not updated after being seen, something entered', async () => {
    const h = harness(); const id = (await h.post('save', { appid: 10, title: 'M' })).item.id;
    await h.post('observe', { id, observation: { seenOn: '2026-12-01', subscribers: 5 } });
    for (const o of [{ seenOn: '2026-11-30', subscribers: 1 }, { seenOn: '2026-12-02', updatedOn: '2026-12-03' }, { seenOn: '2026-13-01', subscribers: 1 }, { seenOn: '2026-12-02' }, { seenOn: '2026-12-02', subscribers: -1 }, { seenOn: '2026-12-02', subscribers: 1.5 }, 'x'])
        await assert.rejects(h.post('observe', { id, observation: o }), (e) => e.status === 400, JSON.stringify(o));
    assert.strictEqual((await h.post('history', { id })).observations.length, 1);
});

test('stale marker after 30 days; cap of observations; CSV defuses formulas; restart keeps data; delete', async () => {
    const clock = { t: T0 }; const h = harness(undefined, clock); const id = (await h.post('save', { appid: 10, title: '=HYPERLINK("x")' })).item.id;
    await h.post('observe', { id, observation: { seenOn: '2026-10-01', subscribers: 1 } }); assert.strictEqual((await h.get('state')).items[0].stale, true);
    await h.post('observe', { id, observation: { seenOn: '2026-12-04', subscribers: 2 } }); assert.strictEqual((await h.get('state')).items[0].stale, false);
    for (let i = 0; i < 65; i++) await h.post('observe', { id, observation: { seenOn: '2026-12-05', subscribers: 10 + i } });
    assert.strictEqual((await h.post('history', { id })).observations.length, 60);
    assert.ok((await h.post('export', {})).text.includes("'=HYPERLINK"));
    const again = harness(h.dir, clock); assert.strictEqual((await again.get('state')).items[0].observations, 60);
    await again.post('delete', { id }); assert.strictEqual((await again.get('state')).items.length, 0);
    await assert.rejects(again.post('delete', { id }), (e) => e.status === 404); await assert.rejects(again.post('nope', {}), (e) => e.status === 404);
});
