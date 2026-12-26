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
const { create } = require('../modules/stats-studio/server');
const report = require('../modules/stats-studio/report');
const { createStats } = require('../src/stats');
const { buildCapabilities } = require('../src/capabilities');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-ss-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

// 90 days ending 2026-11-30: online 60 and game 120 minutes on every day except the unmeasured ones
function summary(unmeasured = []) {
    const days = [];
    for (let i = 89; i >= 0; i--) {
        const d = new Date(Date.UTC(2026, 10, 30) - i * 86400000).toISOString().slice(0, 10);
        const off = unmeasured.includes(d);
        days.push({ day: d, onlineMinutes: off ? 0 : 60, gameMinutes: off ? 0 : 120, measured: !off });
    }
    return { days, accounts: [{ account: 'ab***d', onlineMinutes: 5000, gameMinutes: 9000 }, { account: 'cd***e', onlineMinutes: 100, gameMinutes: 50 }] };
}

test('totals, averages per measured day and the missing-day note', () => {
    const r = report.build(summary(['2026-11-29', '2026-11-30']), { days: 7 });
    assert.strictEqual(r.window.days, 7);
    assert.strictEqual(r.window.measuredDays, 5);
    assert.strictEqual(r.window.missingDays, 2);
    assert.strictEqual(r.window.onlineMinutes, 300);
    assert.strictEqual(r.window.gameMinutes, 600);
    assert.strictEqual(r.window.avgOnlinePerMeasuredDay, 60, 'unmeasured days do not pull the average down');
    assert.strictEqual(r.measuredNote, true);
    assert.strictEqual(r.timeOfDayAvailable, false);
    const none = report.build({ days: summary().days.map((d) => ({ day: d.day, onlineMinutes: 0, gameMinutes: 0, measured: false })), accounts: [] }, { days: 7 });
    assert.strictEqual(none.window.measuredDays, 0);
    assert.strictEqual(none.window.avgOnlinePerMeasuredDay, null);
    assert.strictEqual(report.build({ days: [], accounts: [] }, { days: 7 }).window.days, 0);
});

test('game minutes are summed once: the daily rows add up to the window total', () => {
    const r = report.build(summary(), { days: 30 });
    assert.strictEqual(r.days.reduce((s, d) => s + d.gameMinutes, 0), r.window.gameMinutes);
    assert.strictEqual(r.window.gameMinutes, 30 * 120);
});

test('weekday averages use the calendar date, independent of any time zone', () => {
    assert.strictEqual(report.weekdayOf('2026-11-30'), 1);      // a Monday
    assert.strictEqual(report.weekdayOf('2026-11-29'), 0);      // Sunday
    const r = report.build(summary(), { days: 14 });
    assert.ok(r.weekdays.every((w) => w.measuredDays === 2 && w.avgOnline === 60));
    const sparse = report.build(summary(['2026-11-30', '2026-11-23']), { days: 14 });
    assert.strictEqual(sparse.weekdays[1].measuredDays, 0);
    assert.strictEqual(sparse.weekdays[1].avgOnline, null, 'no measurement is not zero');
});

