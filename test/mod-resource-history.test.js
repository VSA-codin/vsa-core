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
const { create } = require('../modules/resource-history/server');
const metrics = require('../modules/resource-history/metrics');
const { loadModules } = require('../src/web/modules');
const { permissionFlags } = require('../src/module-host');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-res-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const fresh = () => fs.mkdtempSync(path.join(tmp, 'd-'));
const H = 3600000;
const T0 = 1_800_000_000_000;

function fakeOs(state) {
    return {
        totalmem: () => state.total, freemem: () => state.free, loadavg: () => state.load, uptime: () => state.up, arch: () => 'x64',
        cpus: () => (state.cpus ? [{ times: state.cpus }, { times: state.cpus }] : [])
    };
}
const times = (busy, idle) => ({ user: busy, nice: 0, sys: 0, idle, irq: 0 });

function harness(over = {}) {
    const clock = over.clock || { t: T0 };
    const state = { total: 8e9, free: 2e9, load: [0.5, 0.4, 0.3], up: 1000, cpus: times(100, 900) };
    const dir = over.dir || fresh();
    const timers = { set: [], cleared: [] };
    const mod = create({ options: over.options || {}, moduleData: dir, deps: { os: fakeOs(state), platform: over.platform || 'linux', now: () => clock.t, setInterval: (f, ms) => { timers.set.push(ms); return 'I'; }, setTimeout: () => 'T', clearInterval: (x) => timers.cleared.push(x), clearTimeout: (x) => timers.cleared.push(x) } });
    return { mod, clock, state, dir, timers, call: (route, body, method = 'POST') => mod.handle({ method, route, body }) };
}

test('memory, load and uptime are read from the host; CPU comes from the difference of two readings of CPU time', () => {
    const h = harness();
    const first = h.mod.sample();
    assert.strictEqual(first.mu, 75);
    assert.strictEqual(first.mf, 2e9);
    assert.deepStrictEqual([first.l1, first.l5, first.l15], [0.5, 0.4, 0.3]);
    assert.strictEqual(first.cpu, null, 'one reading is not enough: not available, not zero');
    h.clock.t += 60000;
    h.state.cpus = times(160, 940);           // 2 cores: +120 busy, +80 idle -> 60 %
    const second = h.mod.sample();
    assert.strictEqual(second.cpu, 60);
    h.clock.t += 60000;
    const third = h.mod.sample();             // counters did not advance
    assert.strictEqual(third.cpu, null);
});

test('metrics that a platform does not offer are "not available" (null), never zero; the load average is not used as CPU', () => {
    const win = harness({ platform: 'win32' });
    const rec = win.mod.sample();
    assert.strictEqual(rec.l1, null);
    assert.strictEqual(rec.cpu, null);
    const noCpu = harness();
    noCpu.state.cpus = null;
    const r = noCpu.mod.sample();
    assert.strictEqual(r.cpu, null);
    assert.strictEqual(noCpu.call('report', { range: '1h' }).unavailable.includes('cpu'), true);
    const broken = harness();
    broken.state.free = 9e9;                  // more free than total: nonsense is not stored as a number
    assert.strictEqual(broken.mod.sample().mu, null);
    assert.strictEqual(metrics.cpuPercent(null, { busy: 1, total: 2 }), null);
    assert.strictEqual(metrics.cpuTotals([{ times: { user: 'x' } }]), null);
});

test('after a long stop the first CPU value is not an average over the stop', () => {
    const h = harness();
    h.mod.sample();
    h.clock.t += 60000; h.state.cpus = times(160, 940); assert.strictEqual(h.mod.sample().cpu, 60);
    h.clock.t += 5 * H; h.state.cpus = times(5000, 90000);
    assert.strictEqual(h.mod.sample().cpu, null);
});

test('report: buckets, gaps as null, the host memory only (no process figures), thresholds and episodes above them', () => {
    const h = harness();
    h.call('settings', { thresholds: { memUsedPct: 80 } });
    for (let i = 0; i < 6; i++) { h.state.free = i >= 2 && i <= 3 ? 1e9 : 3e9; h.mod.sample(); h.clock.t += 60000; }   // 87.5 % twice
    h.clock.t += 3 * H;                                                                                              // nothing measured for three hours
    h.mod.sample();
    const rep = h.call('report', { range: '24h' });
    assert.ok(rep.memory.values.includes(null), 'a gap is null');
    assert.ok(rep.memory.values.filter((v) => v !== null).length >= 2);
    assert.strictEqual(rep.breaches.length, 1);
    assert.strictEqual(rep.breaches[0].key, 'mu');
    assert.strictEqual(rep.breaches[0].peak, 87.5);
    assert.ok(rep.gapBuckets > 0);
    assert.ok(!('processMemory' in rep) && !JSON.stringify(rep).includes('heapUsed') && !JSON.stringify(rep).includes('rss'));
    const none = harness();
    assert.strictEqual(none.call('report', { range: '24h' }).latest, null);
    assert.throws(() => none.call('report', { range: 'x' }), (e) => e.status === 400);
});

