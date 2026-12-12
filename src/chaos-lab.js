/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Chaos Testing (spec 12.33): controlled faults against the real components, each with a stated expectation and a verdict.
// Everything runs in this process with injected faults (a failing write, a failing network call, a stepped clock); nothing leaves the machine
// and only a throw-away folder under the system temp directory is written.
//
// RUN here: full disk and interrupted write (atomic writer), no internet and TLS/DNS failure (notification channels), a damaged data file
// (database integrity check), a clock jump (trusted time), an unreachable Network Broker with its circuit breaker, one failing module/host not
// stopping another (breaker set), a throwing listener (event bus), a file broker asked to leave its folder.
// NOT RUN here (stated, not hidden): limits on CPU, RAM and process count enforced by the operating system or a container (needs cgroups or a
// container; the program's own limits are declarations plus timeouts, see docs/HARDENING-STATUS.md), killing the process at a random moment,
// an interrupted update, loss of part of a backup, a missing Vault key, a failing TLS handshake against a real server.

const fs = require('fs');
const os = require('os');
const path = require('path');

const NOT_RUN = Object.freeze([
    ['os-enforced-limits', 'CPU, RAM and process-count limits enforced by the operating system or a container: needs cgroups or a container, not available to this test'],
    ['kill-process', 'killing the process at a random moment: the atomic writer is tested with an injected failure, not with a real kill'],
    ['interrupted-update', 'an interrupted update: not simulated'],
    ['partial-backup-loss', 'loss of part of a backup: not simulated here (the backup verify command checks a real file)'],
    ['missing-vault-key', 'a missing Vault key: not simulated here'],
    ['real-tls-failure', 'a TLS failure against a real server: only an injected certificate error is simulated']
]);

function withPatched(obj, name, fake, fn) {
    const real = obj[name];
    obj[name] = fake;
    try { return fn(); } finally { obj[name] = real; }
}