test('comparison: week on week, with percentages; not enough history; unequal measured days', () => {
    const s = summary();
    s.days[s.days.length - 1].onlineMinutes = 360;              // today: 360 instead of 60 online
    const r = report.build(s, { days: 14, compare: 'week' });
    assert.strictEqual(r.comparison.available, true);
    assert.strictEqual(r.comparison.current.onlineMinutes, 6 * 60 + 360);
    assert.strictEqual(r.comparison.previous.onlineMinutes, 7 * 60);
    assert.strictEqual(r.comparison.online.abs, 300);
    assert.strictEqual(r.comparison.online.pct, 71.4);
    assert.strictEqual(r.comparison.comparable, true);
    const day = report.build(summary(), { days: 7, compare: 'day' });
    assert.strictEqual(day.comparison.current.days, 1);
    assert.strictEqual(day.comparison.online.abs, 0);
    const short = report.build({ days: s.days.slice(-10), accounts: [] }, { days: 7, compare: 'week' });
    assert.strictEqual(short.comparison.available, false);
    const gap = report.build(summary(['2026-11-25']), { days: 14, compare: 'week' });
    assert.strictEqual(gap.comparison.comparable, false);
    assert.ok(gap.comparison.onlinePerDay.abs === 0, 'per measured day the weeks are equal');
    const nothingBefore = report.build({ days: summary(summary().days.slice(0, 83).map((d) => d.day)).days, accounts: [] }, { days: 7, compare: 'week' });
    assert.strictEqual(nothingBefore.comparison.online.abs, null, 'a period without any measurement gives no change figure');
    assert.throws(() => report.build(s, { days: 8 }), (e) => e.status === 400);
    assert.throws(() => report.build(s, { days: 7, compare: 'year' }), (e) => e.status === 400);
});

test('export: CSV and JSON carry date, range, time zone and units; unmeasured days are empty, not 0; formulas are neutralised', async () => {
    const s = summary(['2026-11-30']);
    s.accounts[0].account = '=SUM(1)';
    const mod = create({ statsRead: { summary: async () => s }, deps: { now: () => Date.parse('2026-12-01T08:00:00Z') } });
    const csv = (await mod.handle({ method: 'POST', route: 'export', body: { days: 7, format: 'csv', timeZone: 'Europe/Warsaw' } })).text;
    assert.match(csv, /generated 2026-12-01T08:00:00.000Z, time zone Europe\/Warsaw/);
    assert.match(csv, /game_minutes = minutes summed over the games played/);
    assert.match(csv, /2026-11-30,false,,\n/);
    assert.match(csv, /2026-11-29,true,60,120/);
    assert.ok(csv.includes("'=SUM(1)"));
    const json = JSON.parse((await mod.handle({ method: 'POST', route: 'export', body: { days: 7, format: 'json', timeZone: 'Not/AZone' } })).text);
    assert.strictEqual(json.timeZone, 'UTC', 'an unknown zone falls back to UTC');
    assert.strictEqual(json.days[json.days.length - 1].onlineMinutes, null);
    assert.ok(json.units.gameMinutes.includes('two games'));
});

test('the module reports a missing grant and a broken source clearly, and checks its input', async () => {
    const denied = create({ statsRead: { summary: async () => { throw Object.assign(new Error('403'), { status: 403 }); } } });
    await assert.rejects(() => denied.handle({ method: 'POST', route: 'report', body: {} }), (e) => e.status === 403 && /statsRead/.test(e.message));
    const broken = create({ statsRead: { summary: async () => ({ nope: 1 }) } });
    await assert.rejects(() => broken.handle({ method: 'POST', route: 'report', body: {} }), (e) => e.status === 502);
    const ok = create({ statsRead: { summary: async () => summary() } });
    await assert.rejects(() => ok.handle({ method: 'POST', route: 'report', body: { days: 1000 } }), (e) => e.status === 400);
    await assert.rejects(() => ok.handle({ method: 'GET', route: 'report', body: {} }), (e) => e.status === 405);
    await assert.rejects(() => ok.handle({ method: 'POST', route: 'nope', body: {} }), (e) => e.status === 404);
    assert.strictEqual((await ok.handle({ method: 'POST', route: 'report', body: {} })).range, 14);
});

