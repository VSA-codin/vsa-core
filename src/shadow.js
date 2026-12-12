/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Shadow Mode (spec 12.17, 12.54): runs the schedule decisions for a given config and time WITHOUT touching any account.
// Pure: nothing here talks to Steam, writes a file or starts a timer. Every result carries simulated: true, and the text made from it says
// "SIMULATION". What is simulated: the active-hours window (own window of an account, else the global one) in the chosen time zone.
// What is NOT simulated (listed in "notSimulated", never guessed): the hour limit of an account (needs the played-hours counters), goals
// reached, a manual pause, a circuit breaker or resource limit, and whether Steam would accept the login.

const { inWindow } = require('./schedule');
const { maskLogin } = require('./privacy');

const NOT_SIMULATED = Object.freeze(['hour limit (stopAfterHours) needs the played-hours counters', 'goals already reached', 'a pause made by hand', 'resource limits and the circuit breaker', 'whether Steam would accept the sign-in']);

function windowOf(config, name) {
    const own = (config.accountSettings && config.accountSettings[name]) || {};
    return own.activeHours === undefined ? (config.idle.activeHours || null) : own.activeHours;
}

function decide(config, name, ms) {
    const window = windowOf(config, name);
    const open = inWindow(window, ms, config.ui.timeZone);
    const rule = window ? 'active hours ' + window.from + '-' + window.to + ' (' + config.ui.timeZone + ')' : 'no active hours (always on)';
    return { account: maskLogin(name), event: 'schedule-tick', rule, permission: 'own settings (no module involved)', decision: open ? 'run' : 'pause', result: 'not executed (simulation)', simulated: true, at: new Date(ms).toISOString() };
}

// accounts: login names. -> { at, rows, notSimulated }
function simulateAt(config, accounts, ms) {
    return { simulated: true, at: new Date(ms).toISOString(), rows: accounts.map((n) => decide(config, n, ms)), notSimulated: NOT_SIMULATED };
}

// Transitions between run and pause for every account over the next `hours` (step in minutes). -> { simulated, from, to, accounts: [{account, startsAs, changes: [{at, to}]}] }
function simulateRange(config, accounts, fromMs, { hours = 24, stepMinutes = 15 } = {}) {
    const h = Math.max(1, Math.min(Number(hours) || 24, 168));
    const step = Math.max(1, Math.min(Number(stepMinutes) || 15, 120)) * 60000;
    const end = fromMs + h * 3600000;
    const out = accounts.map((name) => {
        let last = decide(config, name, fromMs).decision;
        const changes = [];
        for (let t = fromMs + step; t <= end; t += step) {
            const d = decide(config, name, t).decision;
            if (d !== last) { changes.push({ at: new Date(t).toISOString(), to: d }); last = d; }
        }
        return { account: maskLogin(name), startsAs: decide(config, name, fromMs).decision, changes };
    });
    return { simulated: true, from: new Date(fromMs).toISOString(), to: new Date(end).toISOString(), hours: h, stepMinutes: step / 60000, accounts: out, notSimulated: NOT_SIMULATED };
}

// Where two configs decide differently at the same moment (used by the config preview). -> [{account, before, after, ruleBefore, ruleAfter}]
function compareAt(before, after, accounts, ms) {
    const out = [];
    for (const n of accounts) {
        const b = decide(before, n, ms); const a = decide(after, n, ms);
        if (b.decision !== a.decision) out.push({ account: b.account, before: b.decision, after: a.decision, ruleBefore: b.rule, ruleAfter: a.rule });
    }
    return out;
}

module.exports = { simulateAt, simulateRange, compareAt, decide, NOT_SIMULATED };