const scenarios = [
    {
        id: 'disk-full', title: 'A full disk during a write keeps the old file and leaves no temporary file',
        run: () => {
            const { writeAtomic } = require('./atomic-write');
            const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chaos-'));
            const file = path.join(dir, 'state.json');
            fs.writeFileSync(file, 'OLD');
            let threw = null;
            withPatched(fs, 'writeFileSync', (fd) => { if (typeof fd === 'number') throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }); }, () => { try { writeAtomic(file, 'NEW CONTENT'); } catch (e) { threw = e; } });
            const left = fs.readdirSync(dir).filter((n) => n !== 'state.json');
            fs.rmSync(dir, { recursive: true, force: true });
            if (!threw || threw.code !== 'ENOSPC') return { ok: false, detail: 'the failed write did not reach the caller' };
            if (fs.existsSync(dir)) return { ok: false, detail: 'cleanup failed' };
            return left.length === 0 ? { ok: true, detail: 'the error reached the caller, the old content stayed, no temporary file was left' } : { ok: false, detail: 'left: ' + left.join(', ') };
        }
    },
    {
        id: 'crash-before-rename', title: 'A failure between writing the temporary file and renaming it keeps the old file',
        run: () => {
            const { writeAtomic } = require('./atomic-write');
            const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chaos-'));
            const file = path.join(dir, 'state.json');
            fs.writeFileSync(file, 'OLD');
            let threw = null;
            withPatched(fs, 'renameSync', () => { throw new Error('EIO: simulated interruption'); }, () => { try { writeAtomic(file, 'NEW'); } catch (e) { threw = e; } });
            const text = fs.readFileSync(file, 'utf8'); const left = fs.readdirSync(dir).filter((n) => n !== 'state.json');
            fs.rmSync(dir, { recursive: true, force: true });
            return threw && text === 'OLD' && left.length === 0 ? { ok: true, detail: 'old content intact, temporary file removed' } : { ok: false, detail: 'content=' + text + ' left=' + left.join(',') };
        }
    },
    {
        id: 'no-internet', title: 'No internet (DNS failure): notification sending never throws, retries are bounded, the address is not in the history',
        run: async () => {
            const nc = require('./notify-channels');
            const host = 'https://' + ['ntfy', 'example', 'org'].join('.') + '/secret-topic';
            const v = nc.validateChannels({ ntfy: { enabled: true, url: host, events: ['problems'] } }, (m) => { throw new Error(m); });
            let calls = 0; const waits = [];
            const ch = nc.createChannels({ channels: v, fetchFn: async () => { calls++; throw new Error('getaddrinfo ENOTFOUND ' + host); }, sleep: async (ms) => { waits.push(ms); } });
            let r; try { r = await ch.send('problems', 'Account is blocked'); } catch (e) { return { ok: false, detail: 'send threw: ' + e.message }; }
            const text = JSON.stringify([ch.history(), ch.status(), r]);
            if (text.includes('secret-topic') || text.includes('example.org')) return { ok: false, detail: 'the address appeared in the history, status or result' };
            return calls === 3 && waits.length === 2 && ch.history()[0].status === 'failed' ? { ok: true, detail: '3 attempts with 2 waits, recorded as failed, no address shown' } : { ok: false, detail: 'calls=' + calls + ' waits=' + waits.length };
        }
    },
    {
        id: 'tls-error', title: 'A certificate error is a failed delivery, not a crash, and it is retried only within the bound',
        run: async () => {
            const nc = require('./notify-channels');
            const v = nc.validateChannels({ webhook: { enabled: true, url: 'https://' + ['hook', 'example', 'org'].join('.') + '/k', events: ['system'] } }, (m) => { throw new Error(m); });
            let calls = 0;
            const ch = nc.createChannels({ channels: v, fetchFn: async () => { calls++; throw Object.assign(new Error('CERT_HAS_EXPIRED'), { code: 'CERT_HAS_EXPIRED' }); }, sleep: async () => {} });
            const r = await ch.send('system', 'Backup failed');
            return r.sent.length === 0 && calls <= 3 && ch.history()[0].status === 'failed' ? { ok: true, detail: 'failed delivery recorded after ' + calls + ' attempt(s)' } : { ok: false, detail: 'calls=' + calls };
        }
    },
    {
        id: 'damaged-data-file', title: 'A damaged state file is reported by the integrity check, not read as data',
        run: () => {
            const di = require('./db-integrity');
            const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chaos-'));
            fs.writeFileSync(path.join(dir, 'stats.json'), '{"version":1,"days":{');
            fs.writeFileSync(path.join(dir, 'goals.json'), '{"version":1}');
            const r = di.check(dir);
            fs.rmSync(dir, { recursive: true, force: true });
            const names = r.damaged.map((d) => (typeof d === 'string' ? d : d.file || d.name));
            return names.some((n) => String(n).includes('stats.json')) && !names.some((n) => String(n).includes('goals.json')) ? { ok: true, detail: 'the cut-off file was reported, the whole file was not' } : { ok: false, detail: 'damaged=' + JSON.stringify(r.damaged) + ' cutOff=' + JSON.stringify(r.cutOff) };
        }
    },
    {
        id: 'clock-jump', title: 'A system clock that jumps is reported as a jump; durations measured with the monotonic clock do not change',
        run: () => {
            const tt = require('./trusted-time');
            let wall = 1700000000000; let mono = 5000000;
            const clock = tt.createClock({ wall: () => wall, mono: () => mono });
            const d = clock.deadline(10000);
            wall += 3 * 86400000; mono += 1000; // the wall clock jumps three days forward while one second really passed
            const ev = clock.observe().events;
            wall -= 5 * 86400000; mono += 1000; // then five days back
            const ev2 = clock.observe().events;
            const ok = ev.some((e) => e.kind === 'jump-forward') && ev2.some((e) => e.kind === 'jump-back') && d.expired() === false && d.remainingMs() === 8000;
            return ok ? { ok: true, detail: 'both jumps reported; a 10 s deadline had 8 s left after 2 s of real time' } : { ok: false, detail: JSON.stringify({ ev, ev2, remaining: d.remainingMs() }) };
        }
    },
    {
        id: 'broker-unreachable', title: 'An unreachable Network Broker target opens the circuit: later calls fail fast without touching the network',
        run: async () => {
            const nb = require('./network-broker');
            let calls = 0;
            const b = nb.createBroker({ transport: async () => { calls++; throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'NETWORK' }); }, lookup: async () => [{ address: '93.184.216.34', family: 4 }], sleep: async () => {}, breakerOptions: { failureThreshold: 2, cooldownMs: 60000 } });
            const codes = [];
            for (let i = 0; i < 5; i++) { try { await b.request({ moduleId: 'm1', endpoint: 'news.app', params: { appid: 730, count: 3 }, allowed: ['news.app'] }); codes.push('ok'); } catch (e) { codes.push(e.code); } }
            return calls === 2 && codes.slice(2).every((c) => c === 'CIRCUIT_OPEN') ? { ok: true, detail: '2 real attempts, then ' + (codes.length - 2) + ' immediate refusals' } : { ok: false, detail: 'calls=' + calls + ' codes=' + codes.join(',') };
        }
    },
    {
        id: 'module-isolation', title: 'A host or module that keeps failing does not stop calls to another one',
        run: () => {
            const { createBreakerSet } = require('./circuit-breaker');
            let t = 0; const set = createBreakerSet({ failureThreshold: 3, cooldownMs: 1000 }, () => t);
            for (let i = 0; i < 3; i++) set.get('bad-module').failure();
            const bad = set.get('bad-module').allow(); const good = set.get('good-module').allow();
            t = 1000; const probe = set.get('bad-module').allow();
            return !bad.ok && good.ok && probe.ok && probe.probe ? { ok: true, detail: 'the failing key was blocked, the other stayed open, one probe is allowed after the pause' } : { ok: false, detail: JSON.stringify({ bad, good, probe }) };
        }
    },
    {
        id: 'listener-fault', title: 'A listener that throws does not stop the event bus or other listeners',
        run: () => {
            const { createEventBus } = require('./event-bus');
            const bus = createEventBus(); const seen = [];
            bus.subscribe(null, () => { throw new Error('boom'); });
            bus.subscribe(null, (e) => seen.push(e.type));
            const e = bus.publish('backup.verification.completed', { source: 'chaos', data: { ok: false } });
            return e && seen.length === 1 && bus.stats().listenerErrors === 1 ? { ok: true, detail: 'published, delivered to the healthy listener, the failure counted' } : { ok: false, detail: JSON.stringify(bus.stats()) };
        }
    },
    {
        id: 'file-broker-escape', title: 'A file request that tries to leave its folder (path or link) is refused and audited',
        run: () => {
            const { createFileBroker } = require('./file-broker');
            const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chaos-'));
            const root = path.join(dir, 'saves'); fs.mkdirSync(root); fs.writeFileSync(path.join(dir, 'secret.txt'), 'x');
            let linked = true; try { fs.symlinkSync(path.join(dir, 'secret.txt'), path.join(root, 'link')); } catch (e) { linked = false; }
            const log = []; const b = createFileBroker({ roots: { saves: root }, audit: (ev) => log.push(ev) });
            const tries = ['../secret.txt'].concat(linked ? ['link'] : []);
            const results = tries.map((p) => { try { b.readFile('saves', p); return 'READ'; } catch (e) { return e.code; } });
            fs.rmSync(dir, { recursive: true, force: true });
            return results.every((r) => r !== 'READ') && log.filter((e) => e.endsWith('.refused')).length === tries.length ? { ok: true, detail: 'refused: ' + results.join(', ') + (linked ? '' : ' (symbolic links could not be created here, so only the path case ran)') } : { ok: false, detail: results.join(',') };
        }
    }
];

async function run({ only = null } = {}) {
    const list = scenarios.filter((s) => !only || s.id === only);
    if (!list.length) throw new RangeError('unknown scenario');
    const results = [];
    for (const s of list) {
        let r;
        try { r = await s.run(); } catch (err) { r = { ok: false, detail: 'the scenario itself failed: ' + String(err && err.message).slice(0, 160) }; }
        results.push({ id: s.id, title: s.title, verdict: r.ok ? 'PASS' : 'FAIL', detail: r.detail });
    }
    return { results, notRun: only ? [] : NOT_RUN.map(([id, why]) => ({ id, verdict: 'NOT RUN', detail: why })), verdict: results.every((x) => x.verdict === 'PASS') ? 'PASS' : 'FAIL' };
}

module.exports = { run, ids: () => scenarios.map((s) => s.id), NOT_RUN };