test('end to end with the real counters: the module shows the same numbers as the core statistics for the same range', async () => {
    const dir = fs.mkdtempSync(path.join(tmp, 's-'));
    let clock = Date.parse('2026-11-30T12:00:00Z');
    const stats = createStats({ file: path.join(dir, 'stats.json'), now: () => clock });
    for (let i = 0; i < 30; i++) { stats.record('ab***d', true, 2, 1); clock += 60000; }
    const caps = buildCapabilities({ idlers: [], store: { dir, listAccounts: () => [] }, stats })();
    const mod = create({ statsRead: caps.statsRead });
    const r = await mod.handle({ method: 'POST', route: 'report', body: { days: 7 } });
    const core = stats.summary(7);
    assert.deepStrictEqual(r.days.map((d) => [d.day, d.onlineMinutes, d.gameMinutes]), core.days.map((d) => [d.day, d.onlineMinutes, d.gameMinutes]));
    assert.deepStrictEqual(r.accounts, core.accounts);
    assert.strictEqual(r.window.gameMinutes, 60, 'two games for thirty minutes are sixty game minutes, once');
    assert.strictEqual(r.window.onlineMinutes, 30);
});

// ---- 23.2 ----
const studio = require('../modules/stats-studio/studio');
test('23.2: dashboards are validated data (unknown fields, types, limits refused) and survive a restart', async () => {
    const dir = fs.mkdtempSync(path.join(tmp, 'm-'));
    const statsRead = { summary: async ({ days }) => ({ days: summary().days.slice(-days), accounts: [] }) };
    let n = 0;
    const open = () => create({ statsRead, moduleData: dir, deps: { now: () => Date.UTC(2026, 11, 1), newId: () => 'd-00000000a' + (n++) } });
    const m = open();
    const call = (route, body) => m.handle({ method: 'POST', route, body });
    const bad = (body) => assert.rejects(() => call('dashboard', body), (e) => e.status === 400);
    await bad({ dashboard: { name: '', widgets: [] } });
    await bad({ dashboard: { name: 'x', widgets: [{ type: 'script', measure: 'onlineHours', days: 7 }] } });
    await bad({ dashboard: { name: 'x', widgets: [{ type: 'total', measure: 'onlineHours', days: 8 }] } });
    await bad({ dashboard: { name: 'x', widgets: [{ type: 'total', measure: '__proto__', days: 7 }] } });
    await bad({ dashboard: { name: 'x', widgets: [{ type: 'total', measure: 'onlineHours', days: 7, code: 'alert(1)' }] } });
    await bad({ dashboard: { name: 'x', widgets: [{ type: 'goal', measure: 'onlineHours', days: 7, targetHours: -1 }] } });
    await bad({ dashboard: { name: 'x', extra: 1, widgets: [{ type: 'total', measure: 'onlineHours', days: 7 }] } });
    await bad({ dashboard: { name: 'x', widgets: Array.from({ length: 13 }, () => ({ type: 'total', measure: 'onlineHours', days: 7 })) } });
    const made = await call('dashboard', { dashboard: { name: 'My‮ board', widgets: [{ type: 'total', measure: 'onlineHours', days: 7 }, { type: 'goal', measure: 'onlineHours', days: 7, targetHours: 10 }] } });
    assert.strictEqual(made.name, 'My board');
    assert.strictEqual((await open().handle({ method: 'POST', route: 'dashboards', body: {} })).dashboards.length, 1);
    const r = await call('dashboard/render', { id: made.id });
    assert.strictEqual(r.widgets[0].value, 7);                  // 7 measured days x 60 min = 7 h
    assert.strictEqual(r.widgets[0].info.unit.startsWith('hours'), true);
    assert.strictEqual(r.widgets[1].percent, 70);               // 7 h of a 10 h goal
    await assert.rejects(() => call('dashboard/render', { id: 'd-nope' }), (e) => e.status === 404);
    await call('dashboard/delete', { id: made.id });
    assert.strictEqual((await call('dashboards', {})).dashboards.length, 0);
    fs.writeFileSync(path.join(dir, 'dashboards.json'), JSON.stringify({ version: 1, dashboards: [{ id: 'd-0000000001', name: 'ok', widgets: [{ type: 'total', measure: 'gameHours', days: 7 }] }, { id: 'zz', name: 'bad', widgets: [] }, { id: 'd-0000000002', name: 'bad', widgets: [{ type: 'x' }] }] }));
    assert.strictEqual((await open().handle({ method: 'POST', route: 'dashboards', body: {} })).dashboards.length, 1, 'damaged entries are dropped');
});

