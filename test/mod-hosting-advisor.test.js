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
const { create } = require('../modules/hosting-advisor/server');
const A = require('../modules/hosting-advisor/advisor');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-host-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const MB = 1024 * 1024; const T0 = Date.parse('2026-12-05T12:00:00Z');

// invented samples: VSA Core uses 80 MB + 25 MB per account (plus a small fixed wobble); other programs use 200 MB; the machine has 1000 MB
function synth(n, accountsOf, wobble = (i) => ((i * 7) % 5 - 2) * MB) {
    return Array.from({ length: n }, (_, i) => { const acc = accountsOf(i); const rss = (80 + 25 * acc) * MB + wobble(i); return { t: T0 - (n - i) * 300000, memTotal: 1000 * MB, memUsed: rss + 200 * MB, rss, load1: 0.4, cores: 2, cpuPct: 20, accounts: acc }; });
}

test('too few samples: no estimate at all, and the reason is said', () => {
    const a = A.analyse(synth(10, () => 3), { now: T0 });
    assert.strictEqual(a.enough, false); assert.strictEqual(a.memory, null); assert.deepStrictEqual(a.profiles, []);
    assert.match(a.notes[0], /at least 30/);
});

test('when the account count varied, the cost of one account is a range that contains the true 25 MB, and the base is about 80 MB', () => {
    const a = A.analyse(synth(120, (i) => 1 + (i % 6)), { now: T0 });
    assert.strictEqual(a.perAccount.method, 'regression');
    assert.ok(a.perAccount.lowMB <= 25 && a.perAccount.highMB >= 25, JSON.stringify(a.perAccount));
    assert.ok(Math.abs(a.perAccount.baseMB - 80) < 8, 'base ' + a.perAccount.baseMB);
    assert.ok(a.otherMB >= 195 && a.otherMB <= 206);
    const low = a.profiles.find((p) => p.id === 'low-resource');
    assert.strictEqual(low.budgetMB, 600);
    // room = 600 - ~200 - ~80 = ~320 MB: about 12 accounts at 25 MB; the range must bracket that and the low end is the safe one
    assert.ok(low.maxAccounts.low <= 12 && low.maxAccounts.high >= 12, JSON.stringify(low.maxAccounts));
    assert.ok(low.maxAccounts.low <= low.maxAccounts.high);
    assert.ok(low.batchSize.suggested >= 1 && low.batchSize.suggested <= 10);
    assert.ok(a.scenarios.length >= 2 && a.scenarios.every((s) => s.memUsedPct[0] <= s.memUsedPct[1]));
    assert.ok(a.notes.some((n) => /Nothing here promises/.test(n)));
});

test('when the account count never changed, only a ceiling is given, never a measured cost or a high estimate', () => {
    const a = A.analyse(synth(60, () => 4), { now: T0 });
    assert.strictEqual(a.perAccount.method, 'upper-bound');
    assert.strictEqual(a.perAccount.lowMB, null); assert.strictEqual(a.perAccount.midMB, null);
    assert.ok(a.perAccount.highMB >= 45 && a.perAccount.highMB <= 46, 'ceiling is rss / accounts = 45 MB: ' + a.perAccount.highMB);
    assert.deepStrictEqual(a.scenarios, []);
    const p = a.profiles.find((x) => x.id === 'linux-server'); assert.strictEqual(p.maxAccounts.high, null);
    assert.ok(a.notes.some((n) => /barely changed|did not change enough/.test(n)));
});

test('a container limit lowers every budget; no accounts running means the cost is not known', () => {
    const a = A.analyse(synth(60, (i) => 1 + (i % 4)), { now: T0, containerLimitBytes: 500 * MB });
    assert.strictEqual(a.profiles.find((p) => p.id === 'docker').budgetMB, 400);
    const none = A.analyse(synth(60, () => 0), { now: T0 });
    assert.strictEqual(none.perAccount, null); assert.ok(none.notes.some((n) => /No sample had an account running/.test(n)));
    assert.ok(none.profiles.every((p) => p.maxAccounts === null && p.batchSize === null));
});

test('bad samples are dropped: used above total, future time, wrong types', () => {
    assert.strictEqual(A.cleanSample({ t: T0 + 10 * 3600000, memTotal: 1, memUsed: 0 }, T0), null);
    assert.strictEqual(A.cleanSample({ t: T0, memTotal: 100, memUsed: 200 }, T0), null);
    assert.strictEqual(A.cleanSample(null, T0), null);
    const s = A.cleanSample({ t: T0, memTotal: 100, memUsed: 50, rss: 'x', accounts: 3.5, cpuPct: 500 }, T0);
    assert.deepStrictEqual([s.rss, s.accounts, s.cpuPct], [null, null, null]);
});

test('the module samples with read-only capabilities, records what it got, and a failing capability is reported, not hidden', async () => {
    const dir = fs.mkdtempSync(path.join(tmp, 'd-'));
    const fakeOs = { totalmem: () => 1000 * MB, freemem: () => 600 * MB, loadavg: () => [0.5, 0, 0], cpus: () => [{ times: { user: 1, nice: 0, sys: 1, idle: 8, irq: 0 } }] };
    const mod = create({ moduleData: dir, deps: { os: fakeOs, now: () => T0, noTimer: true }, farmRead: { list: async () => [{ enabled: true }, { enabled: true }, { enabled: false }] }, resourceRead: { snapshot: async () => ({ process: { rssBytes: 130 * MB }, container: { memoryLimitBytes: 700 * MB } }) } });
    const s = await mod.takeSample();
    assert.deepStrictEqual([s.accounts, s.rss, s.memUsed], [2, 130 * MB, 400 * MB]);
    const st = await mod.handle({ method: 'GET', route: 'state' });
    assert.strictEqual(st.analysis.sampleCount, 1); assert.strictEqual(st.analysis.enough, false);
    const bad = create({ moduleData: fs.mkdtempSync(path.join(tmp, 'e-')), deps: { os: fakeOs, now: () => T0, noTimer: true }, farmRead: { list: async () => { throw new Error('denied'); } }, resourceRead: null });
    const s2 = await bad.takeSample(); assert.strictEqual(s2.accounts, null);
    assert.match((await bad.handle({ method: 'GET', route: 'state' })).lastError, /farmRead/);
    await assert.rejects(bad.handle({ method: 'POST', route: 'settings', body: { settings: { sampleSeconds: 5 } } }), /60 to 3600/);
    await assert.rejects(bad.handle({ method: 'POST', route: 'settings', body: { settings: { enabled: 'yes' } } }), /true or false/);
    const ok = await bad.handle({ method: 'POST', route: 'settings', body: { settings: { sampleSeconds: 120 } } });
    assert.strictEqual(ok.settings.sampleSeconds, 120);
    bad.stop(); mod.stop();
});

test('it needs only the two read-only capabilities and has no network or benchmark code', () => {
    const dir = path.join(__dirname, '..', 'modules', 'hosting-advisor');
    const m = JSON.parse(fs.readFileSync(path.join(dir, 'module.json'), 'utf8'));
    assert.deepStrictEqual(m.needs, ['farmRead', 'resourceRead']); assert.strictEqual(m.network, undefined);
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
        const src = fs.readFileSync(path.join(dir, f), 'utf8').replace(/\/\/.*$/gm, '');
        assert.ok(!/\b(fetch|https?\.request|net\.connect|child_process|XMLHttpRequest|WebSocket|stress|benchmark\()/i.test(src), f);
    }
});
