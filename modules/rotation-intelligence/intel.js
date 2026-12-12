/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Rotation Intelligence (spec 21.4): pure functions. Nothing here reads a file, the network or the program; the server hands in presets (data
// that passed the Presets schema), schedules, exclusion rules and read-only readings. Every result names the data it came from.
// A recommendation is NOT an order and NOT a promise that a preset is best for any host: it is a fixed rule applied to numbers you can see.

const { validatePreset, diff } = require('../rotation-presets/schema');
const assign = require('../rotation-presets/assign');

const DAYS = Object.freeze(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_SCHEDULES = 20;
const MAX_EXCLUSIONS = 20;
const MAX_EXCLUDED_APPS = 2000;
// Rules of thumb for the memory verdict (fixed here, not learned): share of the limit the estimate would use.
const TIGHT_FROM = 0.5;
const OVER_FROM = 0.8;

class IntelError extends Error {}
const bad = (m) => { throw new IntelError(m); };
const minutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
const cleanName = (v, what) => { const s = typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim() : ''; if (!s || s.length > 40) bad(what + ' needs a name of 1 to 40 characters.'); return s; };

// ---- schedules: local windows that say WHEN a preset should be the one in force. They are data; nothing here applies them. ----
function cleanSchedule(input, id) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) bad('a schedule must be an object.');
    const allowed = ['name', 'days', 'from', 'to', 'preset', 'target'];
    const extra = Object.keys(input).filter((k) => !allowed.includes(k));
    if (extra.length) bad('schedule: unknown field "' + String(extra[0]).slice(0, 30) + '".');
    const name = cleanName(input.name, 'A schedule');
    if (!Array.isArray(input.days) || !input.days.length || input.days.length > 7 || input.days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) bad('days must be a list of numbers 0 (Monday) to 6 (Sunday).');
    const days = [...new Set(input.days)].sort((a, b) => a - b);
    if (typeof input.from !== 'string' || typeof input.to !== 'string' || !TIME_RE.test(input.from) || !TIME_RE.test(input.to) || input.from === input.to) bad('from and to must be different times as HH:MM (24 hours).');
    const target = input.target === undefined ? 'group:all' : input.target;
    if (!assign.parseTarget(target)) bad('target must be "group:NAME" or "account:ID" (16 hex characters).');
    let preset; try { preset = validatePreset(input.preset); } catch (err) { bad('the preset of the schedule: ' + err.message); }
    return { id, name, days, from: input.from, to: input.to, target, preset };
}

// A window that crosses midnight belongs to the day it starts on and runs into the next one.
function segments(s) {
    const out = [];
    const a = minutes(s.from); const b = minutes(s.to);
    for (const d of s.days) {
        if (b > a) out.push({ day: d, from: a, to: b });
        else { out.push({ day: d, from: a, to: 1440 }); out.push({ day: (d + 1) % 7, from: 0, to: b }); }
    }
    return out;
}

// Two windows on the same target that overlap while their presets set the same key to different values. First one in the list wins in the preview.
function scheduleConflicts(schedules) {
    const out = [];
    for (let i = 0; i < schedules.length; i++) {
        for (let j = i + 1; j < schedules.length; j++) {
            const x = schedules[i]; const y = schedules[j];
            if (x.target !== y.target) continue;
            const overlap = segments(x).some((p) => segments(y).some((q) => p.day === q.day && p.from < q.to && q.from < p.to));
            if (!overlap) continue;
            const sx = assign.toGroupSettings(x.preset.settings).settings; const sy = assign.toGroupSettings(y.preset.settings).settings;
            const keys = Object.keys(sx).filter((k) => k in sy && JSON.stringify(sx[k]) !== JSON.stringify(sy[k]));
            out.push({ kind: keys.length ? 'overlap-different' : 'overlap-same', a: x.name, b: y.name, target: x.target, keys, detail: '"' + x.name + '" and "' + y.name + '" overlap' + (keys.length ? ' and set different values for ' + keys.join(', ') + '; the first in the list is shown as in force' : ' with the same values') });
        }
    }
    return out;
}

// Which schedule is in force at a given weekday and time, per target (first match in list order).
function activeAt(schedules, day, hhmm) {
    if (!Number.isInteger(day) || day < 0 || day > 6 || typeof hhmm !== 'string' || !TIME_RE.test(hhmm)) bad('give a day (0 to 6) and a time HH:MM.');
    const m = minutes(hhmm); const by = {};
    for (const s of schedules) { if (!(s.target in by) && segments(s).some((p) => p.day === day && p.from <= m && m < p.to)) by[s.target] = { schedule: s.name, preset: s.preset.name }; }
    return { day: DAYS[day], time: hhmm, inForce: by };
}