test('23.2: goals do not fill unmeasured days, accounts use totals of the asked range, comparison shares add up', async () => {
    const g = studio.goal(summary(['2026-11-29', '2026-11-30']).days.slice(-7), { measure: 'onlineHours', targetHours: 7 });
    assert.strictEqual(g.actualHours, 5); assert.strictEqual(g.percent, 71.4); assert.strictEqual(g.missingDays, 2); assert.match(g.note, /may be higher/);
    const cmp = studio.compareAccounts([{ account: 'a', onlineMinutes: 30, gameMinutes: 60 }, { account: 'b', onlineMinutes: 90, gameMinutes: 180 }], 'gameMinutes');
    assert.deepStrictEqual(cmp.map((c) => [c.rank, c.account, c.sharePercent]), [[1, 'b', 75], [2, 'a', 25]]);
    assert.strictEqual(studio.compareAccounts([], 'gameMinutes').length, 0);
    const dir = fs.mkdtempSync(path.join(tmp, 'm-'));
    const asked = [];
    const m = create({ statsRead: { summary: async ({ days }) => { asked.push(days); return { days: summary().days.slice(-days), accounts: [{ account: 'x', onlineMinutes: days, gameMinutes: days }] }; } }, moduleData: dir, deps: { now: () => 1 } });
    const rep = await m.handle({ method: 'POST', route: 'report', body: { days: 7 } });
    assert.strictEqual(rep.accounts[0].onlineMinutes, 7, 'totals are for 7 days, not 90');
    assert.ok(asked.includes(7));
});

test('23.2: weekly and monthly reports use only complete periods; shareable text hides logins and states the limits', async () => {
    const s = summary();                                        // ends Monday 2026-11-30
    const w = studio.periodReport(s, 'week');
    assert.deepStrictEqual([w.period.from, w.period.to], ['2026-11-23', '2026-11-29']);
    assert.strictEqual(w.period.online.value, 420); assert.ok(w.previous);
    const mo = studio.periodReport(s, 'month');
    assert.deepStrictEqual([mo.period.from, mo.period.to], ['2026-11-01', '2026-11-30']);
    assert.strictEqual(mo.previous.from, '2026-10-01');
    assert.strictEqual(studio.periodReport({ days: s.days.slice(-3) }, 'week').available, false);
    assert.throws(() => studio.periodReport(s, 'year'), (e) => e.status === 400);
    const text = studio.shareable('anonymous', { summary: s, accounts: [{ account: 'ab***d', onlineMinutes: 1, gameMinutes: 9 }], days: 7, generatedAt: '2026-12-01T00:00:00.000Z' });
    assert.ok(!text.includes('ab***d')); assert.match(text, /Account 1/); assert.match(text, /not Steam playtime/i); assert.match(text, /not counted as zero/);
    assert.ok(!studio.shareable('summary', { summary: s, accounts: [{ account: 'ab***d', onlineMinutes: 1, gameMinutes: 9 }], days: 7, generatedAt: 'x' }).includes('Account'));
    assert.throws(() => studio.shareable('constructor', { summary: s, accounts: [], days: 7, generatedAt: 'x' }), (e) => e.status === 400);
    const dir = fs.mkdtempSync(path.join(tmp, 'm-'));
    const m = create({ statsRead: { summary: async ({ days }) => ({ days: s.days.slice(-days), accounts: [] }) }, moduleData: dir, deps: { now: () => 5 } });
    assert.match((await m.handle({ method: 'POST', route: 'shareable', body: { template: 'summary', days: 7 } })).text, /VSA Core report/);
    const meas = await m.handle({ method: 'POST', route: 'measurements', body: {} });
    for (const id of Object.keys(meas.measurements)) for (const k of ['unit', 'source', 'timeZone', 'limits']) assert.ok(meas.measurements[id][k], id + '.' + k);
});
