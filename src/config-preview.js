/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Configuration Preview, validated atomic apply and rollback (spec 12.17).
//
//  preview  : what a proposed config.json would change, BEFORE anything is written: a diff (secrets never shown), the accounts whose settings
//             change, the moments where the schedule would decide differently (Shadow Mode, simulated), and the changes that LOWER protection
//             or start something new ("critical"). Reads only.
//  apply    : the proposed file is validated exactly as the program validates it at start; the current file is copied to config-backups/;
//             the new content is written atomically (temporary file, fsync, rename), read back and validated again; if the read-back fails the
//             old content is put back. Nothing is applied to a RUNNING service: it reads config.json at start, so a restart is needed.
//  rollback : puts back an earlier copy (after validating it); the file replaced is copied first, so a rollback can itself be undone.
// Limits: the copies in config-backups/ hold the file as it was (sealed secrets stay sealed, a plain secret that was in the file stays plain);
// the folder is not part of "vsa-idle backup". A change of a sealed secret cannot be shown, only that it changed.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { writeAtomic } = require('./atomic-write');
const { effective, changes: effChanges } = require('./account-settings');
const { maskLogin } = require('./privacy');
const { compareAt } = require('./shadow');

const DIR = 'config-backups';
const KEEP = 10;
const SECRET_KEY = /token|passw|secret|key/i;
const MASS_ACCOUNTS = 5;
const isLoopback = (h) => { const x = String(h).toLowerCase(); return x === '127.0.0.1' || x === 'localhost' || x === '::1' || x === '[::1]' || /^127\./.test(x); };

function flatten(value, prefix = '', out = {}) {
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
        const keys = Object.keys(value);
        if (!keys.length && prefix) out[prefix] = {};
        for (const k of keys) flatten(value[k], prefix ? prefix + '.' + k : k, out);
    } else out[prefix] = value;
    return out;
}

// accountSettings.<login>.x -> accountSettings.<masked>.x (a login is half of a credential)
function display(p) {
    const m = /^accountSettings\.([^.]+)(.*)$/.exec(p);
    return m ? 'accountSettings.' + maskLogin(m[1]) + m[2] : p;
}

const show = (v) => { const s = JSON.stringify(v); return s === undefined ? '(unset)' : (s.length > 120 ? s.slice(0, 117) + '...' : s); };
const secretShape = (v) => (v === undefined ? '(not set)' : typeof v === 'string' && v.startsWith('vsa-enc1.') ? '(sealed secret)' : '(secret, set)');

// raw objects (parsed JSON). -> [{path, kind, from, to, secret}] with secrets reduced to a shape.
function diff(beforeRaw, afterRaw) {
    const a = flatten(beforeRaw || {}); const b = flatten(afterRaw || {});
    const out = [];
    for (const p of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
        const same = JSON.stringify(a[p]) === JSON.stringify(b[p]);
        if (same) continue;
        const kind = !(p in a) ? 'added' : !(p in b) ? 'removed' : 'changed';
        const secret = SECRET_KEY.test(p.split('.').pop());
        out.push({ path: display(p), kind, secret, from: secret ? secretShape(a[p]) : show(a[p]), to: secret ? secretShape(b[p]) : show(b[p]) });
    }
    return out;
}

