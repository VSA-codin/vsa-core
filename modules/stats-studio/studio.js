/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Spec 23.2: what a measurement means, custom dashboards (validated data, never code), hour goals, weekly/monthly reports and the
// text of shareable reports. Pure functions over the rows of statsRead.summary(): days [{ day, onlineMinutes, gameMinutes, measured }]
// (oldest first, day keys are calendar dates in the time zone set in VSA Core's config.json) and accounts [{ account, onlineMinutes, gameMinutes }].

const { weekdayOf } = require('./report');

const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// Every measurement says its unit, source, time zone and limits (spec 23.2).
const MEASUREMENTS = Object.freeze({
    onlineMinutes: { label: 'Online minutes', unit: 'minutes', source: 'VSA Core counters (src/stats.js), one count per account per day', timeZone: 'calendar days in the time zone set in VSA Core (config.json "timezone"); the browser zone is not used', limits: 'Counts minutes an account was connected. A day without counters is "not measured", not zero. Not Steam playtime.' },
    gameMinutes: { label: 'Game minutes', unit: 'minutes summed over games', source: 'VSA Core counters (src/stats.js)', timeZone: 'same as online minutes', limits: 'Two games for 10 minutes count as 20. Not Steam playtime; there is no time of day, only whole days.' },
    onlineHours: { label: 'Online hours', unit: 'hours (minutes / 60, rounded to 0.1)', source: 'derived from online minutes', timeZone: 'same as online minutes', limits: 'Same limits as online minutes.' },
    gameHours: { label: 'Game hours', unit: 'hours (minutes / 60, rounded to 0.1)', source: 'derived from game minutes', timeZone: 'same as online minutes', limits: 'Same limits as game minutes; can exceed the length of a day when several games run at once.' }
});
const MEASURE_IDS = Object.freeze(Object.keys(MEASUREMENTS));
const minutesOf = (m, row) => (m.startsWith('online') ? row.onlineMinutes : row.gameMinutes);
const unitDiv = (m) => (m.endsWith('Hours') ? 60 : 1);
const r1 = (x) => Math.round(x * 10) / 10;

// ---- dashboards ----
const WIDGETS = Object.freeze(['total', 'daily', 'weekday', 'accounts', 'goal']);
const LIMITS = Object.freeze({ dashboards: 10, widgets: 12, name: 40 });
const RANGE_DAYS = Object.freeze([7, 14, 30, 90]);

const fail = (m) => { throw Object.assign(new Error(m), { status: 400 }); };
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function cleanName(v, where) {
    if (typeof v !== 'string') fail(where + ' must be text.');
    const s = v.replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!s || s.length > LIMITS.name) fail(where + ' must be 1 to ' + LIMITS.name + ' characters.');
    return s;
}

function cleanWidget(w, i) {
    const where = 'widget ' + (i + 1);
    if (!isObj(w)) fail(where + ' must be an object.');
    if (!WIDGETS.includes(w.type)) fail(where + ': type must be one of ' + WIDGETS.join(', ') + '.');
    const allowed = w.type === 'goal' ? ['type', 'measure', 'days', 'targetHours'] : ['type', 'measure', 'days'];
    const extra = Object.keys(w).filter((k) => !allowed.includes(k));
    if (extra.length) fail(where + ': unknown field "' + extra[0].slice(0, 20) + '".');
    if (typeof w.measure !== 'string' || !MEASURE_IDS.includes(w.measure)) fail(where + ': measure must be one of ' + MEASURE_IDS.join(', ') + '.');
    if (!RANGE_DAYS.includes(w.days)) fail(where + ': days must be one of ' + RANGE_DAYS.join(', ') + '.');
    const out = { type: w.type, measure: w.measure, days: w.days };
    if (w.type === 'goal') {
        if (typeof w.targetHours !== 'number' || !Number.isFinite(w.targetHours) || w.targetHours <= 0 || w.targetHours > 24 * 90 * 64) fail(where + ': targetHours must be a positive number.');
        out.targetHours = r1(w.targetHours);
    }
    return out;
}

