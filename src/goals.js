/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Goal hours: "idle this game until 500 h, then stop". Counted only from the minutes THIS program played the game
// (Steam's own playtime cannot be read here). Counters are kept under the masked login, like the statistics,
// in goals.json in the data folder. Nothing is sent anywhere.

const fs = require('fs');
const path = require('path');

const MAX_ACCOUNTS = 64;
const MAX_APPS_PER_ACCOUNT = 400;

const asId = (key) => (key === '*' ? '*' : Number(key));

function createGoals({ file, now = Date.now }) {
    let minutes = {};   // { "ab***d": { "730": 123.5 } }
    let announced = {}; // { "ab***d": ["730"] }: goals already reported as reached
    let dirty = false;

    try {
        const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (raw && typeof raw === 'object') {
            minutes = clean(raw.minutes, (v) => Number.isFinite(v) && v >= 0);
            announced = clean(raw.announced, (v) => v === true);
        }
    } catch (err) { /* first run or unreadable: start empty */ }

    function clean(input, ok) {
        const out = {};
        if (!input || typeof input !== 'object') return out;
        for (const [label, apps] of Object.entries(input).slice(0, MAX_ACCOUNTS)) {
            if (!apps || typeof apps !== 'object') continue;
            for (const [appid, value] of Object.entries(apps).slice(0, MAX_APPS_PER_ACCOUNT)) {
                if ((appid === '*' || /^[1-9]\d{0,9}$/.test(appid)) && ok(value)) (out[label] = out[label] || {})[appid] = value;
            }
        }
        return out;
    }

    // The key '*' is the whole account ("stop the account after N hours"): add(label, { '*': 1 }, ['*'], 1).

    // Adds `amount` minutes of play to every game in `appids` that has a goal for this account.
    function add(label, goals, appids, amount) {
        if (!goals || !(amount > 0) || !(amount <= 60)) return;
        const bucket = (minutes[label] = minutes[label] || {});
        for (const appid of appids) {
            const key = String(appid);
            if (!Object.prototype.hasOwnProperty.call(goals, key)) continue;
            bucket[key] = (bucket[key] || 0) + amount;
            dirty = true;
        }
    }

    const played = (label, appid) => ((minutes[label] || {})[String(appid)] || 0);

    // App IDs whose goal is reached (counter >= goal hours).
    function completed(label, goals) {
        if (!goals) return [];
        return Object.keys(goals).filter((key) => played(label, key) >= goals[key] * 60).map(asId);
    }

    // Reached goals that have not been announced yet; marks them announced. A goal that was raised above the
    // counter is "un-announced" so reaching it again is reported again.
    function takeNewlyCompleted(label, goals) {
        const done = new Set(completed(label, goals).map(String));
        const was = announced[label] || {};
        const next = {};
        const fresh = [];
        for (const key of done) {
            next[key] = true;
            if (!was[key]) fresh.push(asId(key));
        }
        const same = Object.keys(was).length === Object.keys(next).length && fresh.length === 0;
        if (!same) {
            if (Object.keys(next).length) announced[label] = next; else delete announced[label];
            dirty = true;
        }
        return fresh;
    }

    // For the panel: [{ appid, hours (goal), playedHours }]
    function progress(label, goals) {
        return Object.keys(goals || {}).filter((key) => key !== '*').map((key) => ({ appid: Number(key), hours: goals[key], playedHours: Math.round(played(label, key) / 6) / 10 }));
    }

    function reset(label, appid) {
        if (minutes[label]) { delete minutes[label][String(appid)]; dirty = true; }
        if (announced[label]) { delete announced[label][String(appid)]; dirty = true; }
    }

    function forget(label) {
        if (minutes[label] || announced[label]) { delete minutes[label]; delete announced[label]; dirty = true; }
    }

    function save() {
        if (!dirty) return;
        fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
        const tmp = file + '.tmp-' + process.pid;
        fs.writeFileSync(tmp, JSON.stringify({ version: 1, minutes, announced }) + '\n', { encoding: 'utf8', mode: 0o600 });
        try { fs.chmodSync(tmp, 0o600); } catch (err) { /* best effort */ }
        fs.renameSync(tmp, file);
        dirty = false;
    }

    function has(label) { return Boolean(minutes[label] || announced[label]); }

    return { add, completed, takeNewlyCompleted, progress, reset, forget, has, save, played };
}

module.exports = { createGoals };