// Changes that start something new or lower a protection, from two VALIDATED configs. -> [{level: 'critical'|'notice', text}]
function attention(before, after) {
    const out = [];
    const bw = (before && before.web) || {}; const aw = after.web;
    if (!bw.enabled && aw.enabled) out.push({ level: 'notice', text: 'the web panel is switched ON (' + aw.host + ':' + aw.port + ')' });
    if ((!before || isLoopback(bw.host)) && !isLoopback(aw.host)) out.push({ level: 'critical', text: 'the web panel would listen on ' + aw.host + ', not only on this machine' });
    if (!(bw.insecureHttp) && aw.insecureHttp) out.push({ level: 'critical', text: 'the panel is allowed to run over plain HTTP outside this machine (insecureHttp)' });
    if (before && JSON.stringify(bw.allowedHosts || []) !== JSON.stringify(aw.allowedHosts || [])) out.push({ level: 'notice', text: 'the list of host names the panel accepts changed' });
    if ((!before || before.isolateModules !== false) && after.isolateModules === false) out.push({ level: 'critical', text: 'isolateModules is false: NO module is started at all (including the 2FA page)' });
    if (before && before.strictOffline && !after.strictOffline) out.push({ level: 'critical', text: 'Strict Offline is switched off: network use is allowed again' });
    const bt = before && before.notify && before.notify.telegram; const at = after.notify && after.notify.telegram;
    if (at && at.sendBackup && !(bt && bt.sendBackup)) out.push({ level: 'critical', text: 'the daily backup would be SENT to the message bot (it leaves this machine, encrypted with your passphrase)' });
    const known = new Map(((before && before.modules) || []).map((m) => [m.path, m]));
    for (const m of after.modules || []) {
        const old = known.get(m.path);
        if (!old) out.push({ level: 'critical', text: 'a module would be started: ' + m.path + (m.grant && m.grant.length ? ' (grants: ' + m.grant.join(', ') + ')' : '') });
        else if (JSON.stringify(old.grant || []) !== JSON.stringify(m.grant || [])) out.push({ level: 'critical', text: 'the grants of the module ' + m.path + ' change: ' + JSON.stringify(old.grant || []) + ' -> ' + JSON.stringify(m.grant || []) });
    }
    return out;
}

// Accounts whose effective settings change. names: login names. -> [{account (masked), what: [..]}]
function affected(before, after, names) {
    const out = [];
    for (const n of names) {
        const ob = before.accountSettings[n]; const oa = after.accountSettings[n];
        const b = effective(before, ob); const a = effective(after, oa);
        const c = effChanges(b, a); const what = [];
        if (c.persona) what.push('persona'); if (c.farm) what.push('farming'); if (c.idle) what.push('games / rotation');
        if (JSON.stringify(b.idle.activeHours || null) !== JSON.stringify(a.idle.activeHours || null)) what.push('active hours');
        if (JSON.stringify(ob || {}) !== JSON.stringify(oa || {}) && !what.length) what.push('own overrides (limit, goals, note or group)');
        if (what.length) out.push({ account: maskLogin(n), what });
    }
    return out;
}

// validateRaw(raw) -> validated config or throws (the program's own validation, secrets opened). before/after raw objects.
// policyCheck(validatedConfig) -> result of policy-engine.evaluate (optional): rules in mode "enforce" that the proposal violates block the apply.
function preview({ beforeRaw, proposedRaw, validateRaw, accountNames = [], nowMs = Date.now(), seal = null, policyCheck = null }) {
    let after;
    try { after = validateRaw(proposedRaw); } catch (err) { return { valid: false, error: String(err && err.message || err), changes: [], affected: [], attention: [], schedule: [], mass: false, needsConfirm: true, needsCritical: false }; }
    let before = null; let beforeError = null;
    if (beforeRaw) { try { before = validateRaw(beforeRaw); } catch (err) { beforeError = String(err && err.message || err); } }
    const changes = diff(beforeRaw || {}, proposedRaw);
    const names = [...new Set([...accountNames, ...Object.keys(after.accountSettings), ...(before ? Object.keys(before.accountSettings) : [])])];
    const aff = before ? affected(before, after, names) : [];
    const att = attention(before, after);
    const plain = seal ? seal(JSON.parse(JSON.stringify(proposedRaw))).changed : [];
    const sched = before ? compareAt(before, after, names, nowMs) : [];
    let policy = null;
    if (policyCheck) { try { const r = policyCheck(after); policy = { violations: r.violations.map((x) => ({ id: x.id, mode: x.mode, explanation: x.explanation })), blocking: r.blocking.map((x) => x.id) }; } catch (err) { policy = { violations: [], blocking: [], error: String(err.message).slice(0, 80) }; } }
    return { valid: true, policy, currentInvalid: beforeError, changes, affected: aff, attention: att, schedule: sched, plainSecrets: plain, mass: aff.length >= MASS_ACCOUNTS, needsConfirm: changes.length > 0, needsCritical: att.some((x) => x.level === 'critical') };
}

// ---- history, apply, rollback ----
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const stamp = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');

