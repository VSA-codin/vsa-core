/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const hh = require('../src/host-hardening');
const { S } = hh;

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-hh-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

const STATUS_HARD = 'Name:\tnode\nUid:\t1000\t1000\t1000\t1000\nNoNewPrivs:\t1\nSeccomp:\t2\nCapEff:\t0000000000000000\nCapBnd:\t0000000000000000\n';
const STATUS_ROOT = 'Name:\tnode\nUid:\t0\t0\t0\t0\nNoNewPrivs:\t0\nSeccomp:\t0\nCapEff:\t000001ffffffffff\nCapBnd:\t000001ffffffffff\n';

function fakeIo(files, { access = {}, env = {}, exists = [] } = {}) {
    return { platform: 'linux', env, readText: (p) => (Object.prototype.hasOwnProperty.call(files, p) ? files[p] : null), exists: (p) => exists.includes(p), access: (p) => access[p] || 'ok' };
}
const by = (res, id) => res.controls.find((c) => c.id === id);

test('parsers: /proc status, cgroup limits ("max" means none), cpu.max, cgroup chain, container kinds', () => {
    const st = hh.parseStatus(STATUS_HARD);
    assert.deepStrictEqual([st.euid, st.noNewPrivs, st.seccomp, st.capEff], [1000, true, 2, 0n]);
    assert.strictEqual(hh.parseStatus(STATUS_ROOT).capEff, 0x1ffffffffffn);
    assert.strictEqual(hh.parseStatus('garbage'), null);
    assert.strictEqual(hh.parseStatus(null), null);
    assert.strictEqual(hh.parseLimit('max\n'), Infinity);
    assert.strictEqual(hh.parseLimit('1073741824'), 1073741824);
    assert.strictEqual(hh.parseLimit('x'), null);
    assert.strictEqual(hh.parseLimit(null), null);
    assert.strictEqual(hh.parseCpuMax('50000 100000'), 0.5);
    assert.strictEqual(hh.parseCpuMax('max 100000'), Infinity);
    assert.strictEqual(hh.parseCpuMax('nope'), null);
    assert.deepStrictEqual(hh.cgroupPaths('0::/system.slice/vsa-idle.service\n'), ['/sys/fs/cgroup/system.slice/vsa-idle.service', '/sys/fs/cgroup/system.slice', '/sys/fs/cgroup']);
    assert.strictEqual(hh.containerKind({ exists: (p) => p === '/.dockerenv' }), 'docker');
    assert.strictEqual(hh.containerKind({ cgroupText: '0::/kubepods/x' }), 'kubernetes');
    assert.strictEqual(hh.containerKind({ cgroupText: '0::/user.slice' }), null);
});

test('Linux, a hardened service: every control is Enforced and the evidence says what was seen', () => {
    const io = fakeIo({
        '/proc/self/status': STATUS_HARD, '/proc/self/cgroup': '0::/system.slice/vsa-idle.service\n', '/proc/self/attr/current': 'vsa-idle (enforce)\n',
        '/sys/fs/cgroup/system.slice/vsa-idle.service/memory.max': '1073741824\n', '/sys/fs/cgroup/system.slice/vsa-idle.service/pids.max': '512\n', '/sys/fs/cgroup/system.slice/vsa-idle.service/cpu.max': '100000 100000\n'
    }, { access: { '/usr': 'readonly' }, env: { INVOCATION_ID: 'abc' } });
    const r = hh.assess(io);
    assert.ok(r.controls.every((c) => c.status === S.ENFORCED), JSON.stringify(r.controls.filter((c) => c.status !== S.ENFORCED)));
    assert.match(by(r, 'memory-limit').evidence, /1024 MB/);
    assert.match(by(r, 'mac').evidence, /vsa-idle/);
    assert.strictEqual(hh.worst(r.controls), 'ok');
});

