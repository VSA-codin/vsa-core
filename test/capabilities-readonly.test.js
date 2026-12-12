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
const { buildCapabilities, loadSalt } = require('../src/capabilities');
const { CAPABILITIES, permissionFlags } = require('../src/module-host');
const { loadModules } = require('../src/web/modules');
const { validate } = require('../src/config');
const { createStats } = require('../src/stats');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-caps-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

function fakeIdler(login, over = {}) {
    return Object.assign({
        account: login, label: login.slice(0, 2) + '***' + login.slice(-1), personaName: null, status: 'online', webSessionInfo: () => ({ steamId: '7656119' + login.length, name: 'x', cookies: ['SECRET-COOKIE'] }),
        snapshot() { return { account: this.label, mode: 'farming', dropsLeft: 7, farm: { enabled: true, checkedAt: 123, error: null, games: [{ appid: 730, dropsRemaining: 3, hours: 2.5, playing: true, extra: 'x' }, { appid: 'bad' }] } }; }
    }, over);
}
const store = (dir) => ({ dir, listAccounts: () => [], getToken: () => 'TOKEN' });

test('the config and the host agree on the list of capabilities, and the config rejects unknown ones', () => {
    for (const name of ['farmRead', 'statsRead', 'accountStatusRead']) {
        assert.ok(CAPABILITIES.includes(name));
        assert.doesNotThrow(() => validate({ modules: [{ path: '/x', grant: [name] }] }), name);
    }
    assert.throws(() => validate({ modules: [{ path: '/x', grant: ['farmWrite'] }] }), /grant/);
    assert.throws(() => validate({ modules: [{ path: '/x', grant: ['systemRead'] }] }), /grant/);
});

test('farmRead and accountStatusRead: opaque stable ids, a public name or a neutral one, never a login, a cookie or a token', () => {
    const dir = fs.mkdtempSync(path.join(tmp, 'a-'));
    const idlers = [fakeIdler('secretlogin1', { personaName: 'Public Name' }), fakeIdler('secretlogin2')];
    const caps = buildCapabilities({ idlers, store: store(dir), now: () => Date.parse('2026-11-30T12:00:00Z') })();
    const farm = caps.farmRead.list();
    assert.strictEqual(farm.length, 2);
    assert.strictEqual(farm[0].label, 'Public Name');
    assert.match(farm[1].label, /^Account [0-9a-f]{4}$/);
    assert.match(farm[0].accountId, /^[0-9a-f]{16}$/);
    assert.notStrictEqual(farm[0].accountId, farm[1].accountId);
    assert.deepStrictEqual(Object.keys(farm[0]).sort(), ['accountId', 'checkedAt', 'confidence', 'dropsLeft', 'enabled', 'error', 'games', 'label', 'mode', 'readings']);
    assert.deepStrictEqual(farm[0].games, [{ appid: 730, dropsRemaining: 3, hours: 2.5, playing: true }], 'a bad entry and unknown fields are dropped');
    const text = JSON.stringify([farm, caps.accountStatusRead.list()]);
    for (const secret of ['secretlogin', 'SECRET-COOKIE', 'TOKEN', '7656119', 'se***1']) assert.ok(!text.includes(secret), secret);
    const status = caps.accountStatusRead.list();
    assert.deepStrictEqual(status.map((s) => s.status), ['online', 'online']);
    assert.strictEqual(status[0].observedAt, '2026-11-30T12:00:00.000Z');
    assert.strictEqual(status[0].accountId, farm[0].accountId, 'the same id in every capability');
    // the same login gives the same id after a restart (the salt is kept in the data folder, mode 600), another machine gives another id
    const again = buildCapabilities({ idlers, store: store(dir) })().farmRead.list();
    assert.strictEqual(again[0].accountId, farm[0].accountId);
    const other = buildCapabilities({ idlers, store: store(fs.mkdtempSync(path.join(tmp, 'b-'))) })().farmRead.list();
    assert.notStrictEqual(other[0].accountId, farm[0].accountId);
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(path.join(dir, 'module-id.salt')).mode & 0o077, 0);
    assert.deepStrictEqual(Object.keys(caps.farmRead), ['list'], 'read-only: one method');
    assert.deepStrictEqual(Object.keys(caps.accountStatusRead), ['list']);
    assert.deepStrictEqual(Object.keys(caps.statsRead), ['summary']);
});

test('the salt is created once and a damaged salt file is not trusted', () => {
    const dir = fs.mkdtempSync(path.join(tmp, 'c-'));
    const first = loadSalt(dir);
    assert.match(first, /^[0-9a-f]{64}$/);
    assert.strictEqual(loadSalt(dir), first);
    fs.writeFileSync(path.join(dir, 'module-id.salt'), 'short');
    const next = loadSalt(dir);
    assert.match(next, /^[0-9a-f]{64}$/);
    assert.notStrictEqual(next, 'short');
    assert.match(loadSalt(null), /^[0-9a-f]{64}$/);
});

