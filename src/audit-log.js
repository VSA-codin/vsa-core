/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Tamper-evident audit log (spec 12.20). A local record of the operations that matter for security: installs and approvals, grants and
// withdrawals, API tokens, panel people, Vault and recovery operations, backup and restore, lockdown. One JSON line per event in
// "audit-log.jsonl" (mode 600): schema version, number, time, event, actor, a small cleaned data object, the mac of the line before it and its own.
//
// What the chain proves: nobody changed, removed or reordered a line in the MIDDLE without it showing. With the Vault key the mac is an HMAC (so
// someone who can only write this file cannot make a matching chain); without the key it is a plain SHA-256 chain and the header of each line says
// so ("m"). What it does NOT prove: cutting lines off the END, or replacing the whole file together with the key, by someone who controls this
// machine. For the end of the file, write down the anchor ("vsa-idle audit anchor": count and head hash) somewhere else and give it to
// "audit verify --anchor". The host administrator can always change local state; this log is evidence, not protection.
//
// Never written: tokens, codes, passwords, cookies, hashes, keys, full session data. Keys of that kind are dropped and long text is cut.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FILE = 'audit-log.jsonl';
const SCHEMA = 1;
const CHECKPOINT_EVERY = 50;
const MAX_LINE = 2048;
const GENESIS = '0'.repeat(64);
const SKIP_KEY = /bearer|token|secret|passw|code|cookie|hash|key|session|authorization|credential/i;
const SKIP_VALUE = /Bearer\s+[A-Za-z0-9._~+/=-]{16,}|vsa_[A-Za-z0-9_-]{20,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|vsa-enc1\.|[A-Z2-7]{4}(-[A-Z2-7]{4}){13}/;

function cleanData(value, depth = 0) {
    if (value === null || typeof value === 'number' || typeof value === 'boolean') return value;
    if (typeof value === 'string') return SKIP_VALUE.test(value) ? '[removed]' : value.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 160);
    if (depth >= 3) return '[deep]';
    if (Array.isArray(value)) return value.slice(0, 20).map((v) => cleanData(v, depth + 1));
    if (value && typeof value === 'object') {
        const out = {};
        for (const k of Object.keys(value).slice(0, 20)) { if (!SKIP_KEY.test(k)) out[k.slice(0, 40)] = cleanData(value[k], depth + 1); }
        return out;
    }
    return undefined;
}

function canon(e) { return JSON.stringify([e.v, e.n, e.t, e.ev, e.actor, e.d, e.prev, e.m]); }