test('Linux, a bare root shell: root is Failed, the rest is Not applied; nothing is called enforced because a file claims it', () => {
    const io = fakeIo({ '/proc/self/status': STATUS_ROOT, '/proc/self/cgroup': '0::/user.slice/session-1.scope\n', '/proc/self/attr/current': 'unconfined\n', '/sys/fs/cgroup/memory.max': 'max\n', '/sys/fs/cgroup/pids.max': 'max\n' });
    const r = hh.assess(io);
    assert.strictEqual(by(r, 'user').status, S.FAILED);
    assert.strictEqual(by(r, 'no-new-privs').status, S.NOT_APPLIED);
    assert.strictEqual(by(r, 'capabilities').status, S.FAILED);
    assert.strictEqual(by(r, 'seccomp').status, S.NOT_APPLIED);
    assert.strictEqual(by(r, 'mac').status, S.NOT_APPLIED);
    assert.strictEqual(by(r, 'read-only-system').status, S.NOT_APPLIED);
    assert.strictEqual(by(r, 'memory-limit').status, S.NOT_APPLIED);
    assert.strictEqual(by(r, 'cpu-limit').status, S.NOT_TESTED, 'no cpu.max file: not tested, not "no limit"');
    assert.strictEqual(by(r, 'service-manager').status, S.NOT_APPLIED);
    assert.strictEqual(hh.worst(r.controls), 'fail');
});

test('Linux in a container, without AppArmor and with a non-zero capability set: container row first, AppArmor Unavailable, capabilities Partial', () => {
    const st = 'Uid:\t1000\t1000\t1000\t1000\nNoNewPrivs:\t1\nSeccomp:\t2\nCapEff:\t0000000000000400\n';
    const r = hh.assess(fakeIo({ '/proc/self/status': st, '/proc/self/cgroup': '0::/\n' }, { exists: ['/.dockerenv'], access: { '/usr': 'readonly' } }));
    assert.strictEqual(r.container, 'docker');
    assert.strictEqual(r.controls[0].id, 'container');
    assert.strictEqual(by(r, 'mac').status, S.UNAVAILABLE);
    assert.strictEqual(by(r, 'capabilities').status, S.PARTIAL);
    const none = hh.assess(fakeIo({}));
    assert.strictEqual(none.controls[0].status, S.NOT_TESTED, 'an unreadable /proc is "not tested", never "fine"');
});

test('Windows and macOS: only what can be read is judged; DPAPI and Keychain are honestly Unavailable', () => {
    const w = hh.assess({ platform: 'win32', aclInspect: { ok: true } });
    assert.strictEqual(by(w, 'data-acl').status, S.ENFORCED);
    assert.strictEqual(by(w, 'dpapi').status, S.UNAVAILABLE);
    assert.strictEqual(by(hh.assess({ platform: 'win32', aclInspect: { ok: false, problems: ['Everyone can read'] } }), 'data-acl').status, S.FAILED);
    assert.strictEqual(by(hh.assess({ platform: 'win32', aclInspect: { ok: false, error: 'powershell missing' } }), 'data-acl').status, S.NOT_TESTED);
    assert.strictEqual(by(hh.assess({ platform: 'win32' }), 'data-acl').status, S.NOT_TESTED);
    assert.strictEqual(by(hh.assess({ platform: 'darwin' }), 'keychain').status, S.UNAVAILABLE);
    assert.strictEqual(hh.assess({ platform: 'freebsd' }).controls[0].status, S.UNAVAILABLE);
});

test('the real machine: assess() runs without throwing and returns controls with a status each', () => {
    const r = hh.assess();
    assert.ok(r.controls.length >= 1);
    for (const c of r.controls) assert.ok(Object.values(S).includes(c.status), c.id);
});