// -> { name, widgets } or throws a 400 Error. Unknown fields anywhere are refused.
function cleanDashboard(input) {
    if (!isObj(input)) fail('a dashboard must be an object.');
    const extra = Object.keys(input).filter((k) => !['name', 'widgets'].includes(k));
    if (extra.length) fail('unknown field "' + extra[0].slice(0, 20) + '".');
    const name = cleanName(input.name, 'name');
    if (!Array.isArray(input.widgets) || input.widgets.length < 1 || input.widgets.length > LIMITS.widgets) fail('a dashboard needs 1 to ' + LIMITS.widgets + ' widgets.');
    return { name, widgets: input.widgets.map(cleanWidget) };
}

// ---- measurements over a range ----
function lastDays(summary, n) { return (summary.days || []).slice(-n); }

function total(rows, measure) {
    const measured = rows.filter((r) => r.measured);
    const v = measured.reduce((s, r) => s + minutesOf(measure, r), 0);
    return { value: r1(v / unitDiv(measure)), measuredDays: measured.length, days: rows.length, missingDays: rows.length - measured.length };
}

// Hour goal: how much of a target was reached in the last N days. Only measured days count; unmeasured days are listed, never filled in.
function goal(rows, { measure, targetHours }) {
    const t = total(rows, measure.replace('Hours', 'Minutes'));
    const hours = r1(t.value / 60);
    return { measure, targetHours, actualHours: hours, percent: Math.round((hours / targetHours) * 1000) / 10, measuredDays: t.measuredDays, days: t.days, missingDays: t.missingDays,
        note: t.missingDays > 0 ? t.missingDays + ' of ' + t.days + ' days have no counters; the real value may be higher.' : null };
}

// Compare accounts for one measure: value and share of the total. Labels are the masked ones from the Stats page.
function compareAccounts(accounts, measure) {
    const rows = (accounts || []).map((a) => ({ account: a.account, value: r1(minutesOf(measure, a) / unitDiv(measure)) })).sort((a, b) => b.value - a.value);
    const sum = rows.reduce((s, r) => s + r.value, 0);
    return rows.map((r, i) => ({ rank: i + 1, account: r.account, value: r.value, sharePercent: sum > 0 ? r1((r.value / sum) * 100) : null }));
}

function weekdays(rows, measure) {
    const per = Array.from({ length: 7 }, () => ({ n: 0, sum: 0 }));
    for (const r of rows) if (r.measured) { const w = per[weekdayOf(r.day)]; w.n++; w.sum += minutesOf(measure, r); }
    return per.map((w, i) => ({ weekday: i, measuredDays: w.n, average: w.n ? r1(w.sum / w.n / unitDiv(measure)) : null }));
}

// One dashboard rendered into plain data. accountsByRange(days) -> accounts for that range.
function renderDashboard(dash, summary, accountsByRange) {
    return dash.widgets.map((w) => {
        const rows = lastDays(summary, w.days);
        const base = { type: w.type, measure: w.measure, days: w.days, info: MEASUREMENTS[w.measure] };
        if (w.type === 'total') return Object.assign(base, total(rows, w.measure));
        if (w.type === 'daily') return Object.assign(base, { points: rows.map((r) => ({ day: r.day, value: r.measured ? r1(minutesOf(w.measure, r) / unitDiv(w.measure)) : null })) });
        if (w.type === 'weekday') return Object.assign(base, { weekdays: weekdays(rows, w.measure) });
        if (w.type === 'accounts') return Object.assign(base, { rows: compareAccounts(accountsByRange(w.days), w.measure) });
        return Object.assign(base, goal(rows, { measure: w.measure, targetHours: w.targetHours }));
    });
}

