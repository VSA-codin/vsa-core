/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Stats Studio: reports and charts over the counters VSA Core already keeps (src/stats.js). The only capability it uses is statsRead.summary():
// aggregated minutes per day and per account, with the masked labels the Stats page shows. No network, no files of its own, no logins.

const path = require('path');
const crypto = require('crypto');
const { readJson, writeJson } = require('../_shared/store');
const { build, toCsv, toJson, RANGES, COMPARE } = require('./report');
const studio = require('./studio');

const httpError = (status, message) => Object.assign(new Error(message), { status });
const CACHE_MS = 20000;

function validZone(zone) {
    if (zone === undefined || zone === null || zone === '') return 'UTC';
    if (typeof zone !== 'string' || zone.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(zone)) return 'UTC';
    try { new Intl.DateTimeFormat('en', { timeZone: zone }); return zone; } catch (err) { return 'UTC'; }
}

function create({ statsRead = null, moduleData = null, deps = {} } = {}) {
    const now = deps.now || Date.now;
    let cache = null;
    const accountCache = new Map();
    const file = moduleData ? path.join(moduleData, 'dashboards.json') : null;
    let dashboards = null;
    const newId = deps.newId || (() => 'd-' + crypto.randomBytes(5).toString('hex'));
    function loadDash() {
        if (dashboards) return dashboards;
        dashboards = [];
        if (!file) return dashboards;
        const v = readJson(file, { version: 1, dashboards: [] }).value;
        for (const d of Array.isArray(v && v.dashboards) ? v.dashboards.slice(0, studio.LIMITS.dashboards) : []) {
            try { if (typeof d.id === 'string' && /^d-[0-9a-f]{10}$/.test(d.id)) dashboards.push(Object.assign({ id: d.id }, studio.cleanDashboard({ name: d.name, widgets: d.widgets }))); } catch (e) { /* a damaged entry is dropped */ }
        }
        return dashboards;
    }
    const saveDash = () => { if (!file) throw httpError(503, 'This module has no data folder.'); writeJson(file, { version: 1, dashboards }); };

    // account totals for exactly the range asked (the 90-day call gives 90-day totals)
    async function accountsFor(days) {
        const hit = accountCache.get(days);
        if (hit && now() - hit.at < CACHE_MS) return hit.value;
        let value;
        try { value = (await statsRead.summary({ days })).accounts; } catch (err) { throw httpError(502, 'Could not read the statistics: ' + String(err && err.message ? err.message : 'failed').slice(0, 120)); }
        if (!Array.isArray(value)) throw httpError(502, 'The statistics have an unexpected shape.');
        accountCache.set(days, { at: now(), value });
        return value;
    }

    async function summary() {
        if (cache && now() - cache.at < CACHE_MS) return cache.value;
        let value;
        try { value = await statsRead.summary({ days: 90 }); } catch (err) {
            if (err && err.status === 403) throw httpError(403, 'This module was not granted statsRead. Add "grant": ["statsRead"] to its entry in config.json (or run: vsa-idle module enable stats-studio) and restart.');
            throw httpError(502, 'Could not read the statistics: ' + String(err && err.message ? err.message : 'failed').slice(0, 120));
        }
        if (!value || !Array.isArray(value.days) || !Array.isArray(value.accounts)) throw httpError(502, 'The statistics have an unexpected shape.');
        cache = { at: now(), value };
        return value;
    }

    function parse(input) {
        const days = input.days === undefined ? 14 : input.days;
        if (!RANGES.includes(days)) throw httpError(400, 'Range must be one of: ' + RANGES.join(', ') + ' days.');
        const compare = input.compare === undefined || input.compare === null || input.compare === '' ? null : input.compare;
        if (compare !== null && !Object.prototype.hasOwnProperty.call(COMPARE, compare)) throw httpError(400, 'Compare must be one of: ' + Object.keys(COMPARE).join(', ') + '.');
        return { days, compare };
    }

    async function handle({ method, route, body }) {
        if (method !== 'POST') throw httpError(405, 'Use POST.');
        const input = body && typeof body === 'object' ? body : {};
        if (route === 'report') {
            const opts = parse(input);
            const r = build(await summary(), opts);
            r.accounts = await accountsFor(opts.days);                 // totals for the asked range, not for 90 days
            return r;
        }
        if (route === 'export') {                                   // only on a click of the owner; the text goes to the browser, nowhere else
            const opts = parse(input);
            const report = build(await summary(), opts);
            report.accounts = await accountsFor(opts.days);
            const meta = { generatedAt: new Date(now()).toISOString(), timeZone: validZone(input.timeZone) };
            return input.format === 'csv' ? { text: toCsv(report, meta), format: 'csv' } : { text: toJson(report, meta), format: 'json' };
        }

        // ---- spec 23.2 ----
        if (route === 'measurements') return { measurements: studio.MEASUREMENTS, widgets: studio.WIDGETS, ranges: studio.RANGE_DAYS, limits: studio.LIMITS, templates: Object.keys(studio.TEMPLATES).map((id) => ({ id, label: studio.TEMPLATES[id].label })) };
        if (route === 'dashboards') return { dashboards: loadDash() };
        if (route === 'dashboard') {                                 // create or replace; the content is data, never run
            const clean = studio.cleanDashboard(input.dashboard);
            const list = loadDash();
            if (typeof input.id === 'string' && input.id) {
                const at = list.findIndex((d) => d.id === input.id);
                if (at === -1) throw httpError(404, 'No such dashboard.');
                list[at] = Object.assign({ id: input.id }, clean); saveDash();
                return list[at];
            }
            if (list.length >= studio.LIMITS.dashboards) throw httpError(409, 'There are ' + studio.LIMITS.dashboards + ' dashboards; delete one first.');
            const made = Object.assign({ id: newId() }, clean); list.push(made); saveDash();
            return made;
        }
        if (route === 'dashboard/delete') {
            const list = loadDash(); const at = list.findIndex((d) => d.id === input.id);
            if (at === -1) throw httpError(404, 'No such dashboard.');
            list.splice(at, 1); saveDash();
            return { ok: true };
        }
        if (route === 'dashboard/render') {
            const dash = loadDash().find((d) => d.id === input.id);
            if (!dash) throw httpError(404, 'No such dashboard.');
            const s = await summary();
            const needed = [...new Set(dash.widgets.filter((w) => w.type === 'accounts').map((w) => w.days))];
            const byRange = new Map(); for (const d of needed) byRange.set(d, await accountsFor(d));
            return { id: dash.id, name: dash.name, widgets: studio.renderDashboard(dash, s, (d) => byRange.get(d) || []) };
        }
        if (route === 'period-report') return studio.periodReport(await summary(), input.kind);
        if (route === 'goal') {                                      // a goal without saving it: how far the last N days got
            const w = (() => { try { return studio.cleanDashboard({ name: 'goal', widgets: [{ type: 'goal', measure: input.measure, days: input.days, targetHours: input.targetHours }] }).widgets[0]; } catch (e) { throw e; } })();
            const s = await summary();
            return studio.renderDashboard({ widgets: [w] }, s, () => [])[0];
        }
        if (route === 'shareable') {
            const days = input.days === undefined ? 30 : input.days;
            const s = await summary();
            const text = studio.shareable(input.template, { summary: s, accounts: await accountsFor(days), days, generatedAt: new Date(now()).toISOString() });
            return { text, template: input.template };
        }
        throw httpError(404, 'Unknown route.');
    }

    return { handle, stop() {} };
}

module.exports = { create };