function createAuditLog({ dir, vault = null, now = () => new Date() }) {
    const file = path.join(dir, FILE);
    const lockFile = file + '.lock';

    function macKey() {
        if (!vault) return null;
        try { return Buffer.from(crypto.hkdfSync('sha256', vault.keyFor('sessions').key, Buffer.alloc(0), 'vsa-audit-log-v1', 32)); } catch (err) { return null; }
    }
    const macOf = (e, key, mode) => (mode === 'hmac' ? crypto.createHmac('sha256', key).update(canon(e)).digest('hex') : crypto.createHash('sha256').update(canon(e)).digest('hex'));

    function readLines() {
        let text;
        try { text = fs.readFileSync(file, 'utf8'); } catch (err) { if (err.code === 'ENOENT') return []; throw err; }
        return text.split('\n').filter((l) => l.trim());
    }

    function withLock(fn) {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        let fd = null;
        for (let i = 0; i < 100 && fd === null; i++) {
            try { fd = fs.openSync(lockFile, 'wx', 0o600); } catch (err) {
                if (err.code !== 'EEXIST') throw err;
                try { if (Date.now() - fs.statSync(lockFile).mtimeMs > 5000) fs.unlinkSync(lockFile); } catch (e) { /* raced */ }
                const until = Date.now() + 10; while (Date.now() < until) { /* short wait */ }
            }
        }
        if (fd === null) throw new Error('The audit log is busy.');
        try { return fn(); } finally { try { fs.closeSync(fd); } catch (e) { /* closed */ } try { fs.unlinkSync(lockFile); } catch (e) { /* gone */ } }
    }

    function lastEntry(lines) {
        for (let i = lines.length - 1; i >= 0; i--) { try { return JSON.parse(lines[i]); } catch (err) { /* damaged line: the chain check reports it */ } }
        return null;
    }

    function write(ev, actor, data) {
        const lines = readLines();
        const last = lastEntry(lines);
        const key = macKey();
        const mode = key ? 'hmac' : 'sha256';
        const e = { v: SCHEMA, n: last ? last.n + 1 : 1, t: now().toISOString(), ev: String(ev).slice(0, 60), actor: String(actor || 'unknown').slice(0, 40), d: cleanData(data || {}), prev: last ? last.mac : GENESIS, m: mode };
        e.mac = macOf(e, key, mode);
        const line = JSON.stringify(e);
        if (line.length > MAX_LINE) throw new Error('Audit entry too large.');
        fs.appendFileSync(file, line + '\n', { mode: 0o600 });
        return e;
    }

    // Never throws into the caller's work: the log must not stop an operation, but a failure is reported through the return value.
    function append(ev, actor, data) {
        try {
            return withLock(() => {
                const e = write(ev, actor, data);
                if (e.n % CHECKPOINT_EVERY === 0) write('checkpoint', 'system', { count: e.n, head: e.mac });
                return { ok: true, n: e.n };
            });
        } catch (err) { return { ok: false, error: String(err.message).slice(0, 100) }; }
    }

    // anchor: "N:HEAD" kept elsewhere. Returns { ok, entries, mode, head, problems: [..] }; ok only when nothing is wrong AND nothing was left unverifiable.
    function verify({ anchor = null } = {}) {
        const lines = readLines();
        const problems = [];
        const key = macKey();
        let prev = GENESIS;
        let count = 0;
        let unverifiable = 0;
        const modes = new Set();
        for (let i = 0; i < lines.length; i++) {
            let e;
            try { e = JSON.parse(lines[i]); } catch (err) { problems.push({ line: i + 1, reason: 'not valid JSON' }); break; }
            if (!e || e.v !== SCHEMA || e.n !== i + 1) { problems.push({ line: i + 1, reason: 'number or schema is wrong (a line was removed, added or reordered)' }); break; }
            if (e.prev !== prev) { problems.push({ line: i + 1, reason: 'does not follow the line before it' }); break; }
            modes.add(e.m);
            if (e.m === 'hmac' && !key) { unverifiable++; prev = e.mac; count++; continue; }
            const { mac, ...rest } = e;
            if (macOf(rest, key, e.m) !== mac) { problems.push({ line: i + 1, reason: 'the line was changed' }); break; }
            prev = mac;
            count++;
        }
        if (anchor) {
            const m = /^(\d+):([0-9a-f]{64})$/.exec(String(anchor));
            if (!m) problems.push({ line: 0, reason: 'the anchor must look like COUNT:HEAD' });
            else if (Number(m[1]) > count) problems.push({ line: 0, reason: 'the log is shorter than the anchor says (' + count + ' < ' + m[1] + '): the end was cut off' });
            else {
                try { const at = JSON.parse(lines[Number(m[1]) - 1]); if (at.mac !== m[2]) problems.push({ line: Number(m[1]), reason: 'the entry at the anchor is not the one that was anchored' }); } catch (err) { problems.push({ line: Number(m[1]), reason: 'the anchor entry cannot be read' }); }
            }
        }
        return { ok: problems.length === 0 && unverifiable === 0, entries: count, modes: [...modes], head: prev, unverifiable, problems, anchored: Boolean(anchor) };
    }

    function list(n = 50) {
        const out = [];
        for (const l of readLines().slice(-Math.min(Math.max(n, 1), 500))) { try { const { mac, prev, ...rest } = JSON.parse(l); out.push(rest); } catch (err) { /* skip */ } }
        return out;
    }

    function anchor() {
        const v = verify();
        return { count: v.entries, head: v.head, text: v.entries + ':' + v.head, intact: v.problems.length === 0 };
    }

    // Manual export (spec: optional signature with the user's key): the entries as they are plus, when the key exists, an HMAC over count+head.
    function exportTo(target) {
        const v = verify();
        const key = macKey();
        const body = { exportedAt: now().toISOString(), schema: SCHEMA, count: v.entries, head: v.head, intact: v.problems.length === 0, entries: readLines().map((l) => { try { return JSON.parse(l); } catch (err) { return null; } }).filter(Boolean) };
        if (key) body.signature = crypto.createHmac('sha256', key).update(v.entries + ':' + v.head + ':' + body.exportedAt).digest('hex');
        fs.writeFileSync(target, JSON.stringify(body, null, 2) + '\n', { mode: 0o600 });
        return { count: v.entries, signed: Boolean(key) };
    }

    return { append, verify, list, anchor, exportTo, file, CHECKPOINT_EVERY };
}

module.exports = { createAuditLog, cleanData, FILE };