test('an episode above a limit is split where measurement stopped', () => {
    const recs = [{ t: T0, mu: 90 }, { t: T0 + 60000, mu: 95 }, { t: T0 + 3 * H, mu: 91 }];
    const eps = metrics.breaches(recs, { key: 'mu', limit: 80, range: '24h', now: T0 + 4 * H, gapMs: 180000 });
    assert.deepStrictEqual(eps.map((e) => [e.from, e.to, e.peak]), [[T0, T0 + 60000, 95], [T0 + 3 * H, T0 + 3 * H, 91]]);
});

test('settings are validated, saved, and used again after a restart; collecting can be switched off and no timer remains', () => {
    const h = harness();
    assert.throws(() => h.call('settings', { sampleSeconds: 5 }), (e) => e.status === 400);
    assert.throws(() => h.call('settings', { retentionDays: 90 }), (e) => e.status === 400);
    assert.throws(() => h.call('settings', { thresholds: { diskPct: 5 } }), (e) => e.status === 400);
    assert.throws(() => h.call('settings', { thresholds: { cpuPct: 0 } }), (e) => e.status === 400);
    assert.throws(() => h.call('settings', { enabled: 'no' }), (e) => e.status === 400);
    h.call('settings', { sampleSeconds: 120, retentionDays: 14, thresholds: { cpuPct: 90 } });
    assert.ok(h.timers.set.includes(120000));
    h.call('settings', { enabled: false });
    assert.ok(h.timers.cleared.includes('I'), 'the interval is cleared when collecting is switched off');
    h.mod.stop();
    const again = harness({ dir: h.dir });
    const st = again.call('state', {}, 'GET');
    assert.deepStrictEqual([st.settings.sampleSeconds, st.settings.retentionDays, st.settings.thresholds.cpuPct, st.settings.enabled], [120, 14, 90, false]);
    assert.strictEqual(again.timers.set.length, 0, 'switched off: no timer after the restart');
    const fromOptions = harness({ options: { sampleSeconds: 90, retentionDays: 10 } });
    assert.deepStrictEqual([fromOptions.call('state', {}, 'GET').settings.sampleSeconds, fromOptions.call('state', {}, 'GET').settings.retentionDays], [90, 10]);
    const bad = harness({ options: { sampleSeconds: 1 } });
    assert.strictEqual(bad.call('state', {}, 'GET').settings.sampleSeconds, 60, 'invalid options fall back to the default');
});

test('stop() clears the interval and the first-sample timer; samples survive a restart; a damaged file is skipped', () => {
    const h = harness();
    h.mod.sample();
    h.mod.stop();
    assert.deepStrictEqual(h.timers.cleared.sort(), ['I', 'T']);
    fs.appendFileSync(path.join(h.dir, 'samples.jsonl'), '{"t":17999\nnonsense\n');
    const again = harness({ dir: h.dir });
    const st = again.call('state', {}, 'GET');
    assert.strictEqual(st.samples, 1);
    assert.strictEqual(st.damaged, true);
});

test('real node:os inside the sandbox: the module samples the host without any permission beyond its data folder', { skip: !permissionFlags() }, async () => {
    const dataRoot = fresh();
    const { modules, problems } = loadModules([{ path: path.join(__dirname, '..', 'modules', 'resource-history') }], { log: { info() {}, warn() {} }, dataDir: dataRoot, caps: () => ({}) });
    assert.deepStrictEqual(problems, []);
    try {
        const st = await modules[0].handle({ method: 'GET', route: 'state', body: {} });
        assert.ok(st.totalBytes > 0);
        assert.ok(['linux', 'darwin', 'win32', 'freebsd', 'openbsd', 'aix', 'sunos'].includes(st.platform));
        await modules[0].handle({ method: 'POST', route: 'settings', body: { sampleSeconds: 30 } });
        assert.ok(fs.existsSync(path.join(dataRoot, 'modules', 'resource-history', 'settings.json')));
    } finally { modules[0].stop(); }
});

