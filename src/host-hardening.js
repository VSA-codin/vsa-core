/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// What the operating system really enforces around THIS process (spec 12.13): who it runs as, whether it may gain privileges, which
// Linux capabilities it holds, whether a system-call filter and an AppArmor profile are active, whether the system folders are read only,
// which memory / process / CPU limits the control group sets, and whether it runs in a container. Linux facts come from the kernel's own
// view of the process (/proc/self, /sys/fs/cgroup), not from what a unit file or compose file claims. Read only; nothing is sent.
//
// An honest limit: this describes the process that runs the check. A command typed in an SSH shell describes the shell, not the
// service; the service writes its own result at start (runtime-hardening.json) and "vsa-idle hardening" shows both.
//
// Statuses: Enforced (seen in the kernel's state), Partial, Not applied (possible here, but not on), Unavailable (this system or this
// program has no such control), Not tested, Failed (a problem was seen).

const fs = require('fs');
const path = require('path');

const S = Object.freeze({ ENFORCED: 'Enforced', PARTIAL: 'Partial', NOT_APPLIED: 'Not applied', UNAVAILABLE: 'Unavailable', NOT_TESTED: 'Not tested', FAILED: 'Failed' });
const FILE = 'runtime-hardening.json';

function parseStatus(text) {
    const get = (k) => { const m = new RegExp('^' + k + ':\\s*(.+)$', 'm').exec(text || ''); return m ? m[1].trim() : null; };
    if (!get('Uid')) return null; // not a status file: nothing may be claimed from it
    const uids = (get('Uid') || '').split(/\s+/).map(Number);
    let capEff = null;
    let capBnd = null;
    try { if (get('CapEff')) capEff = BigInt('0x' + get('CapEff')); if (get('CapBnd')) capBnd = BigInt('0x' + get('CapBnd')); } catch (e) { /* unreadable */ }
    const nnp = get('NoNewPrivs');
    const sec = get('Seccomp');
    return { uid: Number.isInteger(uids[0]) ? uids[0] : null, euid: Number.isInteger(uids[1]) ? uids[1] : null, noNewPrivs: nnp === null ? null : nnp === '1', seccomp: sec === null ? null : Number(sec), capEff, capBnd };
}

// cgroup v2 limit files hold a number or "max". -> number | Infinity | null (unreadable)
function parseLimit(text) {
    const t = String(text === undefined || text === null ? '' : text).trim();
    if (t === 'max') return Infinity;
    return /^\d+$/.test(t) ? Number(t) : null;
}
function parseCpuMax(text) {
    const m = /^(max|\d+)\s+(\d+)$/.exec(String(text || '').trim());
    if (!m) return null;
    return m[1] === 'max' ? Infinity : Number(m[1]) / Number(m[2]);
}

function cgroupPaths(cgroupText) {
    const m = /^0::(\/.*)$/m.exec(cgroupText || '');
    const out = ['/sys/fs/cgroup'];
    if (!m) return out;
    let cur = '';
    for (const part of m[1].split('/').filter(Boolean)) { cur += '/' + part; out.push('/sys/fs/cgroup' + cur); }
    return out.reverse(); // the process's own group first, then its parents
}

function containerKind({ cgroupText = '', env = {}, exists = () => false }) {
    if (exists('/.dockerenv')) return 'docker';
    if (/kubepods/.test(cgroupText)) return 'kubernetes';
    if (/docker|containerd|libpod|lxc/.test(cgroupText)) return 'container';
    if (env.container) return String(env.container).slice(0, 20);
    return null;
}

const row = (id, name, status, evidence, advice = '') => ({ id, name, status, evidence, advice });