// Hours per week a target has a schedule, and the days with none (the default settings apply then).
function coverage(schedules) {
    const by = {};
    for (const s of schedules) {
        const b = by[s.target] || (by[s.target] = Array.from({ length: 7 }, () => []));
        for (const p of segments(s)) b[p.day].push([p.from, p.to]);
    }
    return Object.keys(by).map((target) => {
        let covered = 0; const empty = [];
        by[target].forEach((ranges, day) => {
            ranges.sort((a, b) => a[0] - b[0]);
            let end = 0; let sum = 0;
            for (const [f, t] of ranges) { const from = Math.max(f, end); if (t > from) { sum += t - from; end = t; } }
            covered += sum;
            if (sum === 0) empty.push(DAYS[day]);
        });
        return { target, hoursPerWeek: Math.round((covered / 60) * 10) / 10, daysWithoutSchedule: empty };
    });
}

// ---- exclusion rules: AppIDs the owner never wants played, checked against a preset ----
function cleanExclusion(input, id) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) bad('a rule must be an object.');
    const extra = Object.keys(input).filter((k) => !['name', 'appids', 'reason'].includes(k));
    if (extra.length) bad('rule: unknown field "' + String(extra[0]).slice(0, 30) + '".');
    const name = cleanName(input.name, 'A rule');
    if (!Array.isArray(input.appids) || !input.appids.length || input.appids.length > MAX_EXCLUDED_APPS) bad('appids must be a list of 1 to ' + MAX_EXCLUDED_APPS + ' AppIDs.');
    const appids = [];
    for (const a of input.appids) { if (!Number.isInteger(a) || a < 1 || a > 0xffffffff) bad('appids must be whole positive numbers.'); if (!appids.includes(a)) appids.push(a); }
    const reason = typeof input.reason === 'string' ? input.reason.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 120) : '';
    return { id, name, appids, reason };
}

// For a preset: excluded games it would still play (in selectedApps), and rules it does not carry in its own excludeApps.
function exclusionReport(preset, rules) {
    const idle = (preset.settings && preset.settings.idle) || {};
    const selected = new Set(idle.selectedApps || []); const excluded = new Set(idle.excludeApps || []);
    const out = [];
    for (const r of rules) {
        const played = idle.mode === 'selected' ? r.appids.filter((a) => selected.has(a)) : [];
        const missing = idle.mode === 'selected' ? [] : r.appids.filter((a) => !excluded.has(a));
        if (played.length) out.push({ rule: r.name, kind: 'would-play-excluded', appids: played.slice(0, 50), count: played.length, detail: 'the preset selects ' + played.length + ' game(s) this rule excludes' });
        if (missing.length) out.push({ rule: r.name, kind: 'not-in-excludeApps', appids: missing.slice(0, 50), count: missing.length, detail: idle.mode === 'selected' ? '' : missing.length + ' game(s) of this rule are not in the preset\'s excludeApps, so the preset would idle them' });
    }
    return out;
}

// ---- compare two presets: what differs and what the arithmetic of each says ----
function compare(a, b, games) {
    const sa = assign.simulate(a.settings, { games }); const sb = assign.simulate(b.settings, { games });
    const rows = diff(a.settings, b.settings);
    const d = (k) => Math.round((sb[k] - sa[k]) * 100) / 100;
    return {
        a: a.name, b: b.name, games, differences: rows,
        a_sim: sa, b_sim: sb,
        delta: { batches: d('batches'), cycleHours: d('cycleHours'), activeHoursPerDay: d('activeHoursPerDay'), hoursPerGamePerDay: d('hoursPerGamePerDay') },
        note: 'Differences are setting by setting; the simulations are arithmetic on the numbers in each preset and the game count you gave, not measurements.'
    };
}

// ---- host load: a LINEAR extrapolation from what is measured now. Memory does not really scale this neatly; the result says so. ----
function loadEstimate(preset, { snapshot, profile, accounts, currentBatch }) {
    const idle = (preset.settings && preset.settings.idle) || {};
    const batch = idle.batchSize || assign.DEFAULTS.batchSize;
    const rss = snapshot && snapshot.process ? snapshot.process.rssBytes : null;
    const limits = [];
    if (profile && profile.totalMemoryBytes) limits.push({ source: 'machine memory', bytes: profile.totalMemoryBytes });
    if (profile && profile.container && profile.container.memoryLimitBytes) limits.push({ source: 'container limit', bytes: profile.container.memoryLimitBytes });
    const limit = limits.length ? limits.reduce((m, x) => (x.bytes < m.bytes ? x : m)) : null;
    const out = { newBatchSize: batch, currentBatchSize: currentBatch || null, accountsSeen: accounts, measured: { coreRssBytes: rss }, limit, basis: 'linear scaling of the program\'s current memory with batch size', verdict: 'unknown', estimateBytes: null, assumptions: [] };
    if (rss === null) { out.assumptions.push('The program\'s memory is not available right now, so nothing is estimated.'); return out; }
    if (!Number.isInteger(currentBatch) || currentBatch < 1 || currentBatch > 32) { out.assumptions.push('Tell the current batch size (1 to 32) to scale from; without it only the current figure is shown.'); return out; }
    out.estimateBytes = Math.round(rss * (batch / currentBatch));
    out.assumptions.push('Assumes memory grows in proportion to batch size, which it does not exactly (a fixed part stays); read the result as a rough direction.');
    out.assumptions.push('History is not read here: this uses one reading taken now (Resource History keeps the history).');
    if (limit) {
        const share = out.estimateBytes / limit.bytes;
        out.shareOfLimit = Math.round(share * 1000) / 1000;
        out.verdict = share >= OVER_FROM ? 'over' : (share >= TIGHT_FROM ? 'tight' : 'fits');
    } else out.assumptions.push('No memory limit is known, so no verdict.');
    return out;
}