function history(dir) {
    const d = path.join(dir, DIR);
    let names = [];
    try { names = fs.readdirSync(d).filter((n) => /^config-\d{8}T\d{6}Z(-\d+)?\.json$/.test(n)).sort(); } catch (err) { if (err.code !== 'ENOENT') throw err; }
    return names.map((n) => { const st = fs.statSync(path.join(d, n)); return { id: n.replace(/\.json$/, ''), bytes: st.size, at: st.mtime.toISOString() }; });
}

function backupCurrent(dir, file, now) {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch (err) { if (err.code === 'ENOENT') return null; throw err; }
    const d = path.join(dir, DIR);
    fs.mkdirSync(d, { recursive: true, mode: 0o700 });
    let id = 'config-' + stamp(now()); let n = 1;
    while (fs.existsSync(path.join(d, id + '.json'))) id = 'config-' + stamp(now()) + '-' + (n++);
    writeAtomic(path.join(d, id + '.json'), text);
    const all = history(dir);
    for (const old of all.slice(0, Math.max(0, all.length - KEEP))) { try { fs.rmSync(path.join(d, old.id + '.json'), { force: true }); } catch (err) { /* keep going */ } }
    return { id, text };
}

function parseObject(text) {
    let raw;
    try { raw = JSON.parse(text); } catch (err) { throw new Error('not valid JSON (' + err.message + ')'); }
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('the config must be a JSON object');
    return raw;
}

// -> { ok, backupId, sealed: [labels], error, rolledBack }
function apply({ file, dir, proposedText, validateRaw, seal = null, now = () => new Date() }) {
    let raw;
    try { raw = parseObject(proposedText); validateRaw(raw); } catch (err) { return { ok: false, error: String(err.message), backupId: null }; }
    let text = proposedText; let sealed = [];
    if (seal) {
        const r = seal(raw); sealed = r.changed;
        if (sealed.length) text = JSON.stringify(r.raw, null, 2) + '\n';
    }
    const bk = backupCurrent(dir, file, now);
    try {
        writeAtomic(file, text);
        validateRaw(parseObject(fs.readFileSync(file, 'utf8'))); // read back what is really on disk
    } catch (err) {
        let restored = false;
        if (bk) { try { writeAtomic(file, bk.text); restored = true; } catch (e) { /* reported below */ } }
        return { ok: false, error: 'the written file did not pass the check (' + String(err.message) + ')' + (bk ? (restored ? '; the previous content was put back' : '; the previous content could NOT be put back: copy ' + path.join(dir, DIR, bk.id + '.json') + ' to config.json by hand') : ''), backupId: bk ? bk.id : null, rolledBack: restored };
    }
    return { ok: true, backupId: bk ? bk.id : null, sealed, sha256: sha(text) };
}

function rollback({ file, dir, id = null, validateRaw, now = () => new Date() }) {
    const list = history(dir);
    if (!list.length) return { ok: false, error: 'there is no earlier copy in ' + path.join(dir, DIR) };
    const pick = id ? list.find((e) => e.id === id) : list[list.length - 1];
    if (!pick) return { ok: false, error: 'no copy with the id ' + String(id).slice(0, 40) + ' (see: vsa-idle config history)' };
    const text = fs.readFileSync(path.join(dir, DIR, pick.id + '.json'), 'utf8');
    try { validateRaw(parseObject(text)); } catch (err) { return { ok: false, error: 'that copy does not pass the check, so it was not put back (' + String(err.message) + ')' }; }
    const bk = backupCurrent(dir, file, now);
    try {
        writeAtomic(file, text);
        validateRaw(parseObject(fs.readFileSync(file, 'utf8')));
    } catch (err) {
        if (bk) { try { writeAtomic(file, bk.text); } catch (e) { /* reported */ } }
        return { ok: false, error: 'the file did not pass the check after writing (' + String(err.message) + '); the previous content was put back' };
    }
    return { ok: true, restored: pick.id, replacedSavedAs: bk ? bk.id : null };
}

module.exports = { preview, diff, attention, affected, apply, rollback, history, DIR, KEEP, MASS_ACCOUNTS };