test('runtime file: written privately, read back; a damaged one is ignored', () => {
    const d = fs.mkdtempSync(path.join(root, 'rt-'));
    const res = hh.assess(fakeIo({ '/proc/self/status': STATUS_HARD }));
    hh.writeRuntime(d, res, { pid: 4242 });
    const back = hh.readRuntime(d);
    assert.strictEqual(back.pid, 4242);
    assert.strictEqual(back.result.controls.length, res.controls.length);
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(path.join(d, hh.FILE)).mode & 0o077, 0);
    fs.writeFileSync(path.join(d, hh.FILE), '{nope');
    assert.strictEqual(hh.readRuntime(d), null);
});

const unit = fs.readFileSync(path.join(__dirname, '..', 'deploy', 'systemd', 'vsa-idle.service'), 'utf8').split('\n').filter((l) => !l.trim().startsWith('#'));
test('shipped systemd unit: the hardening lines are present, no capabilities, resource limits set, and namespaces are NOT all forbidden (the module sandbox needs them)', () => {
    const has = (l) => unit.some((x) => x.trim() === l);
    for (const l of ['NoNewPrivileges=true', 'ProtectSystem=strict', 'PrivateTmp=true', 'PrivateDevices=true', 'CapabilityBoundingSet=', 'RestrictSUIDSGID=true', 'LockPersonality=true', 'ProtectKernelTunables=true', 'SystemCallArchitectures=native', 'TasksMax=512', 'UMask=0077']) assert.ok(has(l), l);
    assert.ok(!has('RestrictNamespaces=true'), 'RestrictNamespaces=true would stop bubblewrap');
    const ns = unit.find((x) => x.startsWith('RestrictNamespaces='));
    assert.ok(ns && /\buser\b/.test(ns) && /\bmnt\b/.test(ns) && /\bpid\b/.test(ns) && /\bnet\b/.test(ns), ns);
    assert.ok(!unit.some((x) => /^(ProtectHome|User)=root/.test(x.trim())));
});

test('shipped compose file: read-only root, all capabilities dropped, no-new-privileges, memory / process / CPU limits, port on 127.0.0.1 only, no docker socket', () => {
    const c = fs.readFileSync(path.join(__dirname, '..', 'docker-compose.yml'), 'utf8').split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
    for (const re of [/read_only:\s*true/, /cap_drop:\s*\n\s*- ALL/, /no-new-privileges:true/, /pids_limit:\s*\d+/, /mem_limit:\s*\d+m/, /cpus:\s*[\d.]+/, /"127\.0\.0\.1:8787:8787"/, /user:\s*node/]) assert.match(c, re, String(re));
    assert.doesNotMatch(c, /docker\.sock/);
    assert.doesNotMatch(c, /privileged:\s*true/);
    assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '..', 'Dockerfile'), 'utf8'), /^USER root/m);
});

test('CLI "hardening" shows the shell and the service state (from its file), --json is valid; a service file of a dead process is labelled as such; doctor has the row', () => {
    const d = fs.mkdtempSync(path.join(root, 'cli-'));
    const BIN = path.join(__dirname, '..', 'bin', 'vsa-idle.js');
    const run = (args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', timeout: 30000, env: Object.assign({}, process.env, { VSA_IDLE_DIR: d, VSA_KEY_DIR: path.join(root, 'k-' + path.basename(d)) }) });
    const a = run(['hardening']);
    assert.strictEqual(a.status, 0, a.stderr);
    assert.match(a.stdout, /has not written its state yet/);
    assert.match(a.stdout, /THIS SHELL/);
    hh.writeRuntime(d, hh.assess(fakeIo({ '/proc/self/status': STATUS_HARD })), { pid: 2147483646 });
    const b = run(['hardening']);
    assert.match(b.stdout, /NOT running now: this is the state of its last start/);
    const j = JSON.parse(run(['hardening', '--json']).stdout);
    assert.strictEqual(j.service.running, false);
    assert.ok(Array.isArray(j.shell.controls));
    assert.match(run(['doctor', '--offline']).stdout, /Host hardening/);
});
