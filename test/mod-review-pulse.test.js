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
const { create } = require('../modules/review-pulse/server');
const P = require('../modules/review-pulse/pulse');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-pulse-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const T0 = Date.parse('2026-12-05T12:00:00Z');
// INVENTED fixture in the documented shape (not a recorded Steam answer).
const answer = ({ pos = 80, neg = 20, recentUp = 10, recentN = 10, extra = {} } = {}) => JSON.stringify({ success: 1, query_summary: { num_reviews: recentN, review_score_desc: 'Very Positive', total_positive: pos, total_negative: neg, total_reviews: pos + neg },
    reviews: Array.from({ length: recentN }, (_, i) => ({ recommendationid: '9' + i, author: { steamid: '76561198000000000', playtime_forever: 600, playtime_at_review: 120 }, language: 'english', review: 'Text <b>' + i + '</b>', timestamp_created: 1790000000 + i, voted_up: i < recentUp, votes_up: i })) , cursor: '*' , ...extra });
function harness(clock = { t: T0 }, { reply = answer(), withNetwork = true, dir = fs.mkdtempSync(path.join(tmp, 'd-')) } = {}) {
    const calls = []; const state = { reply };
    const fetcher = { get: async (endpoint, params) => { calls.push([endpoint, params]); if (state.reply instanceof Error) throw state.reply; return { status: 200, body: state.reply }; }, blockedUntil: () => 0 };
    const mod = create({ moduleData: dir, deps: Object.assign({ now: () => clock.t }, withNetwork ? { fetcher } : {}) });
    return { mod, dir, calls, state, clock, post: (route, body) => mod.handle({ method: 'POST', route, body }), get: (route) => mod.handle({ method: 'GET', route }) };
}

test('adding a game fetches nothing; counts are "not known" until Refresh; one request, one endpoint, fixed parameters', async () => {
    const h = harness(); await h.post('add', { appid: 10, name: 'G' });
    assert.strictEqual(h.calls.length, 0); assert.strictEqual((await h.get('state')).games[0].latest, null);
    await assert.rejects(h.post('add', { appid: 10 }), (e) => e.status === 409);
    for (const bad of [0, 'x', -3, 1.5]) await assert.rejects(h.post('add', { appid: bad }), (e) => e.status === 400);
    await assert.rejects(h.post('add', { appid: 11, language: 'klingon' }), (e) => e.status === 400);
    const r = await h.post('refresh', { appid: 10 });
    assert.deepStrictEqual(h.calls, [['store.reviews', { appid: 10, language: 'all', filter: 'recent', num_per_page: 20 }]]);
    assert.deepStrictEqual([r.game.latest.positive, r.game.latest.negative, r.game.latest.total, r.game.latest.positivePct, r.game.latest.label], [80, 20, 100, 80, 'Very Positive']);
});

test('no author id, name or profile data is kept; review text is plain; only hours at review stays', async () => {
    const h = harness(); await h.post('add', { appid: 10 }); await h.post('refresh', { appid: 10 });
    const stored = fs.readFileSync(path.join(h.dir, 'pulse.json'), 'utf8');
    assert.ok(!/76561198|steamid|recommendationid|author/i.test(stored), stored.slice(0, 300));
    const g = await h.post('game', { appid: 10 }); assert.strictEqual(g.reviews[0].hours, 2); assert.ok(!g.reviews[0].text.includes('<b>'));
});

test('a drop notice appears only with enough newest reviews and a big gap, and says it does not give a reason', async () => {
    const h = harness(); await h.post('add', { appid: 10 });
    h.state.reply = answer({ pos: 900, neg: 100, recentUp: 2, recentN: 10 }); const r = await h.post('refresh', { appid: 10 });
    assert.strictEqual(r.game.notice.recentPct, 20); assert.match(r.game.notice.note, /does not say why/);
    h.state.reply = answer({ pos: 900, neg: 100, recentUp: 2, recentN: 5 }); assert.strictEqual((await h.post('refresh', { appid: 10 })).game.notice, null, 'five reviews are too few');
    h.state.reply = answer({ pos: 900, neg: 100, recentUp: 8, recentN: 10 }); assert.strictEqual((await h.post('refresh', { appid: 10 })).game.notice, null);
    h.state.reply = answer({ pos: 0, neg: 0, recentN: 0 }); const z = await h.post('refresh', { appid: 10 }); assert.strictEqual(z.game.latest.positivePct, null, 'no reviews: the share is not known, not 0');
});

