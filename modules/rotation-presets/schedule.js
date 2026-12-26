/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Time windows for presets (spec 23.4, "time scheduling"). A window says: this preset is MEANT for this group or account on these weekdays
// between these two times (it may run past midnight). This module cannot change configuration, so nothing is applied: the schedule answers
// "which preset is meant now, and when does that change", warns where two windows meet on one target, and writes the text you paste or import yourself.
// All functions are pure; time comes in as a number.

const assign = require('./assign');

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const MAX_WINDOWS = 100;
const DAYS = Object.freeze(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
const mins = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const fmtCache = new Map();

class ScheduleError extends Error { constructor(m) { super(m); this.name = 'ScheduleError'; } }
const bad = (m) => { throw new ScheduleError(m); };

function validZone(tz) {
    if (typeof tz !== 'string' || !tz || tz.length > 60 || /[\u0000-\u001f]/.test(tz)) return false;
    try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch (e) { return false; }
}

// -> { day: 0..6 (0 = Sunday), minute: 0..1439 } in the zone
function localParts(ms, tz) {
    let f = fmtCache.get(tz);
    if (!f) { f = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); fmtCache.set(tz, f); }
    const p = {}; for (const x of f.formatToParts(new Date(ms))) p[x.type] = x.value;
    return { day: DAYS.indexOf(p.weekday), minute: Number(p.hour) * 60 + Number(p.minute) };
}

function cleanWindow(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) bad('The window is not an object.');
    if (typeof input.presetId !== 'string' || !input.presetId) bad('Choose a preset.');
    if (!assign.parseTarget(input.target)) bad('target must be "group:NAME" or "account:" and the 16-character account id.');
    if (!Array.isArray(input.days) || !input.days.length || input.days.length > 7 || input.days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) bad('days: a list of weekdays, 0 (Sunday) to 6 (Saturday).');
    if (typeof input.from !== 'string' || !TIME_RE.test(input.from) || typeof input.to !== 'string' || !TIME_RE.test(input.to)) bad('from and to must look like 22:30.');
    if (input.from === input.to) bad('from and to are the same time; for a whole day choose two windows or pick 00:00 to 23:59.');
    const label = typeof input.label === 'string' ? input.label.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 60) : '';
    return { presetId: input.presetId, target: input.target, days: [...new Set(input.days)].sort((a, b) => a - b), from: input.from, to: input.to, label };
}

// Is the window in force at this local moment? A window that runs past midnight belongs to the weekday on which it STARTS.
function isActive(w, { day, minute }) {
    const f = mins(w.from); const t = mins(w.to);
    if (f < t) return w.days.includes(day) && minute >= f && minute < t;
    return (w.days.includes(day) && minute >= f) || (w.days.includes((day + 6) % 7) && minute < t);
}

// -> { at, byTarget: { target: { presetId, windowId, conflict: [windowId...] } } }
function resolve(windows, ms, tz) {
    const parts = localParts(ms, tz);
    const byTarget = {};
    for (const w of windows) {
        if (!isActive(w, parts)) continue;
        const e = byTarget[w.target];
        if (!e) byTarget[w.target] = { presetId: w.presetId, windowId: w.id, conflict: [] };
        else if (e.presetId !== w.presetId) e.conflict.push(w.id);
    }
    return { at: ms, zone: tz, local: parts, byTarget };
}

// The next minute (within 8 days) at which the preset meant for the target changes -> { at, from: presetId|null, to: presetId|null } | null
function nextChange(windows, target, ms, tz) {
    const now = resolve(windows, ms, tz).byTarget[target];
    const cur = now ? now.presetId : null;
    const start = Math.floor(ms / 60000) * 60000;
    for (let i = 1; i <= 8 * 1440; i++) {
        const t = start + i * 60000;
        const r = resolve(windows, t, tz).byTarget[target];
        const p = r ? r.presetId : null;
        if (p !== cur) return { at: t, from: cur, to: p };
    }
    return null;
}

// Pairs of windows for the same target whose times overlap on some weekday, with different presets.
function overlaps(windows) {
    const out = [];
    const spans = (w) => { const f = mins(w.from); const t = mins(w.to); const s = []; for (const d of w.days) { if (f < t) s.push([d * 1440 + f, d * 1440 + t]); else { s.push([d * 1440 + f, d * 1440 + 1440]); s.push([((d + 1) % 7) * 1440, ((d + 1) % 7) * 1440 + t]); } } return s; };
    for (let i = 0; i < windows.length; i++) for (let j = i + 1; j < windows.length; j++) {
        const a = windows[i]; const b = windows[j];
        if (a.target !== b.target || a.presetId === b.presetId) continue;
        if (spans(a).some(([s1, e1]) => spans(b).some(([s2, e2]) => s1 < e2 && s2 < e1))) out.push([a.id, b.id]);
    }
    return out;
}

const describe = (w) => w.days.map((d) => DAYS[d]).join(',') + ' ' + w.from + '-' + w.to + (mins(w.from) > mins(w.to) ? ' (until the next day)' : '');

module.exports = { cleanWindow, resolve, nextChange, overlaps, validZone, localParts, isActive, describe, ScheduleError, MAX_WINDOWS, DAYS };
