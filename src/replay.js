/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Deterministic Replay (spec 12.32): a small, anonymous scenario that reproduces a SCHEDULE decision ("why did account X pause at 03:00?")
// without real tokens, logins or SteamIDs. A scenario holds the active-hours windows, the time zone, invented account names (acct1, acct2 ...),
// and a few moments with the decision expected at each. `run` computes the decisions again with the same code the program uses (src/shadow.js)
// and says where the result differs. Same scenario -> same result on every machine and every day (no clock, no network, no files read).
// Before an export is written the text goes through the secret scanner, and no real account name may appear in it; the owner reads the
// file before sharing it. The real names are never stored, so the mapping back cannot be found in the file.
// SCOPE: only the schedule window decision is replayed (what shadow.js simulates). Hour limits, goals, breaker, resource limits and Steam
// replies are NOT replayed; a scenario cannot reproduce a fault that comes from those.

const crypto = require('crypto');
const shadow = require('./shadow');
const { scanText } = require('./secret-scan');

const MAX_ACCOUNTS = 20; const MAX_STEPS = 200;
const NAME_RE = /^acct\d{1,2}$/;
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;

function windowOk(w) { return w === null || (w && typeof w === 'object' && HM.test(String(w.from)) && HM.test(String(w.to))); }
const cleanWindow = (w) => (w === null ? null : { from: w.from, to: w.to });

// config: a validated config; accounts: real names; fromMs; hours. -> { scenario, text, problems }
function exportScenario({ config, accounts, fromMs, hours = 24, note = '' }) {
    const names = [...new Set(accounts)].sort().slice(0, MAX_ACCOUNTS);
    const alias = new Map(names.map((n, i) => [n, 'acct' + (i + 1)]));
    const sc = {
        v: 1, kind: 'schedule-replay', note: String(note).slice(0, 200), timeZone: config.ui.timeZone,
        global: { activeHours: config.idle.activeHours ? cleanWindow(config.idle.activeHours) : null },
        accounts: {}, steps: []
    };
    for (const n of names) {
        const own = (config.accountSettings && config.accountSettings[n]) || {};
        sc.accounts[alias.get(n)] = own.activeHours === undefined ? {} : { activeHours: own.activeHours === null ? null : cleanWindow(own.activeHours) };
    }
    const synth = toConfig(sc);
    const times = new Set([fromMs]);
    const range = shadow.simulateRange(synth, Object.keys(sc.accounts), fromMs, { hours });
    for (const a of range.accounts) for (const c of a.changes) { const t = Date.parse(c.at); times.add(t); times.add(t - 60000); }
    for (const t of [...times].filter((t) => t >= fromMs).sort((a, b) => a - b).slice(0, MAX_STEPS)) {
        const expect = {};
        for (const a of Object.keys(sc.accounts)) expect[a] = shadow.decide(synth, a, t).decision;
        sc.steps.push({ at: new Date(t).toISOString(), expect });
    }
    const text = JSON.stringify(sc, null, 2) + '\n';
    const problems = [];
    for (const f of scanText(text)) problems.push('the scenario contains ' + f.id + ' (line ' + f.line + '); it was not written');
    const low = text.toLowerCase();
    for (const n of names) if (n.length >= 2 && low.includes(n.toLowerCase())) problems.push('a real account name appears in the scenario; it was not written');
    if (note && /[A-Za-z0-9_-]{20,}/.test(note)) problems.push('the note looks like it holds a token or key; it was not written');
    return { scenario: sc, text, problems: [...new Set(problems)] };
}

function toConfig(sc) {
    const accountSettings = {};
    for (const [n, v] of Object.entries(sc.accounts)) accountSettings[n] = v.activeHours === undefined ? {} : { activeHours: v.activeHours };
    return { idle: { activeHours: sc.global.activeHours }, accountSettings, ui: { timeZone: sc.timeZone } };
}

// Strict shape check; returns a list of problems (empty = usable).
function validate(sc) {
    const p = [];
    if (!sc || typeof sc !== 'object' || sc.v !== 1 || sc.kind !== 'schedule-replay') return ['not a schedule replay scenario (v1)'];
    if (typeof sc.timeZone !== 'string' || sc.timeZone.length > 60) p.push('timeZone is missing');
    else { try { new Intl.DateTimeFormat('en-US', { timeZone: sc.timeZone }); } catch (err) { p.push('unknown time zone'); } }
    if (!sc.global || !windowOk(sc.global.activeHours === undefined ? undefined : sc.global.activeHours)) p.push('global.activeHours is not null or {from,to} as HH:MM');
    const names = sc.accounts && typeof sc.accounts === 'object' ? Object.keys(sc.accounts) : [];
    if (!names.length || names.length > MAX_ACCOUNTS) p.push('accounts: 1 to ' + MAX_ACCOUNTS + ' needed');
    for (const n of names) {
        if (!NAME_RE.test(n)) p.push('account name "' + n.slice(0, 20) + '" must look like acct1 (real names are not allowed)');
        const w = sc.accounts[n] && sc.accounts[n].activeHours;
        if (w !== undefined && !windowOk(w)) p.push(n + ': activeHours is not null or {from,to}');
    }
    if (!Array.isArray(sc.steps) || !sc.steps.length || sc.steps.length > MAX_STEPS) p.push('steps: 1 to ' + MAX_STEPS + ' needed');
    else for (const s of sc.steps) {
        if (!s || !Number.isFinite(Date.parse(s.at))) { p.push('a step has no valid "at"'); break; }
        for (const [a, d] of Object.entries(s.expect || {})) if (!names.includes(a) || !['run', 'pause'].includes(d)) { p.push('a step expects something unknown for "' + String(a).slice(0, 20) + '"'); break; }
    }
    return p;
}

// -> { ok, problems, results: [{at, account, expected, got, match}], mismatches, fingerprint }
function run(sc) {
    const problems = validate(sc);
    if (problems.length) return { ok: false, problems, results: [], mismatches: 0, fingerprint: null };
    const cfg = toConfig(sc);
    const results = [];
    for (const s of sc.steps) {
        const t = Date.parse(s.at);
        for (const a of Object.keys(sc.accounts)) {
            const got = shadow.decide(cfg, a, t).decision;
            const expected = s.expect && s.expect[a] !== undefined ? s.expect[a] : null;
            results.push({ at: s.at, account: a, expected, got, match: expected === null ? null : expected === got });
        }
    }
    const mismatches = results.filter((r) => r.match === false).length;
    const fingerprint = crypto.createHash('sha256').update(JSON.stringify(results.map((r) => [r.at, r.account, r.got]))).digest('hex').slice(0, 16);
    return { ok: mismatches === 0, problems: [], results, mismatches, fingerprint };
}

module.exports = { exportScenario, validate, run, toConfig };