test('statsRead: 1 to 90 days only, aggregated data with masked labels and measured days', () => {
    const dir = fs.mkdtempSync(path.join(tmp, 'd-'));
    let clock = Date.parse('2026-11-30T12:00:00Z');
    const stats = createStats({ file: path.join(dir, 'stats.json'), now: () => clock });
    stats.record('ab***d', true, 2, 10);
    const caps = buildCapabilities({ idlers: [], store: store(dir), stats })();
    const out = caps.statsRead.summary({ days: 3 });
    assert.strictEqual(out.days.length, 3);
    assert.deepStrictEqual(out.days.map((d) => d.measured), [false, false, true]);
    assert.deepStrictEqual(out.days[2], { day: '2026-11-30', onlineMinutes: 10, gameMinutes: 20, measured: true });
    assert.deepStrictEqual(out.accounts, [{ account: 'ab***d', onlineMinutes: 10, gameMinutes: 20 }]);
    for (const bad of [0, 91, -1, 1.5, 'x', NaN, null]) assert.throws(() => caps.statsRead.summary({ days: bad }), (e) => e.status === 400, String(bad));
    assert.strictEqual(caps.statsRead.summary().days.length, 14);
    const none = buildCapabilities({ idlers: [], store: store(dir), stats: null })().statsRead.summary({ days: 5 });
    assert.deepStrictEqual(none, { days: [], accounts: [] });
});

const PROBE = `
'use strict';
exports.create = ({ farmRead, statsRead, accountStatusRead, sessions, twofa }) => ({
    async handle({ route }) {
        const tryIt = async (fn) => { try { return { ok: true, value: await fn() }; } catch (e) { return { ok: false, status: e.status, message: e.message }; } };
        if (route === 'all') return {
            farm: await tryIt(() => farmRead.list()), stats: await tryIt(() => statsRead.summary({ days: 2 })), status: await tryIt(() => accountStatusRead.list()),
            token: await tryIt(() => twofa.code('x')), sessionsNull: sessions === null, writeMethods: [typeof farmRead.setFarm, typeof farmRead.apply, typeof accountStatusRead.renew]
        };
        return {};
    }
});
`;

function probe(grant, isolate) {
    const dir = fs.mkdtempSync(path.join(tmp, 'm-'));
    fs.writeFileSync(path.join(dir, 'server.js'), PROBE);
    fs.writeFileSync(path.join(dir, 'view.js'), '//');
    fs.writeFileSync(path.join(dir, 'module.json'), JSON.stringify({ id: 'probe-caps', title: 'Probe', needs: ['farmRead', 'statsRead', 'accountStatusRead'] }));
    const data = fs.mkdtempSync(path.join(tmp, 'data-'));
    const caps = buildCapabilities({ idlers: [fakeIdler('login-one')], store: store(data), stats: createStats({ file: path.join(data, 's.json') }) });
    const { modules, problems } = loadModules([{ path: dir, grant }], { verify: false, log: { info() {}, warn() {} }, dataDir: data, unsafeInProcessForTests: !isolate, caps });
    assert.deepStrictEqual(problems, []);
    return modules[0];
}

for (const isolate of [true, false]) {
    test('a module gets exactly the read capabilities it was granted (' + (isolate ? 'sandboxed process' : 'in process') + ')', { skip: isolate && !permissionFlags() }, async () => {
        const some = probe(['farmRead'], isolate);
        try {
            const r = await some.handle({ method: 'POST', route: 'all', body: {} });
            assert.strictEqual(r.farm.ok, true);
            assert.strictEqual(r.farm.value[0].games[0].appid, 730);
            assert.strictEqual(r.stats.ok, false);
            assert.strictEqual(r.stats.status, 403);
            assert.strictEqual(r.status.status, 403);
            if (isolate) { assert.strictEqual(r.token.status, 403); assert.deepStrictEqual(r.writeMethods, ['undefined', 'undefined', 'undefined']); }
            assert.ok(!JSON.stringify(r).includes('login-one'));
        } finally { some.stop(); }
        const none = probe([], isolate);
        try {
            const r = await none.handle({ method: 'POST', route: 'all', body: {} });
            for (const k of ['farm', 'stats', 'status']) { assert.strictEqual(r[k].ok, false, k); assert.strictEqual(r[k].status, 403, k); }
        } finally { none.stop(); }
        const all = probe(['farmRead', 'statsRead', 'accountStatusRead'], isolate);
        try {
            const r = await all.handle({ method: 'POST', route: 'all', body: {} });
            assert.ok(r.farm.ok && r.stats.ok && r.status.ok);
            assert.strictEqual(r.status.value[0].status, 'online');
        } finally { all.stop(); }
    });
}
