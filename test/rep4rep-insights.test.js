/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ins = require('../src/rep4rep-insights');
const { createRep4rep } = require('../src/rep4rep');

const DAY = 24 * 3600000;
const NOW = Date.parse('2026-12-05T12:00:00Z');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'r4rins-'));
const entry = (label, o = {}) => Object.assign({ label, name: 'PERSONA-SECRET', posted: 0, submitted: 0, refused: 0, failed: 0, skipped: [], sessionLost: false, tasksError: null, limitReached: false, limitToday: 0, limitDaily: 10, registered: false }, o);

test('record keeps counts per masked label and nothing identifying', () => {
    const dir = tmp();
    const h = ins.createRep4repInsights({ dir, now: () => NOW });
    assert.strictEqual(h.record({ error: null, accounts: [entry('ab***cd', { posted: 3, submitted: 3, skipped: ['text with SECRET comment'], tasksError: 'boom 76561190000000001' })] }, { at: NOW, durationMs: 45000 }), true);
    const raw = fs.readFileSync(path.join(dir, ins.FILE), 'utf8');
    assert.ok(!raw.includes('PERSONA-SECRET') && !raw.includes('SECRET comment') && !raw.includes('76561190000000001'));
    const v = h.view(null);
    assert.strictEqual(v.cycles.kept, 1);
    assert.strictEqual(v.perAccount[0].posted, 3);
    assert.strictEqual(v.perAccount[0].skipped, 1);
    assert.strictEqual(v.perAccount[0].tasksErrors, 1);
    assert.strictEqual(v.readOnly, true);
    assert.strictEqual(v.queue, null);
});

test('an empty pass is not recorded; the history is capped; bad files are survived', () => {
    const dir = tmp();
    const h = ins.createRep4repInsights({ dir, now: () => NOW });
    assert.strictEqual(h.record({ error: null, accounts: [] }), false);
    for (let i = 0; i < ins.MAX_CYCLES + 5; i++) h.record({ error: null, accounts: [entry('a***b', { posted: 1 })] }, { at: NOW + i, durationMs: 1000 });
    assert.strictEqual(h.view(null).cycles.kept, ins.MAX_CYCLES);
    fs.writeFileSync(path.join(dir, ins.FILE), '{not json');
    const v = ins.createRep4repInsights({ dir }).view(null);
    assert.strictEqual(v.historyDamaged, true);
    assert.strictEqual(v.cycles.kept, 0);
});

test('stored junk is sanitized: labels, numbers and prototype names', () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, ins.FILE), JSON.stringify({ cycles: [
        { t: NOW, ms: -5, accounts: [{ label: '__proto__', posted: 2 }, { label: 'x'.repeat(80), posted: 9 }, { label: 'ok***', posted: 1e12 }] },
        { t: 'x', accounts: [] }
    ] }));
    const v = ins.createRep4repInsights({ dir }).view(null);
    assert.strictEqual(v.cycles.kept, 1);
    assert.ok(v.perAccount.every((r) => r.label !== 'x'.repeat(80)));
    assert.ok(v.perAccount.every((r) => r.posted <= 1e6));
    assert.strictEqual(({}).posted, undefined);
});

test('distribution says nothing with too little data and flags a big skew with enough', () => {
    const few = ins.distribution(ins.perAccount([{ t: 1, ms: 1, dry: false, accounts: [{ label: 'a', posted: 5 }, { label: 'b', posted: 0 }] }]));
    assert.strictEqual(few.enough, false);
    assert.deepStrictEqual(few.uneven, []);
    const mk = (label, posted) => ({ label, posted, submitted: posted, refused: 0, failed: 0, skipped: 0, sessionLost: false, tasksError: false, limitReached: false });
    const cycle = { t: 1, ms: 1, dry: false, error: null, accounts: [mk('a', 30), mk('b', 2), mk('c', 3), mk('d', 4)] };
    const d = ins.distribution(ins.perAccount([cycle]));
    assert.strictEqual(d.enough, true);
    assert.strictEqual(d.uneven.find((u) => u.label === 'a').direction, 'much more than an even split');
    assert.ok(d.uneven.find((u) => u.label === 'b'));
});

test('error groups count by kind and ignore dry runs', () => {
    const mk = (o) => Object.assign({ label: 'a', posted: 0, submitted: 0, refused: 0, failed: 0, skipped: 0, sessionLost: false, tasksError: false, limitReached: false }, o);
    const g = ins.errorGroups([
        { t: 5, dry: false, error: 'key rejected', accounts: [mk({ refused: 2, failed: 1, sessionLost: true })] },
        { t: 9, dry: true, error: 'x', accounts: [mk({ failed: 7 })] }
    ]);
    const by = Object.fromEntries(g.map((x) => [x.kind, x]));
    assert.strictEqual(by.pass.count, 1);
    assert.strictEqual(by.refused.count, 2);
    assert.strictEqual(by.failed.count, 1);
    assert.strictEqual(by.session.count, 1);
    assert.strictEqual(by.refused.lastAt, 5);
});

const snap = (accounts, o = {}) => Object.assign({ enabled: true, hasKey: true, running: false, lastRunAt: null, lastError: null, lastPosted: 0, accountsOn: accounts.filter((a) => a.enabled).length, accounts }, o);
const acct = (id, o = {}) => Object.assign({ id, name: 'P' + id, signedIn: true, enabled: true, lastComment: null, sessionReady: true }, o);