// ---- recommendations: fixed rules, each with the numbers it used. Never an order. ----
function recommend(preset, ctx) {
    const { games, farm = [], load = null, exclusions = [] } = ctx;
    const out = []; const add = (id, severity, text, because) => out.push({ id, severity, text, because, isOrder: false });
    const idle = (preset.settings && preset.settings.idle) || {};
    let sim = null;
    if (Number.isInteger(games) && games >= 1) {
        sim = assign.simulate(preset.settings, { games });
        if (sim.cycleHours > 168) add('long-cycle', 'warn', 'One full rotation takes ' + Math.round(sim.cycleHours) + ' h. A larger batch or fewer games would shorten it.', [{ source: 'preset', value: 'batchSize ' + sim.batchSize + ', rotateHours ' + sim.rotateHours }, { source: 'your game count', value: games }, { source: 'arithmetic', value: sim.batches + ' batches' }]);
        if (sim.activeHoursPerDay < 6) add('short-window', 'info', 'The active window is ' + sim.activeHoursPerDay + ' h a day, so each game gets little time.', [{ source: 'preset', value: JSON.stringify(idle.activeHours || null) }]);
    }
    const errors = farm.filter((a) => a.error);
    if (errors.length) add('farm-errors', 'warn', errors.length + ' account(s) report a farm read error; fix that before judging any rotation change.', errors.slice(0, 5).map((a) => ({ source: 'farmRead', value: a.label + ': ' + String(a.error).slice(0, 60) })));
    const withDrops = farm.filter((a) => Number.isInteger(a.dropsLeft) && a.dropsLeft > 0);
    if (preset.settings.farm && preset.settings.farm.enabled === true && farm.length && withDrops.length === 0) add('farm-nothing-left', 'info', 'Farming is on in this preset, but no account reports card drops left right now.', [{ source: 'farmRead', value: farm.length + ' account(s), 0 with drops left' }]);
    if (idle.mode === 'selected' && preset.settings.farm && preset.settings.farm.enabled === true) add('farm-ignores-selection', 'info', 'Farming plays games with drops whatever is selected for idling.', [{ source: 'preset', value: 'mode selected + farm.enabled' }]);
    if (load && load.verdict === 'over') add('memory-over', 'warn', 'By the linear estimate this preset would use ' + Math.round(load.shareOfLimit * 100) + '% of the memory limit. A smaller batch size would lower it.', [{ source: 'resourceRead', value: 'program memory ' + load.measured.coreRssBytes + ' B' }, { source: 'estimate', value: load.basis }, { source: 'limit', value: load.limit.source }]);
    else if (load && load.verdict === 'tight') add('memory-tight', 'info', 'By the linear estimate this preset would use ' + Math.round(load.shareOfLimit * 100) + '% of the memory limit.', [{ source: 'resourceRead', value: 'program memory ' + load.measured.coreRssBytes + ' B' }, { source: 'estimate', value: load.basis }]);
    for (const e of exclusionReport(preset, exclusions)) add('exclusion-' + e.kind, 'warn', e.detail + ' (rule "' + e.rule + '").', [{ source: 'your exclusion rule', value: e.count + ' AppID(s)' }]);
    return { recommendations: out, usedData: { games: Number.isInteger(games) ? games : null, farmAccounts: farm.length, loadEstimate: Boolean(load && load.estimateBytes !== null), exclusionRules: exclusions.length }, rules: 'Fixed rules in this module. Nothing is learned and nothing is changed; the owner decides.', optimal: 'No claim is made that a preset is best for every host.' };
}

module.exports = { IntelError, cleanSchedule, scheduleConflicts, activeAt, coverage, cleanExclusion, exclusionReport, compare, loadEstimate, recommend, DAYS, MAX_SCHEDULES, MAX_EXCLUSIONS, TIGHT_FROM, OVER_FROM };
