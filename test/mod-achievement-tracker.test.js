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
const { create } = require('../modules/achievement-tracker/server');
const A = require('../modules/achievement-tracker/tracker');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-ach-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const T0 = Date.parse('2026-12-05T12:00:00Z');
function harness(clock = { t: T0 }, dir = fs.mkdtempSync(path.join(tmp, 'd-'))) {
    const mod = create({ moduleData: dir, deps: { now: () => clock.t } });
    return { mod, dir, clock, post: (route, body) => mod.handle({ method: 'POST', route, body }), get: (route) => mod.handle({ method: 'GET', route }) };
}
const ach = (list) => list.map(([name, unlocked, date]) => ({ name, unlocked, date }));

test('a percentage is one number only when everything is known; otherwise a range, never a guess', async () => {
    const h = harness();
    await h.post('game', { appid: 10, name: 'G' });
    await h.post('achievements', { appid: 10, achievements: ach([['A', 'yes', '2026-12-01'], ['B', 'no'], ['C'], ['D', 'yes']]) });
    let g = (await h.get('state')).games[0].progress;
    assert.deepStrictEqual([g.total, g.unlocked, g.locked, g.unknown, g.pct], [4, 2, 1, 1, null]);
    assert.deepStrictEqual(g.pctRange, [50, 75]);
    assert.strictEqual(g.complete, false);
    await h.post('achievements', { appid: 10, achievements: ach([['C', 'no']]) });
    g = (await h.get('state')).games[0].progress;
    assert.strictEqual(g.pct, 50); assert.deepStrictEqual(g.missing, ['B', 'C']);
    const empty = await h.post('game', { appid: 11 });
    assert.strictEqual(empty.game.progress.pct, null); assert.strictEqual(empty.game.progress.pctRange, null);
});

test('a goal is reached only when enough are known to be unlocked; unknown ones keep it "unknown"', async () => {
    const h = harness();
    await h.post('game', { appid: 10, goal: { pct: 75, by: '2026-12-31' } });
    await h.post('achievements', { appid: 10, achievements: ach([['A', 'yes'], ['B', 'yes'], ['C'], ['D', 'no']]) });
    let s = (await h.get('state')).games[0].goalState;
    assert.strictEqual(s.state, 'unknown'); assert.strictEqual(s.needed, 1); assert.ok(s.reason);
    await h.post('achievements', { appid: 10, achievements: ach([['C', 'yes']]) });
    assert.strictEqual((await h.get('state')).games[0].goalState.state, 'reached');
    await h.post('achievements', { appid: 10, achievements: ach([['C', 'no']]) });
    s = (await h.get('state')).games[0].goalState; assert.strictEqual(s.state, 'open');
    h.clock.t = Date.parse('2027-02-01T00:00:00Z');
    assert.strictEqual((await h.get('state')).games[0].goalState.overdue, true);
    await assert.rejects(h.post('game', { appid: 10, goal: { pct: 0 } }), /1 to 100/);
    await assert.rejects(h.post('game', { appid: 10, goal: { pct: 50, by: 'soon' } }), /goal date/);
});

test('validation: names, duplicates in one call, bad values, future unlock dates, limits', async () => {
    const h = harness();
    await h.post('game', { appid: 1 });
    await assert.rejects(h.post('achievements', { appid: 1, achievements: [] }), /at least one/);
    await assert.rejects(h.post('achievements', { appid: 1, achievements: ach([['A', 'maybe']]) }), /unlocked must be/);
    await assert.rejects(h.post('achievements', { appid: 1, achievements: ach([['A', 'yes'], ['a ', 'no']]) }), /given twice/);
    await assert.rejects(h.post('achievements', { appid: 1, achievements: ach([['A', 'yes', '2030-01-01']]) }), /future/);
    await assert.rejects(h.post('achievements', { appid: 1, achievements: ach([['A', 'yes', '1 Dec']]) }), /date must look/);
    await assert.rejects(h.post('achievements', { appid: 1, achievements: [{ name: '' }] }), /needs a name/);
    await assert.rejects(h.post('achievements', { appid: 99, achievements: ach([['A', 'yes']]) }), /No such game/);
    await assert.rejects(h.post('game', { appid: 0 }), /appid/);
    const r = await h.post('achievements', { appid: 1, achievements: ach([['<b>Bold</b>', 'yes']]) });
    assert.strictEqual(r.game.achievements[0].name, 'Bold');
    const many = Array.from({ length: A.MAX_ACH + 1 }, (_, i) => ({ name: 'n' + i, unlocked: 'no' }));
    await assert.rejects(h.post('achievements', { appid: 1, achievements: many }), /At most 500/);
});

test('every known answer has a source and a time; a change of answer is recorded; the history logs counts only when they change', async () => {
    const h = harness();
    await h.post('game', { appid: 1 });
    await h.post('achievements', { appid: 1, achievements: ach([['A', 'no'], ['B']]) });
    h.clock.t += 1000;
    await h.post('achievements', { appid: 1, achievements: ach([['A', 'no']]) });
    h.clock.t += 1000;
    await h.post('achievements', { appid: 1, achievements: ach([['A', 'yes', '2026-12-04']]) });
    const g = (await h.get('state')).games[0];
    assert.deepStrictEqual([g.achievements[0].source, g.achievements[0].readAt, g.achievements[0].unlockedAt], ['manual', T0 + 2000, Date.parse('2026-12-04T12:00:00Z')]);
    assert.deepStrictEqual([g.achievements[1].source, g.achievements[1].readAt], [null, null]);
    const hist = await h.post('history', { appid: 1 });
    assert.deepStrictEqual(hist.entries.map((e) => [e.unlocked, e.unknown]), [[0, 1], [1, 1]]);
});