function linuxControls(io, facts) {
    const rows = [];
    const st = facts.status;
    if (!st) { rows.push(row('proc', 'Process state', S.NOT_TESTED, '/proc/self/status could not be read')); return rows; }
    rows.push(st.euid === 0
        ? row('user', 'Runs as an unprivileged user', S.FAILED, 'the process runs as root', 'run the service as its own user (deploy/systemd/vsa-idle.service has User=)')
        : row('user', 'Runs as an unprivileged user', S.ENFORCED, 'user id ' + st.euid));
    rows.push(st.noNewPrivs === true ? row('no-new-privs', 'No new privileges', S.ENFORCED, 'NoNewPrivs=1: setuid programs cannot raise the privileges of this process')
        : st.noNewPrivs === false ? row('no-new-privs', 'No new privileges', S.NOT_APPLIED, 'NoNewPrivs=0', 'systemd: NoNewPrivileges=true; Docker: security_opt no-new-privileges:true')
            : row('no-new-privs', 'No new privileges', S.NOT_TESTED, 'not reported by this kernel'));
    if (st.capEff === null) rows.push(row('capabilities', 'Linux capabilities', S.NOT_TESTED, 'not reported'));
    else if (st.capEff === 0n) rows.push(row('capabilities', 'Linux capabilities', S.ENFORCED, 'no capability is held (CapEff=0)'));
    else rows.push(row('capabilities', 'Linux capabilities', st.euid === 0 ? S.FAILED : S.PARTIAL, 'effective capabilities: 0x' + st.capEff.toString(16), 'systemd: CapabilityBoundingSet= (empty); Docker: cap_drop ALL'));
    rows.push(st.seccomp === 2 ? row('seccomp', 'System-call filter (seccomp)', S.ENFORCED, 'a filter is active')
        : st.seccomp === 0 ? row('seccomp', 'System-call filter (seccomp)', S.NOT_APPLIED, 'no filter', 'the shipped systemd unit has none yet: a filter must still allow what the module sandbox (bubblewrap) needs; not verified on a real server')
            : row('seccomp', 'System-call filter (seccomp)', S.NOT_TESTED, 'not reported'));
    const aa = facts.apparmor;
    if (aa === null) rows.push(row('mac', 'AppArmor profile', S.UNAVAILABLE, 'AppArmor is not active on this system'));
    else if (/^unconfined/.test(aa)) rows.push(row('mac', 'AppArmor profile', S.NOT_APPLIED, 'unconfined', 'no profile for this program is shipped yet'));
    else rows.push(row('mac', 'AppArmor profile', S.ENFORCED, 'profile ' + aa.slice(0, 60)));
    rows.push(facts.systemReadOnly === true ? row('read-only-system', 'System folders are read only', S.ENFORCED, 'writing to /usr is refused')
        : facts.systemReadOnly === false ? row('read-only-system', 'System folders are read only', S.NOT_APPLIED, '/usr is writable by this process', 'systemd: ProtectSystem=strict; Docker: read_only: true')
            : row('read-only-system', 'System folders are read only', S.NOT_TESTED, 'could not tell'));
    for (const [id, name, v, unit, hint] of [['memory-limit', 'Memory limit (cgroup)', facts.memory, (n) => Math.round(n / 1048576) + ' MB', 'systemd: MemoryMax=; Docker: mem_limit'], ['pids-limit', 'Process count limit (cgroup)', facts.pids, (n) => n + ' processes', 'systemd: TasksMax=; Docker: pids_limit'], ['cpu-limit', 'CPU limit (cgroup)', facts.cpu, (n) => n.toFixed(2) + ' CPU(s)', 'systemd: CPUQuota=; Docker: cpus']]) {
        if (v === null || v === undefined) rows.push(row(id, name, S.NOT_TESTED, 'the control group files cannot be read here'));
        else if (v === Infinity) rows.push(row(id, name, S.NOT_APPLIED, 'no limit set (checked this group and its parents)', hint));
        else rows.push(row(id, name, S.ENFORCED, unit(v)));
    }
    rows.push(facts.systemd ? row('service-manager', 'Started by systemd', S.ENFORCED, 'INVOCATION_ID is set: the unit file settings apply to this process') : row('service-manager', 'Started by systemd', S.NOT_APPLIED, 'not started by a systemd unit (a shell, Docker or another manager)', 'for a server: deploy/systemd/vsa-idle.service'));
    return rows;
}