// ---- weekly / monthly reports ----
// "week": the last complete Monday-to-Sunday week that lies inside the rows; "month": the last complete calendar month. The previous period
// of the same kind is given for comparison when it is also complete in the rows. A period is complete only when every one of its dates is in the rows.
const dateOf = (key) => { const [y, m, d] = key.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const keyOf = (ms) => new Date(ms).toISOString().slice(0, 10);

function periods(rows, kind) {
    if (!rows.length) return [];
    const have = new Map(rows.map((r) => [r.day, r]));
    const first = dateOf(rows[0].day); const last = dateOf(rows[rows.length - 1].day);
    const out = [];
    if (kind === 'week') {
        const dow = (new Date(last).getUTCDay() + 6) % 7;            // 0 = Monday
        let end = last - (dow === 6 ? 0 : (dow + 1) * 86400000);    // the Sunday on or before the last row
        for (; end - 6 * 86400000 >= first; end -= 7 * 86400000) out.push({ from: keyOf(end - 6 * 86400000), to: keyOf(end) });
    } else {
        const d = new Date(last);
        let y = d.getUTCFullYear(); let m = d.getUTCMonth();
        const lastDayOfMonth = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
        if (d.getUTCDate() !== lastDayOfMonth) { m -= 1; if (m < 0) { m = 11; y -= 1; } }
        for (let i = 0; i < 4; i++) {
            const start = Date.UTC(y, m, 1); const end = Date.UTC(y, m + 1, 0);
            if (start < first) break;
            out.push({ from: keyOf(start), to: keyOf(end) });
            m -= 1; if (m < 0) { m = 11; y -= 1; }
        }
    }
    return out.filter((p) => { for (let t = dateOf(p.from); t <= dateOf(p.to); t += 86400000) if (!have.has(keyOf(t))) return false; return true; });
}

function periodReport(summary, kind) {
    if (kind !== 'week' && kind !== 'month') fail('kind must be "week" or "month".');
    const rows = summary.days || [];
    const list = periods(rows, kind);
    if (!list.length) return { kind, available: false, reason: 'no complete ' + kind + ' in the last 90 days of counters' };
    const pick = (p) => { const rs = rows.filter((r) => r.day >= p.from && r.day <= p.to); return Object.assign({ from: p.from, to: p.to }, { online: total(rs, 'onlineMinutes'), games: total(rs, 'gameMinutes') }); };
    return { kind, available: true, period: pick(list[0]), previous: list[1] ? pick(list[1]) : null,
        note: 'Accounts are not split by period: VSA Core gives per-account totals only for the last 7, 14, 30 or 90 days.' };
}

// ---- shareable reports: text for people who must not learn logins ----
const TEMPLATES = Object.freeze({
    summary: { label: 'Summary (no accounts)', accounts: 'none' },
    anonymous: { label: 'With accounts as Account 1, 2, ...', accounts: 'numbered' },
    full: { label: 'With the masked labels of the Stats page', accounts: 'labels' }
});

function shareable(template, { summary, accounts, days, generatedAt }) {
    if (!own(TEMPLATES, template)) fail('template must be one of: ' + Object.keys(TEMPLATES).join(', ') + '.');
    if (!RANGE_DAYS.includes(days)) fail('days must be one of ' + RANGE_DAYS.join(', ') + '.');
    const rows = lastDays(summary, days);
    const on = total(rows, 'onlineMinutes'); const ga = total(rows, 'gameMinutes');
    const lines = ['# VSA Core report', '', 'Generated: ' + generatedAt + ' (UTC). Range: last ' + days + ' days (' + (rows[0] ? rows[0].day : '-') + ' to ' + (rows.length ? rows[rows.length - 1].day : '-') + ').', '',
        '- Online: ' + r1(on.value / 60) + ' h over ' + on.measuredDays + ' measured days of ' + on.days + '.', '- Games: ' + r1(ga.value / 60) + ' game-hours over ' + ga.measuredDays + ' measured days of ' + ga.days + '.'];
    if (TEMPLATES[template].accounts !== 'none') {
        lines.push('', '## Accounts', '');
        compareAccounts(accounts, 'gameMinutes').forEach((a, i) => lines.push('- ' + (TEMPLATES[template].accounts === 'numbered' ? 'Account ' + (i + 1) : a.account) + ': ' + a.value + ' game minutes (' + (a.sharePercent === null ? '-' : a.sharePercent + '%') + ')'));
    }
    lines.push('', '## What these numbers mean', '');
    for (const id of ['onlineMinutes', 'gameMinutes']) lines.push('- ' + MEASUREMENTS[id].label + ' (' + MEASUREMENTS[id].unit + '): ' + MEASUREMENTS[id].limits);
    lines.push('- Source: ' + MEASUREMENTS.onlineMinutes.source + '. Days are ' + MEASUREMENTS.onlineMinutes.timeZone + '.', '- A day without counters is not measured; it is not counted as zero.');
    return lines.join('\n') + '\n';
}

module.exports = { MEASUREMENTS, MEASURE_IDS, WIDGETS, LIMITS, RANGE_DAYS, TEMPLATES, cleanDashboard, renderDashboard, total, goal, compareAccounts, weekdays, periods, periodReport, shareable };