test('import: CSV and JSON, a bad row or a bad column changes nothing, export then import is the same', async () => {
    const h = harness();
    await h.post('game', { appid: 5, name: 'Keep' });
    const csv = 'appid,game,achievement,unlocked,date\n7,Seven,First,yes,2026-12-01\n7,Seven,Second,,\n8,Eight,Only,no,\n';
    const r = await h.post('import', { format: 'csv', text: csv });
    assert.strictEqual(r.rows, 3);
    const st = await h.get('state');
    assert.deepStrictEqual(st.games.map((g) => g.appid), [5, 7, 8]);
    assert.strictEqual(st.games.find((g) => g.appid === 7).achievements[0].source, 'csv');
    const before = JSON.stringify((await h.get('state')).games);
    await assert.rejects(h.post('import', { format: 'csv', text: 'appid,achievement,unlocked\n9,X,yes\n9,Y,perhaps\n' }), /nothing was changed/);
    await assert.rejects(h.post('import', { format: 'csv', text: 'appid,achievement,secret\n9,X,1\n' }), /unknown column/);
    await assert.rejects(h.post('import', { format: 'csv', text: 'achievement\nX\n' }), /"appid" column/);
    await assert.rejects(h.post('import', { format: 'csv', text: 'appid,achievement\nabc,X\n' }), /appid must be/);
    await assert.rejects(h.post('import', { format: 'json', text: '{"format":"x","games":[]}' }), /not a "vsa-core-achievements"/);
    await assert.rejects(h.post('import', { format: 'json', text: '{' }), /not valid JSON/);
    assert.strictEqual(JSON.stringify((await h.get('state')).games), before);
    const json = (await h.post('export', { format: 'json' })).text;
    const h2 = harness(); await h2.post('import', { format: 'json', text: json });
    assert.deepStrictEqual((await h2.get('state')).games.map((g) => [g.appid, g.progress.unlocked, g.progress.unknown]), st.games.map((g) => [g.appid, g.progress.unlocked, g.progress.unknown]));
    assert.ok((await h.post('export', { format: 'csv' })).text.startsWith('appid,game,achievement'));
});

test('CSV export defuses formulas; a damaged file is moved aside; data survives a restart; delete works', async () => {
    const h = harness();
    await h.post('game', { appid: 1, name: '=cmd' });
    await h.post('achievements', { appid: 1, achievements: [{ name: '+bad', unlocked: 'yes' }] });
    assert.ok((await h.post('export', { format: 'csv' })).text.includes("'+bad"));
    const again = harness({ t: T0 + 5000 }, h.dir);
    assert.strictEqual((await again.get('state')).games[0].achievements[0].readAt, T0);
    await again.post('achievement/delete', { appid: 1, name: '+BAD' });
    assert.strictEqual((await again.get('state')).games[0].progress.total, 0);
    await assert.rejects(again.post('achievement/delete', { appid: 1, name: 'x' }), /No such achievement/);
    await again.post('game/delete', { appid: 1 });
    await assert.rejects(again.post('game/delete', { appid: 1 }), /No such game/);
    const dir = fs.mkdtempSync(path.join(tmp, 'bad-')); fs.writeFileSync(path.join(dir, 'achievements.json'), '{nope');
    const st = await harness({ t: T0 }, dir).get('state');
    assert.strictEqual(st.damaged, true); assert.ok(fs.existsSync(path.join(dir, 'achievements.json.damaged')));
});

test('compare puts the furthest game first and treats a game with nothing entered as last', async () => {
    const h = harness();
    await h.post('game', { appid: 1 }); await h.post('game', { appid: 2 }); await h.post('game', { appid: 3 });
    await h.post('achievements', { appid: 2, achievements: ach([['a', 'yes'], ['b', 'yes']]) });
    await h.post('achievements', { appid: 3, achievements: ach([['a', 'yes'], ['b', 'no']]) });
    assert.deepStrictEqual((await h.get('state')).compare.map((c) => c.appid), [2, 3, 1]);
});

test('no capability, no network code, nothing that could unlock', () => {
    const dir = path.join(__dirname, '..', 'modules', 'achievement-tracker');
    const m = JSON.parse(fs.readFileSync(path.join(dir, 'module.json'), 'utf8'));
    assert.deepStrictEqual(m.needs, []); assert.strictEqual(m.network, undefined);
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
        const src = fs.readFileSync(path.join(dir, f), 'utf8').replace(/\/\/.*$/gm, '');
        assert.ok(!/\b(fetch|https?\.request|net\.connect|child_process|XMLHttpRequest|WebSocket)\b/.test(src), f);
        assert.ok(!/StoreUserStats|SetAchievement|ISteamUserStats|steamLogin|accessToken/i.test(src), f);
    }
});