test('23.5: program and disk figures come from resourceRead; without it they are absent, not zero', () => {
    const h = harness({ options: {} });
    const bare = h.mod.sample();
    assert.strictEqual(bare.rs, undefined);
    const snap = (at, cpu, rss, free) => ({ process: { rssBytes: rss, heapUsedBytes: 1, cpuUserMs: cpu, cpuSystemMs: 0, uptimeSeconds: 5 }, disk: { totalBytes: 1000 * 1048576, freeBytes: free * 1048576 }, container: { present: true, memoryCurrentBytes: 50 * 1048576 } });
    const a = h.mod.sample(snap(0, 1000, 200 * 1048576, 250));
    assert.strictEqual(a.rs, 200); assert.strictEqual(a.du, 75); assert.strictEqual(a.cm, 50); assert.strictEqual(a.cc, undefined, 'one reading: no CPU figure');
    h.clock.t += 60000;
    const b = h.mod.sample(snap(0, 7000, 210 * 1048576, 240));          // +6000 ms of CPU in 60000 ms = 10 % of one core
    assert.strictEqual(b.cc, 10);
    h.clock.t += 600000;                                                // a long stop: the average over it would be a lie
    assert.strictEqual(h.mod.sample(snap(0, 99000, 1, 1)).cc, undefined);
    const rep = h.call('report', { range: '1h' });
    assert.strictEqual(rep.hostFigures, true);
    assert.ok(rep.coreMemory.values.some((v) => v === 200));
});

test('23.5: new thresholds are validated and produce breaches; advisor data is descriptive and needs no grant to answer', async () => {
    const h = harness();
    assert.throws(() => h.call('settings', { thresholds: { diskUsedPct: 0 } }), (e) => e.status === 400);
    assert.throws(() => h.call('settings', { thresholds: { coreRssMB: 'big' } }), (e) => e.status === 400);
    assert.throws(() => h.call('settings', { thresholds: { gpu: 5 } }), (e) => e.status === 400);
    h.call('settings', { thresholds: { diskUsedPct: 70 } });
    const mk = (free) => ({ process: { rssBytes: 1e8, heapUsedBytes: 1, cpuUserMs: 0, cpuSystemMs: 0 }, disk: { totalBytes: 1000, freeBytes: free } });
    h.mod.sample(mk(200)); h.clock.t += 60000; h.mod.sample(mk(100));
    const rep = h.call('report', { range: '1h' });
    assert.strictEqual(rep.breaches.filter((b) => b.key === 'du').length, 1);
    const adv = await h.call('advisor-data', { range: '1h' });
    assert.strictEqual(adv.profile, null, 'no capability: the profile is unknown, not invented');
    assert.strictEqual(adv.spread.dataDiskUsedPct.max, 90);
    assert.match(adv.note, /recommends a host/);
    assert.deepStrictEqual(metrics.spread([], { key: 'x', range: '1h', now: T0 }), { samples: 0, p50: null, p95: null, max: null });
});

test('23.5: the resource broker gives numbers only, null where the platform gives nothing, and no paths or process lists', async () => {
    const { createResourceBroker, readCgroup } = require('../src/resource-broker');
    const files = { '/sys/fs/cgroup/memory.max': '536870912\n', '/sys/fs/cgroup/memory.current': '1000', '/sys/fs/cgroup/cpu.max': '150000 100000' };
    const b = createResourceBroker({ dir: '/data', deps: {
        os: { arch: () => 'arm64', cpus: () => [{}, {}], totalmem: () => 4e9, hostname: () => 'SECRET-HOST' }, process: { platform: 'linux', version: 'v22.1.0', memoryUsage: () => ({ rss: 5, heapUsed: 2 }), cpuUsage: () => ({ user: 3000, system: 1000 }), uptime: () => 9.6 },
        statfs: (d, cb) => cb(null, { blocks: 100, bsize: 10, bavail: 25 }), readFileSync: (f) => { if (f in files) return files[f]; throw new Error('x'); }, now: () => 7 } });
    const prof = b.profile();
    assert.deepStrictEqual(prof.container, { present: true, memoryLimitBytes: 536870912, memoryCurrentBytes: 1000, cpuLimitCores: 1.5 });
    assert.strictEqual(prof.cpuCores, 2);
    const snap = await b.snapshot();
    assert.deepStrictEqual(snap.disk, { totalBytes: 1000, freeBytes: 250 });
    assert.strictEqual(snap.process.cpuUserMs, 3); assert.strictEqual(snap.process.uptimeSeconds, 10);
    const text = JSON.stringify([prof, snap]);
    assert.ok(!/SECRET-HOST|\/data|\/sys/.test(text));
    assert.strictEqual(readCgroup(() => { throw new Error('none'); }).present, false);
    assert.strictEqual(readCgroup(() => 'max').memoryLimitBytes, null, '"max" means no limit, not a number');
    const none = createResourceBroker({ deps: { os: { arch: () => { throw new Error('x'); }, cpus: () => [], totalmem: () => NaN }, process: { platform: 'win32', memoryUsage: () => { throw new Error('x'); }, cpuUsage: () => null, uptime: () => NaN }, statfs: null, readFileSync: () => { throw new Error('x'); } } });
    assert.strictEqual(none.profile().cpuCores, null); assert.strictEqual(none.profile().totalMemoryBytes, null);
    const s2 = await none.snapshot();
    assert.deepStrictEqual([s2.process.rssBytes, s2.disk.freeBytes], [null, null]);
});
