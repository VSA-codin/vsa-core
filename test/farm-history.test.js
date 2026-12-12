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
const { createFarmHistory } = require('../src/farm-history');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-fh-'));
const res = (rows, unrecognized = 0) => ({ rows: rows.length + unrecognized, unrecognized, badges: rows.map(([appid, dropsRemaining, hours]) => ({ appid, dropsRemaining, hours: hours || 0 })) });
const clock = () => { let t = 1000000; return { now: () => t, tick: (ms = 60000) => { t += ms; } }; };

test('a good reading is recorded; "drops left" changes between readings are listed, and never called "card received"', () => {
    const c = clock(); const h = createFarmHistory({ now: c.now });
    h.record('ab***d', { result: res([[10, 3], [20, 1]]), parserVersion: 1 }); c.tick();
    h.record('ab***d', { result: res([[10, 2], [20, 1], [30, 4]]), parserVersion: 1 });
    const ch = h.changesOf('ab***d');
    assert.deepStrictEqual(ch.map((x) => [x.appid, x.type, x.from, x.to]), [[10, 'drops-left-decreased', 3, 2], [30, 'appeared', null, 4]]);
    assert.ok(!JSON.stringify(h.exportData()).match(/card received|you got/i));
    assert.match(h.exportData(), /Not proof that a card was received/);
});
test('an unreadable reading is its own entry, keeps the last good data, and is never counted as zero drops', () => {
    const c = clock(); const h = createFarmHistory({ now: c.now });
    h.record('a', { result: res([[1, 2], [2, 1], [3, 1]]) }); c.tick();
    h.record('a', { result: res([], 0) }); c.tick();
    h.record('a', { result: res([[1, null]]) });
    h.record('a', { error: 'timeout with token ' + 'x'.repeat(40) });
    const s = h.status('a');
    assert.strictEqual(s.consecutiveFailures, 3); assert.strictEqual(s.successRate, 25); assert.strictEqual(s.structureChangeSuspected, false);
    assert.strictEqual(h.completion('a').dropsLeft, 4, 'still the last good reading');
    assert.deepStrictEqual(h.changesOf('a'), []);
    assert.ok(!JSON.stringify(h.readingsOf('a')).includes('x'.repeat(30)));
});
test('structure change is suspected when a page that had rows now has none that can be read', () => {
    const h = createFarmHistory({ now: Date.now });
    h.record('a', { result: res([[1, 1], [2, 1], [3, 1]]) });
    h.record('a', { result: { rows: 5, unrecognized: 5, badges: [{ appid: 1, dropsRemaining: null }, { appid: 2, dropsRemaining: null }] } });
    const s = h.status('a'); assert.strictEqual(s.structureChangeSuspected, true); assert.match(s.note, /Steam may have changed the page/);
});
test('completion counts unknown games separately, and with no good reading it is unknown, not zero; no forecast is given', () => {
    const h = createFarmHistory({ now: Date.now });
    assert.strictEqual(h.completion('nobody').known, false); assert.match(h.completion('nobody').note, /UNKNOWN, not 0/);
    h.record('a', { result: res([[1, 2], [2, 0], [3, 0]], 1) });
    const c = h.completion('a');
    assert.deepStrictEqual([c.gamesWithDrops, c.gamesFinished, c.dropsLeft], [1, 2, 2]);
    assert.strictEqual(h.status('a').lastKind, 'partial');
    assert.ok(!('eta' in c) && !('estimate' in c)); assert.match(c.note, /No finishing time is estimated/);
});
test('history is saved with private permissions, reloads, is bounded, and can be forgotten', () => {
    const d = tmp(); const c = clock(); const h = createFarmHistory({ dir: d, now: c.now });
    for (let i = 0; i < 130; i++) { h.record('a', { result: res([[1, 130 - i]]) }); c.tick(); }
    h.save();
    const f = path.join(d, 'farm-history.json');
    assert.strictEqual(fs.statSync(f).mode & 0o777, 0o600);
    const again = createFarmHistory({ dir: d, now: c.now });
    assert.strictEqual(again.readingsOf('a', { limit: 500 }).length, 100); assert.ok(again.changesOf('a', { limit: 500 }).length <= 300);
    assert.strictEqual(again.forget('a'), true); again.save();
    assert.deepStrictEqual(createFarmHistory({ dir: d }).labels(), []);
});
test('the file holds no login, cookie or name: only labels, app ids, counts and times; garbage in the file is ignored', () => {
    const d = tmp(); const h = createFarmHistory({ dir: d }); h.record('ab***d', { result: res([[7, 1]]) }); h.save();
    const text = fs.readFileSync(path.join(d, 'farm-history.json'), 'utf8');
    assert.ok(!/cookie|token|steamid|password/i.test(text));
    fs.writeFileSync(path.join(d, 'farm-history.json'), '{"accounts":{"x":{"readings":[1,"a",{"at":"no"}],"changes":[null],"last":{"at":1,"drops":{"abc":1,"5":-3}}}}}');
    const g = createFarmHistory({ dir: d }); assert.deepStrictEqual(g.readingsOf('x'), []); assert.strictEqual(g.completion('x').dropsLeft, 0);
});
test('CSV export quotes odd text and covers one account or all', () => {
    const h = createFarmHistory({ now: Date.now });
    h.record('a,"b', { result: res([[1, 2]]) }); h.record('a,"b', { result: res([[1, 1]]) });
    const csv = h.exportData({ format: 'csv' }); assert.match(csv, /^account,at,appid,type,from,to\n"a,""b",/);
    assert.strictEqual(h.exportData({ label: 'zzz', format: 'csv' }).trim().split('\n').length, 1);
});
