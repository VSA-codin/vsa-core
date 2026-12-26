/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Global Policy Engine (spec 12.18): one versioned, declarative list of rules, evaluated against the real config and facts.
// NOT a scripting language: every rule is a named check written in this file; the owner chooses only a MODE for each:
//   enforce  a violation is blocking (config apply refuses, `policy check` exits 3)
//   warn     a violation is reported, nothing is blocked
//   off      the rule is not evaluated; needs a written reason (20+ characters), which is kept and audited
// Two kinds of rule, kept apart:
//   check    evaluated from config/facts on this machine (can pass, be violated, or be unknown when the fact is missing)
//   built-in a guarantee held by the code itself (cannot be switched off here); it names the test file that proves it, and the engine verifies
//            that the file exists. "Built-in" is a statement about this program's code, not about the host.
// What the engine does NOT do: stop an already running service, change the sandbox, or look at other programs on the machine.
// Files: policy.json (current, with a revision number) and policy-history/ (the last 10 earlier revisions, for rollback).

const fs = require('fs');
const path = require('path');
const { writeAtomic } = require('./atomic-write');

const FILE = 'policy.json';
const HIST = 'policy-history';
const KEEP = 10;
const MODES = Object.freeze(['enforce', 'warn', 'off']);
const COMMUNITY_CAPS = Object.freeze(['farmRead', 'statsRead', 'accountStatusRead']);
// Read-only views a module may hold: the three above plus resource metrics and the read-only File Access Broker.
const READ_VIEW_CAPS = Object.freeze([...COMMUNITY_CAPS, 'resourceRead', 'fileRead', 'gameMetadata']);
// Brokered grants: not read-only, but every use goes through a Core broker that enforces its own limits (hosts you granted, public events only,
// 30 a minute). They pass this rule and are NAMED in the detail so they are never invisible; the broker rules below carry the guarantees.
const BROKERED_CAPS = Object.freeze(['network', 'events', 'deliver']);
const isLoopback = (h) => { const x = String(h).toLowerCase(); return x === '127.0.0.1' || x === 'localhost' || x === '::1' || x === '[::1]' || /^127\./.test(x); };

