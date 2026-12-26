/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Pure functions over the numbers of statsRead.summary(): days [{ day, onlineMinutes, gameMinutes, measured }] (oldest first) and
// accounts [{ account, onlineMinutes, gameMinutes }]. Nothing is counted twice: every figure comes from the day rows of the range.
//
// Units, as VSA Core measures them (src/stats.js): "online minutes" = minutes an account was online. "game minutes" = minutes summed over
// the games it played, so two games for ten minutes are twenty game minutes. That is not Steam's playtime and not a clock time.

const COMPARE = Object.freeze({ day: 1, week: 7, month: 30 });
const RANGES = Object.freeze([7, 14, 30, 90]);

const sum = (rows, key) => rows.reduce((s, r) => s + r[key], 0);

function window(rows) {
    const measured = rows.filter((r) => r.measured);
    const online = sum(measured, 'onlineMinutes');
    const games = sum(measured, 'gameMinutes');
    return {
        from: rows.length ? rows[0].day : null, to: rows.length ? rows[rows.length - 1].day : null,
        days: rows.length, measuredDays: measured.length, missingDays: rows.length - measured.length,
        onlineMinutes: online, gameMinutes: games,
        // the average is over days that have counters; a day without any measurement does not pull it down
        avgOnlinePerMeasuredDay: measured.length ? Math.round(online / measured.length) : null,
        avgGamePerMeasuredDay: measured.length ? Math.round(games / measured.length) : null
    };
}

function change(now, before, hasBoth) {
    if (!hasBoth) return { abs: null, pct: null };
    const abs = now - before;
    return { abs, pct: before > 0 ? Math.round((abs / before) * 1000) / 10 : null };
}

// weekday (0 = Sunday) of a calendar date string, independent of any time zone
const weekdayOf = (day) => { const [y, m, d] = day.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };

// summary: the result of statsRead.summary({ days: 90 }); days (7/14/30/90); compare: null | 'day' | 'week' | 'month'
function build(summary, { days = 14, compare = null } = {}) {
    if (!RANGES.includes(days)) throw Object.assign(new Error('Range must be one of: ' + RANGES.join(', ') + ' days.'), { status: 400 });
    if (compare !== null && !Object.prototype.hasOwnProperty.call(COMPARE, compare)) throw Object.assign(new Error('Compare must be one of: ' + Object.keys(COMPARE).join(', ') + '.'), { status: 400 });
    const all = Array.isArray(summary.days) ? summary.days : [];
    const rows = all.slice(-days);
    const current = window(rows);
    const out = {
        range: days, window: current, days: rows,
        measuredNote: current.missingDays > 0,
        accounts: summary.accounts,
        weekdays: null, comparison: null,
        // time of day is not recorded by VSA Core, only whole days
        timeOfDayAvailable: false
    };

    // average per weekday over the measured days of the range
    const perDay = Array.from({ length: 7 }, () => ({ n: 0, online: 0, games: 0 }));
    for (const r of rows) if (r.measured) { const w = perDay[weekdayOf(r.day)]; w.n++; w.online += r.onlineMinutes; w.games += r.gameMinutes; }
    out.weekdays = perDay.map((w, i) => ({ weekday: i, measuredDays: w.n, avgOnline: w.n ? Math.round(w.online / w.n) : null, avgGames: w.n ? Math.round(w.games / w.n) : null }));

    if (compare) {
        const n = COMPARE[compare];
        const curRows = all.slice(-n);
        const prevRows = all.slice(-2 * n, -n);
        if (prevRows.length < n) {
            out.comparison = { kind: compare, available: false, reason: 'not-enough-history' };
        } else {
            const a = window(curRows); const b = window(prevRows);
            const both = a.measuredDays > 0 && b.measuredDays > 0;
            out.comparison = {
                kind: compare, available: true, current: a, previous: b,
                // measured days differ -> compare per measured day, so a missing day does not look like a drop
                comparable: both && a.measuredDays === b.measuredDays,
                online: change(a.onlineMinutes, b.onlineMinutes, both), games: change(a.gameMinutes, b.gameMinutes, both),
                onlinePerDay: change(a.avgOnlinePerMeasuredDay || 0, b.avgOnlinePerMeasuredDay || 0, both),
                gamesPerDay: change(a.avgGamePerMeasuredDay || 0, b.avgGamePerMeasuredDay || 0, both)
            };
        }
    }
    return out;
}

const csvCell = (v) => { let s = v === null || v === undefined ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };

function toCsv(report, meta) {
    const head = [
        '# VSA Core Stats Studio export, generated ' + meta.generatedAt + ', time zone ' + meta.timeZone,
        '# range: ' + (report.window.from || '-') + ' to ' + (report.window.to || '-') + ' (' + report.range + ' days), days with measurements: ' + report.window.measuredDays + ' of ' + report.window.days,
        '# online_minutes = minutes the account was online; game_minutes = minutes summed over the games played (two games for 10 minutes = 20); not Steam playtime',
        '# an empty value means the day has no measurement, which is different from 0'
    ];
    const days = ['day,measured,online_minutes,game_minutes'].concat(report.days.map((d) => [d.day, d.measured, d.measured ? d.onlineMinutes : '', d.measured ? d.gameMinutes : ''].map(csvCell).join(',')));
    const accounts = ['', 'account,online_minutes,game_minutes'].concat(report.accounts.map((a) => [a.account, a.onlineMinutes, a.gameMinutes].map(csvCell).join(',')));
    return head.concat(days, accounts).join('\n') + '\n';
}

function toJson(report, meta) {
    return JSON.stringify({
        app: 'VSA Core Stats Studio', generatedAt: meta.generatedAt, timeZone: meta.timeZone, range: { days: report.range, from: report.window.from, to: report.window.to },
        units: { onlineMinutes: 'minutes the account was online', gameMinutes: 'minutes summed over the games played (two games for 10 minutes = 20); not Steam playtime', missing: 'a day with measured=false has no measurement; its minutes are null, not 0' },
        days: report.days.map((d) => ({ day: d.day, measured: d.measured, onlineMinutes: d.measured ? d.onlineMinutes : null, gameMinutes: d.measured ? d.gameMinutes : null })),
        accounts: report.accounts
    }, null, 2) + '\n';
}

module.exports = { build, toCsv, toJson, weekdayOf, RANGES, COMPARE };