test('change between refreshes, history cap, CSV export, restart', async () => {
    const clock = { t: T0 }; const h = harness(clock); await h.post('add', { appid: 10, name: '=SUM(1)' });
    await h.post('refresh', { appid: 10 }); clock.t += 86400000; h.state.reply = answer({ pos: 90, neg: 60 });
    const r = await h.post('refresh', { appid: 10 }); assert.deepStrictEqual([r.game.change.newReviews, r.game.change.pctChange], [50, -20]);
    assert.ok((await h.post('export', {})).text.includes("'=SUM(1)"));
    for (let i = 0; i < 125; i++) await h.post('refresh', { appid: 10 });
    assert.strictEqual((await h.post('game', { appid: 10 })).snapshots.length, P.MAX_SNAPSHOTS);
    const again = harness(clock, { dir: h.dir }); assert.strictEqual((await again.get('state')).games[0].snapshots, P.MAX_SNAPSHOTS);
});

test('failures: no network capability, a broker error, an unreadable answer; a failed refresh keeps the old data', async () => {
    const off = harness({ t: T0 }, { withNetwork: false }); await off.post('add', { appid: 10 });
    await assert.rejects(off.post('refresh', { appid: 10 }), (e) => e.status === 503); assert.strictEqual((await off.get('state')).networkGranted, false);
    const h = harness(); await h.post('add', { appid: 10 }); await h.post('refresh', { appid: 10 });
    h.state.reply = Object.assign(new Error('Too Many Requests'), { status: 429 }); await assert.rejects(h.post('refresh', { appid: 10 }), (e) => e.status === 429);
    for (const bad of ['not json', '{}', JSON.stringify({ query_summary: { total_positive: -1, total_negative: 2 } }), JSON.stringify({ query_summary: {} })]) { h.state.reply = bad; await assert.rejects(h.post('refresh', { appid: 10 }), (e) => e.status === 502, bad); }
    assert.strictEqual((await h.post('game', { appid: 10 })).snapshots.length, 1);
    await assert.rejects(h.post('refresh', { appid: 99 }), (e) => e.status === 404); await h.post('remove', { appid: 10 }); assert.strictEqual((await h.get('state')).games.length, 0);
    await assert.rejects(h.post('nope', {}), (e) => e.status === 404);
});

test('24.5: the reading carries a provenance record that Core\'s own validator accepts; the parser is "not-verified" (invented fixtures), and old data reads as stale only when it was verified', async () => {
    const prov = require('../src/provenance'); const sp = require('../modules/_shared/provenance');
    const h = harness(); await h.post('add', { appid: 10 }); assert.strictEqual((await h.get('state')).games[0].provenance, null);
    await h.post('refresh', { appid: 10 }); const rec = (await h.get('state')).games[0].provenance;
    assert.strictEqual(prov.validate(rec).ok, true, JSON.stringify(prov.validate(rec))); assert.deepStrictEqual([rec.source, rec.status], ['store.reviews', 'not-verified']);
    assert.strictEqual(sp.effective(rec, Date.parse(rec.staleAfter) + 1), 'not-verified'); assert.strictEqual(sp.effective(Object.assign({}, rec, { status: 'verified' }), Date.parse(rec.staleAfter) + 1), 'stale');
    assert.strictEqual(prov.effectiveStatus(Object.assign({}, rec, { status: 'verified' }), Date.parse(rec.staleAfter) + 1), 'stale');
});