// ok: true/false/null (null = cannot be known from the given facts)
const RULES = Object.freeze([
    { id: 'panel-local-only', kind: 'check', title: 'The web panel is never public', default: 'enforce', why: 'The panel holds the controls for every account; it listens on this machine only (reach it through an SSH tunnel or a local TLS proxy).',
        check: (f) => { const w = f.config && f.config.web; if (!w) return { ok: null, detail: 'no config' }; return w.enabled && !isLoopback(w.host) ? { ok: false, detail: 'web.host is "' + w.host + '"' } : { ok: true, detail: w.enabled ? 'panel on ' + w.host : 'panel off' }; } },
    { id: 'outside-modules-sandboxed', kind: 'check', title: 'Modules from outside run only in a verified system sandbox', default: 'enforce', why: 'A module nobody here wrote may run only where the operating system itself blocks network, other processes and the home folder.',
        check: (f) => { const n = ((f.config && f.config.modules) || []).length; if (!n) return { ok: true, detail: 'no module configured' }; if (!f.sandboxLevel) return { ok: null, detail: n + ' module(s) configured; the sandbox self-test was not run (vsa-idle sandbox check)' }; return f.sandboxLevel === 'supported' ? { ok: true, detail: 'sandbox self-test passed' } : { ok: false, detail: n + ' module(s) configured but the sandbox is "' + f.sandboxLevel + '"' }; } },
    { id: 'module-grants-read-only', kind: 'check', title: 'Modules hold read-only or brokered grants only', default: 'enforce', why: 'A module may be given read-only views (' + READ_VIEW_CAPS.join(', ') + ') and brokered grants (' + BROKERED_CAPS.join(', ') + ': every use goes through a Core broker with its own limits); tokens, sessions and Guard secrets are never handed out.',
        check: (f) => { const bad = []; const brokered = []; for (const m of (f.config && f.config.modules) || []) for (const g of m.grant || []) { if (READ_VIEW_CAPS.includes(g)) continue; if (BROKERED_CAPS.includes(g)) brokered.push(path.basename(String(m.path)) + ': ' + g); else bad.push(m.path + ': ' + g); } return bad.length ? { ok: false, detail: bad.slice(0, 3).join('; ') } : { ok: true, detail: 'all configured grants are read-only views or brokered' + (brokered.length ? ' (brokered: ' + brokered.slice(0, 6).join(', ') + ')' : '') }; } },
    { id: 'external-reports-off', kind: 'check', title: 'No report or backup leaves this machine', default: 'warn', why: 'Messages to a chat bot and a backup sent there are the only data this program can send out on its own; they stay off unless you turned them on.',
        check: (f) => { const t = f.config && f.config.notify && f.config.notify.telegram; if (!f.config) return { ok: null, detail: 'no config' }; const on = t && (t.enabled || t.sendBackup); return on ? { ok: false, detail: 'chat messages are ON' + (t.sendBackup ? ' and the backup is sent there (encrypted)' : '') } : { ok: true, detail: 'off' }; } },
    { id: 'strict-offline-available', kind: 'check', title: 'Strict Offline is on', default: 'off', reason: 'Not every installation can run offline; the rule exists so an owner who wants it can enforce it.', why: 'With Strict Offline the program makes no network connection except those you explicitly use.',
        check: (f) => (f.config ? (f.config.strictOffline ? { ok: true, detail: 'on' } : { ok: false, detail: 'off' }) : { ok: null, detail: 'no config' }) },
    { id: 'secrets-never-to-modules', kind: 'built-in', title: 'Tokens and secrets are never reachable by a module', evidence: ['test/capabilities-boundary.test.js', 'test/guarantees.test.js'], why: 'Capabilities hand modules opaque ids and read-only views; tokens, sessions and Guard secrets have no capability at all.' },
    { id: 'no-hosts-no-network', kind: 'built-in', title: 'No granted host means no network', evidence: ['test/network-broker.test.js'], why: 'A module reaches the network only through the broker and only for hosts you granted.' },
    { id: 'updates-never-automatic', kind: 'built-in', title: 'Updates are never installed automatically', evidence: ['test/airgap-update.test.js'], why: 'The update check reads a file you give it and never runs its code; installing is a command you run.' },
    { id: 'mass-changes-need-confirmation', kind: 'built-in', title: 'Bulk and critical changes need a preview and a confirmation', evidence: ['test/config-preview.test.js'], why: 'Config apply shows the preview and needs --yes (and --confirm-critical for critical changes); repairs and restores are dry runs unless confirmed.' },
    { id: 'logs-have-retention', kind: 'built-in', title: 'Logs and traces have a size limit', evidence: ['test/config-preview.test.js'], why: 'The decision trace keeps the newest lines only; the in-memory log ring is bounded; config copies keep the last 10.' }
]);
const BY_ID = Object.freeze(Object.fromEntries(RULES.map((r) => [r.id, r])));
// Pairs that cannot both be switched off: removing both layers of module protection at once is refused.
const CONFLICTS = Object.freeze([['outside-modules-sandboxed', 'module-grants-read-only', 'both protections of modules from outside cannot be off at the same time']]);

function defaults() {
    const rules = {};
    for (const r of RULES) if (r.kind === 'check') rules[r.id] = r.default === 'off' ? { mode: 'off', reason: r.reason } : { mode: r.default };
    return { v: 1, rev: 0, rules };
}

// -> [problem strings]
function validate(policy) {
    const out = [];
    if (!policy || typeof policy !== 'object' || Array.isArray(policy)) return ['the policy must be an object'];
    if (policy.v !== 1) out.push('unknown policy version ' + String(policy.v).slice(0, 10));
    const rules = policy.rules;
    if (!rules || typeof rules !== 'object' || Array.isArray(rules)) return out.concat('"rules" must be an object');
    for (const [id, r] of Object.entries(rules)) {
        const def = BY_ID[id];
        if (!def) { out.push('unknown rule "' + String(id).slice(0, 40) + '"'); continue; }
        if (def.kind === 'built-in') { out.push('"' + id + '" is a built-in guarantee and has no mode'); continue; }
        if (!r || !MODES.includes(r.mode)) { out.push('"' + id + '": mode must be one of ' + MODES.join(', ')); continue; }
        if (r.mode === 'off' && !(typeof r.reason === 'string' && r.reason.trim().length >= 20)) out.push('"' + id + '": switching a rule off needs a written reason of at least 20 characters');
    }
    for (const r of RULES) if (r.kind === 'check' && !rules[r.id]) out.push('rule "' + r.id + '" is missing');
    for (const [a, b, why] of CONFLICTS) if (rules[a] && rules[b] && rules[a].mode === 'off' && rules[b].mode === 'off') out.push('conflict: ' + a + ' and ' + b + ' - ' + why);
    return out;
}

