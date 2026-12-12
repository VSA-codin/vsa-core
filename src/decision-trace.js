/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Decision Trace (spec 12.17): a short, local explanation of WHY the program did (or, in a simulation, would do) something, as
//   event -> rule -> permission -> decision -> result
// One JSON line per decision in "decision-trace.jsonl" (mode 600). Only short labels are stored: the account is the masked label the caller
// passes (never a login or SteamID), tokens/codes/cookies/keys are dropped by the same cleaner the audit log uses, text is cut short.
// A line made by Shadow Mode carries "sim": true and is always shown as a SIMULATION. This file is a convenience for the owner, NOT evidence:
// it has no hash chain (the audit log has), and the newest part is kept when the file grows past its limit.

const fs = require('fs');
const path = require('path');
const { writeAtomic } = require('./atomic-write');
const { cleanData } = require('./audit-log');

const FILE = 'decision-trace.jsonl';
const DECISIONS = Object.freeze(['allow', 'deny', 'run', 'pause', 'resume', 'skip', 'defer', 'none']);
const MAX_LINES = 1000;
const KEEP_LINES = 500;

const text = (v, n) => { const c = cleanData(v === undefined || v === null ? '' : String(v)); return String(c).slice(0, n); };

function createTrace({ dir, now = () => new Date(), maxLines = MAX_LINES, keepLines = KEEP_LINES }) {
    const file = path.join(dir, FILE);
    let count = null;

    function readLines() {
        let raw = '';
        try { raw = fs.readFileSync(file, 'utf8'); } catch (err) { if (err.code === 'ENOENT') return { entries: [], damaged: 0 }; throw err; }
        const entries = []; let damaged = 0;
        for (const line of raw.split('\n')) {
            if (!line.trim()) continue;
            try { const e = JSON.parse(line); if (e && typeof e === 'object' && typeof e.ev === 'string') entries.push(e); else damaged += 1; } catch (err) { damaged += 1; }
        }
        return { entries, damaged };
    }

    // d: { event, rule, permission, decision, result, subject, simulated }. Returns the stored entry; throws on a decision outside DECISIONS.
    function record(d) {
        const decision = String((d && d.decision) || '');
        if (!DECISIONS.includes(decision)) throw new Error('decision trace: unknown decision "' + decision.slice(0, 20) + '"');
        const entry = { v: 1, t: now().toISOString(), ev: text(d.event, 40), subj: text(d.subject, 40), rule: text(d.rule, 160), perm: text(d.permission, 100), dec: decision, res: text(d.result, 120), sim: d.simulated === true };
        if (!entry.ev) throw new Error('decision trace: an event name is required');
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        fs.appendFileSync(file, JSON.stringify(entry) + '\n', { mode: 0o600 });
        try { fs.chmodSync(file, 0o600); } catch (err) { /* best effort */ }
        count = (count === null ? readLines().entries.length : count + 1);
        if (count > maxLines) {
            const keep = readLines().entries.slice(-keepLines);
            writeAtomic(file, keep.map((e) => JSON.stringify(e)).join('\n') + '\n');
            count = keep.length;
        }
        return entry;
    }

    // newest last. opts: { limit, simulated: true|false|undefined, event }
    function recent(opts = {}) {
        const { entries, damaged } = readLines();
        let list = entries;
        if (opts.simulated === true) list = list.filter((e) => e.sim);
        if (opts.simulated === false) list = list.filter((e) => !e.sim);
        if (opts.event) list = list.filter((e) => e.ev === opts.event);
        const limit = Math.max(1, Math.min(Number(opts.limit) || 30, MAX_LINES));
        return { entries: list.slice(-limit), damaged, total: entries.length };
    }

    return { record, recent, file };
}

function explain(e) {
    return (e.sim ? '[SIMULATION] ' : '') + e.t + '  ' + (e.subj ? e.subj + ': ' : '') + e.ev + ' -> rule: ' + (e.rule || '-') + ' -> permission: ' + (e.perm || '-') + ' -> ' + e.dec.toUpperCase() + ' -> ' + (e.res || '-');
}

module.exports = { createTrace, explain, DECISIONS, FILE, MAX_LINES };