// io: { platform, readText(path) -> string|null, access(path) -> 'ok'|'readonly'|'denied'|'missing', exists(path), env, uid, dataDir, aclInspect }
function assess(io = {}) {
    const platform = io.platform || process.platform;
    const readText = io.readText || ((p) => { try { return fs.readFileSync(p, 'utf8'); } catch (e) { return null; } });
    const exists = io.exists || ((p) => fs.existsSync(p));
    const env = io.env || process.env;
    const out = { platform, container: null, controls: [] };
    if (platform === 'linux') {
        const cg = readText('/proc/self/cgroup') || '';
        out.container = containerKind({ cgroupText: cg, env, exists });
        const status = parseStatus(readText('/proc/self/status'));
        const aaRaw = readText('/proc/self/attr/current');
        const apparmor = aaRaw === null || /^\s*$/.test(aaRaw) ? null : aaRaw.replace(/\0/g, '').trim();
        const accessOf = io.access || ((p) => { try { fs.accessSync(p, fs.constants.W_OK); return 'ok'; } catch (e) { return e.code === 'EROFS' ? 'readonly' : e.code === 'ENOENT' ? 'missing' : 'denied'; } });
        const usr = accessOf('/usr');
        const dirs = cgroupPaths(cg);
        const pick = (file, parse) => { let any = null; for (const d of dirs) { const v = parse(readText(d + '/' + file)); if (v === null) continue; if (any === null || v < any) any = v; } return any; };
        const facts = { status, apparmor, systemReadOnly: usr === 'missing' ? null : usr !== 'ok', memory: pick('memory.max', parseLimit), pids: pick('pids.max', parseLimit), cpu: pick('cpu.max', parseCpuMax), systemd: Boolean(env.INVOCATION_ID) };
        out.controls = linuxControls(io, facts);
        if (out.container) out.controls.unshift(row('container', 'Runs in a container', S.ENFORCED, out.container + ' (the limits above are the container\'s)'));
    } else if (platform === 'win32') {
        const acl = io.aclInspect || null;
        if (!acl) out.controls.push(row('data-acl', 'Data folder permissions (ACL)', S.NOT_TESTED, 'not looked at in this call'));
        else if (acl.ok === false) out.controls.push(row('data-acl', 'Data folder permissions (ACL)', acl.error ? S.NOT_TESTED : S.FAILED, acl.error || (acl.problems || []).slice(0, 2).join('; '), 'vsa-idle harden-acl (Windows)'));
        else out.controls.push(row('data-acl', 'Data folder permissions (ACL)', S.ENFORCED, 'only you, SYSTEM and Administrators can use it'));
        out.controls.push(row('dpapi', 'Keys protected by DPAPI', S.UNAVAILABLE, 'the Vault keys are files in their own folder; DPAPI is not used yet'));
        out.controls.push(row('service-account', 'Limited service account', S.NOT_TESTED, 'not looked at; run the service under its own limited account'));
        out.controls.push(row('firewall', 'Firewall rules', S.NOT_TESTED, 'not looked at; the program ships no rules'));
    } else if (platform === 'darwin') {
        out.controls.push(row('keychain', 'Keychain for the keys', S.UNAVAILABLE, 'the Vault keys are files in their own folder; the Keychain is not used yet'));
        out.controls.push(row('files', 'Private folders', S.NOT_TESTED, 'folders are created with owner-only permissions; no launchd service profile is shipped'));
    } else {
        out.controls.push(row('platform', 'Platform', S.UNAVAILABLE, 'no hardening profile for ' + platform));
    }
    return out;
}

const worst = (controls) => (controls.some((c) => c.status === S.FAILED) ? 'fail' : controls.some((c) => c.status === S.NOT_APPLIED || c.status === S.PARTIAL) ? 'warn' : 'ok');

// The service writes what it sees at its start, so that a shell command can show the SERVICE's state (not its own).
function writeRuntime(dir, result, { pid = process.pid, now = Date.now } = {}) {
    require('./atomic-write').writeAtomic(path.join(dir, FILE), JSON.stringify({ v: 1, pid, at: new Date(now()).toISOString(), result }) + '\n');
}
function readRuntime(dir) {
    try { const j = JSON.parse(fs.readFileSync(path.join(dir, FILE), 'utf8')); return j && j.result && Array.isArray(j.result.controls) ? j : null; } catch (e) { return null; }
}

module.exports = { assess, parseStatus, parseLimit, parseCpuMax, cgroupPaths, containerKind, worst, writeRuntime, readRuntime, S, FILE };
