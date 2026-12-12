/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Local statistics for the web panel: per account and per day, how many minutes the account was online
// and how many game-minutes were played (two games for ten minutes = twenty game-minutes).
//
// Only counters are stored (login names as written in the saved-logins folder are NOT used as keys:
// the keys are the same masked labels the panel shows). The file never leaves the machine. Nothing is sent anywhere.
// A day is a calendar day in the time zone chosen in the panel (UTC until one is chosen).

const fs = require('fs');
const path = require('path');

const KEEP_DAYS = 90;
const MAX_ACCOUNTS = 64;

function dayKey(ms, timeZone) {
    // en-CA formats as YYYY-MM-DD
    return new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
}

function createStats({ file, now = Date.now, timeZone = () => null }) {
    let days = {}; // { "2026-11-28": { "ab***d": { online: minutes, games: gameMinutes } } }
    let dirty = false;

    try {
        const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (raw && typeof raw === 'object' && raw.days && typeof raw.days === 'object') days = sanitize(raw.days);
    } catch (err) { /* first run or unreadable: start empty */ }

    function sanitize(input) {
        const out = {};
        for (const [day, accounts] of Object.entries(input)) {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !accounts || typeof accounts !== 'object') continue;
            for (const [label, v] of Object.entries(accounts).slice(0, MAX_ACCOUNTS)) {
                if (!v || !Number.isFinite(v.online) || !Number.isFinite(v.games) || v.online < 0 || v.games < 0) continue;
                (out[day] = out[day] || {})[label] = { online: v.online, games: v.games };
            }
        }
        return out;
    }

    // Adds a slice of time for one account. minutes: how long it lasted (fractions allowed).
    function record(label, online, playingCount, minutes) {
        if (!online || !(minutes > 0) || !(minutes <= 60)) return;
        const day = dayKey(now(), timeZone());
        const bucket = (days[day] = days[day] || {});
        if (!bucket[label] && Object.keys(bucket).length >= MAX_ACCOUNTS) return;
        const entry = (bucket[label] = bucket[label] || { online: 0, games: 0 });
        entry.online += minutes;
        entry.games += Math.max(0, playingCount) * minutes;
        dirty = true;
    }

    function prune() {
        const keep = Object.keys(days).sort().slice(-KEEP_DAYS);
        const set = new Set(keep);
        Object.keys(days).forEach((d) => { if (!set.has(d)) delete days[d]; });
    }

    function save() {
        if (!dirty) return;
        prune();
        fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
        const tmp = file + '.tmp-' + process.pid;
        fs.writeFileSync(tmp, JSON.stringify({ version: 1, days }) + '\n', { encoding: 'utf8', mode: 0o600 });
        try { fs.chmodSync(tmp, 0o600); } catch (err) { /* best effort */ }
        fs.renameSync(tmp, file);
        dirty = false;
    }

    // The last `count` days (oldest first), always including days without data, plus totals per account.
    function summary(count = 14) {
        const n = Math.max(1, Math.min(KEEP_DAYS, count));
        const zone = timeZone();
        const list = [];
        for (let i = n - 1; i >= 0; i--) {
            const key = dayKey(now() - i * 86400000, zone);
            const bucket = days[key] || {};
            let online = 0;
            let games = 0;
            for (const v of Object.values(bucket)) { online += v.online; games += v.games; }
            list.push({ day: key, onlineMinutes: Math.round(online), gameMinutes: Math.round(games), measured: Boolean(days[key]) });
        }
        const totals = {};
        const inRange = new Set(list.map((d) => d.day));
        for (const [day, bucket] of Object.entries(days)) {
            if (!inRange.has(day)) continue;
            for (const [label, v] of Object.entries(bucket)) {
                const t = (totals[label] = totals[label] || { onlineMinutes: 0, gameMinutes: 0 });
                t.onlineMinutes += v.online;
                t.gameMinutes += v.games;
            }
        }
        const accounts = Object.entries(totals).map(([label, t]) => ({ account: label, onlineMinutes: Math.round(t.onlineMinutes), gameMinutes: Math.round(t.gameMinutes) }))
            .sort((a, b) => b.gameMinutes - a.gameMinutes);
        return { days: list, accounts };
    }

    // Removes one account's counters from every day (by its masked label).
    function forget(label) {
        let removed = 0;
        for (const bucket of Object.values(days)) if (Object.prototype.hasOwnProperty.call(bucket, label)) { delete bucket[label]; removed++; }
        for (const day of Object.keys(days)) if (Object.keys(days[day]).length === 0) delete days[day];
        if (removed) dirty = true;
        return removed;
    }

    function has(label) { return Object.values(days).some((bucket) => Object.prototype.hasOwnProperty.call(bucket, label)); }

    return { record, save, summary, dayKey, forget, has };
}

module.exports = { createStats, dayKey, KEEP_DAYS };