test('exclusion reasons are plain sentences, in the engine\'s order', () => {
    const ctx = (s) => ({ snapshot: s, cooldownMs: DAY, now: NOW });
    const off = ins.explainAccount(acct(0, { enabled: false }), ctx(snap([], { enabled: false, hasKey: false })));
    assert.strictEqual(off.length, 3);
    assert.ok(/switched off as a whole/.test(off[0]) && /No Rep4Rep API key/.test(off[1]) && /not switched Rep4Rep on/.test(off[2]));
    const cool = ins.explainAccount(acct(1, { lastComment: NOW - 2 * 3600000 }), ctx(snap([])));
    assert.ok(/eligible again in about 22 h/.test(cool[0]));
    const nosess = ins.explainAccount(acct(2, { sessionReady: false }), ctx(snap([])));
    assert.ok(/no web session/.test(nosess[0]));
    assert.deepStrictEqual(ins.explainAccount(acct(3), ctx(snap([]))), []);
});

test('simulation: tried vs skipped, ceilings from the limits, nothing when blocked', () => {
    const h = ins.createRep4repInsights({ now: () => NOW });
    const s = snap([acct(0), acct(1, { lastComment: NOW - 3600000 }), acct(2, { enabled: false }), acct(3, { signedIn: false })]);
    const v = h.view(s);
    assert.strictEqual(v.simulation.accountsTried, 1);
    assert.strictEqual(v.simulation.accounts[1].outcome, 'would be skipped');
    assert.strictEqual(v.simulation.accounts[2].outcome, 'not part of the pass');
    assert.strictEqual(v.simulation.maxComments, 10);
    assert.strictEqual(v.simulation.maxApiRequests, 1 + 1 + 4 + 10);
    assert.strictEqual(v.simulation.minMinutesIfAllUsed, 2.5);
    assert.strictEqual(v.exclusions.find((e) => e.id === 0).inNextPass, true);
    assert.strictEqual(v.exclusions.find((e) => e.id === 1).inNextPass, false);
    const blocked = h.view(snap([acct(0)], { hasKey: false }));
    assert.strictEqual(blocked.simulation.maxComments, 0);
    assert.strictEqual(blocked.simulation.globalBlock, 'no API key');
    assert.strictEqual(blocked.queue.hasKey, false);
});

test('the view does not change the engine state', () => {
    const dir = tmp();
    const h = ins.createRep4repInsights({ dir, now: () => NOW });
    const s = snap([acct(0)]);
    const before = JSON.stringify(s);
    h.view(s);
    assert.strictEqual(JSON.stringify(s), before);
    assert.ok(!fs.existsSync(path.join(dir, ins.FILE)), 'viewing writes no file');
});

test('the engine records a finished pass into the history, also when it ends with an error', async () => {
    const dir = tmp();
    const h = ins.createRep4repInsights({ dir });
    const engine = createRep4rep({ dir, idlers: [], insights: h, log: { info() {}, warn() {} } });
    await assert.rejects(engine.runPass(), /No Rep4Rep API key/);
    const v = engine.insightsView();
    assert.strictEqual(v.cycles.kept, 1);
    assert.match(v.cycles.shown[0].error, /No Rep4Rep API key/);
    assert.strictEqual(v.queue.hasKey, false);
    assert.strictEqual(v.errors.find((e) => e.kind === 'pass').count, 1);
});

test('resource report uses only measured wall-clock time', () => {
    const r = ins.resourceReport([{ t: 1, ms: 30000, dry: false, accounts: [] }, { t: 2, ms: 90000, dry: false, accounts: [] }, { t: 3, ms: 5, dry: true, accounts: [] }]);
    assert.strictEqual(r.passesMeasured, 2);
    assert.strictEqual(r.longestSeconds, 90);
    assert.ok(r.notMeasured.includes('cpu') && r.notMeasured.includes('memory'));
});

test('web: GET /api/rep4rep/insights needs a sign-in, is read only, and answers when the engine is absent', async () => {
    const http = require('node:http');
    const { createWebServer } = require('../src/web/server');
    const TOKEN = 'd'.repeat(64);
    const h = ins.createRep4repInsights({ now: () => NOW });
    const withCtl = { snapshot: () => ({ accounts: [] }), logs: () => [], rep4repInsights: () => h.view(snap([acct(0)])) };
    for (const [controller, expectAvailable] of [[withCtl, true], [{ snapshot: () => ({ accounts: [] }), logs: () => [], rep4repInsights: () => null }, false]]) {
        const p = createWebServer({ controller, token: TOKEN, modules: [], port: 0, log: { warn() {} } });
        const addr = await p.listen();
        const call = (method, auth = true) => new Promise((resolve, reject) => {
            const headers = { Host: '127.0.0.1:' + addr.port, 'Content-Type': 'application/json' };
            if (auth) headers.Authorization = 'Bearer ' + TOKEN;
            const req = http.request({ host: '127.0.0.1', port: addr.port, method, path: '/api/rep4rep/insights', headers }, (res) => {
                let t = ''; res.on('data', (d) => { t += d; }); res.on('end', () => resolve({ status: res.statusCode, body: t }));
            });
            req.on('error', reject); req.end(method === 'POST' ? '{}' : undefined);
        });
        try {
            assert.strictEqual((await call('GET', false)).status, 401);
            assert.strictEqual((await call('POST')).status, 405);
            const ok = await call('GET');
            assert.strictEqual(ok.status, 200);
            const j = JSON.parse(ok.body);
            assert.strictEqual(j.readOnly, true);
            assert.strictEqual(j.available === false, !expectAvailable);
        } finally { await p.close(); }
    }
});