// facts: { config (validated), sandboxLevel|null, root (program folder, to find the evidence files) }
function evaluate(policy, facts) {
    const rows = [];
    for (const r of RULES) {
        if (r.kind === 'built-in') {
            const missing = (r.evidence || []).filter((e) => !(facts.root && fs.existsSync(path.join(facts.root, e))));
            rows.push({ id: r.id, title: r.title, kind: r.kind, mode: 'built-in', status: missing.length ? 'unknown' : 'built-in', blocking: false, explanation: r.why + ' Evidence: ' + r.evidence.join(', ') + (missing.length ? ' (NOT FOUND here: ' + missing.join(', ') + ')' : '') + '.' });
            continue;
        }
        const set = (policy.rules && policy.rules[r.id]) || { mode: r.default };
        if (set.mode === 'off') { rows.push({ id: r.id, title: r.title, kind: r.kind, mode: 'off', status: 'off', blocking: false, explanation: 'Off: ' + (set.reason || '(no reason)') }); continue; }
        let res; try { res = r.check(facts); } catch (err) { res = { ok: null, detail: 'the check failed: ' + String(err.message).slice(0, 80) }; }
        const status = res.ok === true ? 'pass' : res.ok === false ? 'violation' : 'unknown';
        rows.push({ id: r.id, title: r.title, kind: r.kind, mode: set.mode, status, blocking: status === 'violation' && set.mode === 'enforce', explanation: (status === 'pass' ? 'Holds. ' : status === 'violation' ? 'VIOLATED. ' : 'Cannot be known. ') + res.detail + '. Rule: ' + r.why });
    }
    return { rows, blocking: rows.filter((x) => x.blocking), violations: rows.filter((x) => x.status === 'violation'), unknown: rows.filter((x) => x.status === 'unknown') };
}

function read(dir) {
    let text;
    try { text = fs.readFileSync(path.join(dir, FILE), 'utf8'); } catch (err) { if (err.code === 'ENOENT') return { policy: defaults(), source: 'defaults', problems: [] }; throw err; }
    let policy;
    try { policy = JSON.parse(text); } catch (err) { return { policy: defaults(), source: 'damaged', problems: ['policy.json is not valid JSON; the safe defaults are used'] }; }
    const problems = validate(policy);
    return problems.length ? { policy: defaults(), source: 'invalid', problems: problems.map((p) => p + ' (the safe defaults are used)') } : { policy, source: 'file', problems: [] };
}

function historyList(dir) {
    try { return fs.readdirSync(path.join(dir, HIST)).filter((n) => /^policy-\d{6}\.json$/.test(n)).sort().map((n) => n.replace(/\.json$/, '')); } catch (err) { if (err.code === 'ENOENT') return []; throw err; }
}

// Writes a validated policy as the next revision; the current one is kept in policy-history/. -> { ok, rev, problems }
function save(dir, next, now = () => new Date()) {
    const problems = validate(next);
    if (problems.length) return { ok: false, problems };
    const cur = read(dir);
    const rev = (cur.source === 'file' ? cur.policy.rev : 0) + 1;
    if (cur.source === 'file') {
        fs.mkdirSync(path.join(dir, HIST), { recursive: true, mode: 0o700 });
        writeAtomic(path.join(dir, HIST, 'policy-' + String(cur.policy.rev).padStart(6, '0') + '.json'), JSON.stringify(cur.policy, null, 2) + '\n');
        for (const old of historyList(dir).slice(0, -KEEP)) { try { fs.rmSync(path.join(dir, HIST, old + '.json'), { force: true }); } catch (err) { /* keep going */ } }
    }
    const out = Object.assign({}, next, { rev, savedAt: now().toISOString() });
    writeAtomic(path.join(dir, FILE), JSON.stringify(out, null, 2) + '\n');
    return { ok: true, rev };
}

// Changes one rule. -> { ok, rev, problems }
function setMode(dir, id, mode, reason, now) {
    const def = BY_ID[id];
    if (!def) return { ok: false, problems: ['unknown rule "' + String(id).slice(0, 40) + '"'] };
    const cur = JSON.parse(JSON.stringify(read(dir).policy));
    cur.rules[id] = mode === 'off' ? { mode, reason: String(reason || '') } : { mode };
    return save(dir, cur, now);
}

function rollback(dir, rev = null, now) {
    const list = historyList(dir);
    if (!list.length) return { ok: false, problems: ['there is no earlier revision'] };
    const name = rev === null ? list[list.length - 1] : 'policy-' + String(rev).padStart(6, '0');
    if (!list.includes(name)) return { ok: false, problems: ['no revision ' + String(rev).slice(0, 10) + ' (see: vsa-idle policy history)'] };
    const old = JSON.parse(fs.readFileSync(path.join(dir, HIST, name + '.json'), 'utf8'));
    delete old.rev; delete old.savedAt;
    return save(dir, old, now);
}

module.exports = { RULES, CONFLICTS, MODES, defaults, validate, evaluate, read, save, setMode, rollback, historyList, FILE, HIST };
