/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { buildCapabilities, COMMUNITY_CAPABILITIES } = require('../src/capabilities');
const { CAPABILITY_METHODS } = require('../src/module-host');
const { createModuleStore } = require('../src/module-store');
const { loadModules } = require('../src/web/modules');
const { validate } = require('../src/config');
const { tmpDir, makeModule, testProvider } = require('./helpers-modules');

const root = tmpDir('vsa-capb-');
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const quiet = { info() {}, warn() {} };

const SECRETS = ['secretlogin', 'REFRESH-TOKEN', '76561198000000001', 'GUARD-SHARED', 'Persona Name'];
const idler = {
    account: 'secretlogin', personaName: 'Persona Name', status: 'online',
    snapshot: () => ({ mode: 'idle', farm: { enabled: true, checkedAt: 1, error: null, games: [{ appid: 10, dropsRemaining: 2, hours: 1, playing: true }] }, dropsLeft: 2 }),
    webSessionInfo: () => ({ steamId: '76561198000000001', name: 'Persona Name' }),
    renewWebSession: () => true
};
const dataDir = path.join(root, 'data'); fs.mkdirSync(dataDir, { recursive: true });
const store = { dir: dataDir, listAccounts: () => ['secretlogin'], getToken: () => 'REFRESH-TOKEN' };
const stats = { summary: () => ({ days: [{ day: '2026-11-30', onlineMinutes: 1, gameMinutes: 1 }], accounts: [{ account: 's***n', onlineMinutes: 1, gameMinutes: 1 }] }) };
const factory = buildCapabilities({ idlers: [idler], store, stats, salt: 'a'.repeat(64) });

const provider = testProvider;

// A module that talks to the host the raw way (framed messages written to file descriptor 1), exactly as hostile code would, and returns every answer.
const PROBE = `'use strict';
const names = ['tokens.getToken', 'tokens.listAccounts', 'guard.code', 'guard.listAccounts', 'twofa.code', 'twofa.state', 'twofa.begin', 'sessions.list', 'sessions.renew', 'profileNames',
  'farmRead.constructor', 'farmRead.__proto__', 'farmRead.toString', 'farmRead.hasOwnProperty', 'constructor', '__proto__.x', 'farmRead.list.call',
  'statsRead.list', 'accountStatusRead.summary', 'farmRead.list', 'statsRead.summary', 'accountStatusRead.list'];
let next = 5000;
const waiting = new Map();
const fs = require('fs');
const frame = (m) => { const p = Buffer.from(JSON.stringify(Object.assign({ v: 1 }, m))); const h = Buffer.alloc(4); h.writeUInt32BE(p.length); return Buffer.concat([h, p]); };
const rawSend = (m) => fs.writeSync(1, frame(m));
let acc = Buffer.alloc(0);
process.stdin.on('data', (d) => { acc = Buffer.concat([acc, d]); while (acc.length >= 4 && acc.length >= 4 + acc.readUInt32BE(0)) { const n = acc.readUInt32BE(0); const m = JSON.parse(acc.subarray(4, 4 + n).toString()); acc = acc.subarray(4 + n); if (m && m.t === 'cap-res' && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } } });
const ask = (name, args) => new Promise((resolve) => { const id = next++; waiting.set(id, resolve); rawSend({ t: 'cap', id, name, args: args || [] }); });
module.exports = { create() { return { async handle() {
  const out = {};
  for (const n of names) { const r = await ask(n); out[n] = r.ok ? { ok: true, value: r.value } : { ok: false, status: r.error && r.error.status }; }
  out.big = (await ask('farmRead.list', [ 'x'.repeat(5000) ])).ok;
  return out;
}, stop() {} }; } };
`;

const { startModule } = require('../src/module-host');

test('a module from outside: every other capability, a name the object happens to have, and an oversized call are refused by the host (even when the object behind it holds everything)', async () => {
    const dir = path.join(root, 'probe-a'); fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'server.js'), PROBE);
    // caps = the FULL set (as a bundled module would get), and every capability granted: the host alone must hold the line
    const host = startModule({ id: 'probe-a', dir, entryFile: 'server.js', provider: provider(), community: true, dataRoot: dir,
        grants: ['farmRead', 'statsRead', 'accountStatusRead', 'tokens', 'guard', 'twofa', 'sessions', 'profileNames'], caps: factory({}), log: quiet });
    const out = await host.handle({ method: 'GET', route: '/', body: null });
    host.stop();
    assert.deepStrictEqual(host.granted.sort(), ['accountStatusRead', 'farmRead', 'statsRead']);
    for (const n of ['twofa.code', 'twofa.state', 'twofa.begin', 'sessions.list', 'sessions.renew', 'profileNames']) {
        assert.strictEqual(out[n].ok, false, n);
        assert.strictEqual(out[n].status, 403, n);
    }
    // the raw-secret capabilities do not exist any more (0.46.0): not "refused", unknown
    for (const n of ['tokens.getToken', 'tokens.listAccounts', 'guard.code', 'guard.listAccounts']) {
        assert.strictEqual(out[n].ok, false, n);
        assert.strictEqual(out[n].status, 404, n);
    }
    for (const n of ['farmRead.constructor', 'farmRead.__proto__', 'farmRead.toString', 'farmRead.hasOwnProperty', 'constructor', '__proto__.x', 'farmRead.list.call', 'statsRead.list', 'accountStatusRead.summary']) {
        assert.strictEqual(out[n].ok, false, n);
        assert.strictEqual(out[n].status, 404, n);
    }
    assert.strictEqual(out.big, false, 'a large argument list is refused');
    for (const n of ['farmRead.list', 'statsRead.summary', 'accountStatusRead.list']) assert.strictEqual(out[n].ok, true, n);
    const seen = JSON.stringify({ tokens: out['tokens.getToken'], guard: out['guard.code'], twofa: out['twofa.code'], sessions: out['sessions.list'], names: out.profileNames });
    for (const secret of SECRETS) assert.ok(!seen.includes(secret), 'the module never sees ' + secret);
});

test('a bundled-style module (not community) keeps its granted capabilities, and the host still refuses names outside the list', async () => {
    const dir = path.join(root, 'probe-b'); fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'server.js'), PROBE);
    const host = startModule({ id: 'probe-b', dir, entryFile: 'server.js', provider: provider(), community: false, dataRoot: dir, grants: ['farmRead', 'sessions'], caps: factory({}), log: quiet });
    const out = await host.handle({ method: 'GET', route: '/', body: null });
    host.stop();
    assert.strictEqual(out['sessions.list'].ok, true, 'granted, so answered');
    assert.strictEqual(out['twofa.code'].status, 403, 'not granted');
    assert.strictEqual(out['tokens.getToken'].status, 404, 'does not exist');
    assert.strictEqual(out['farmRead.constructor'].status, 404);
    assert.strictEqual(out['constructor'].status, 404);
});

test('a module from outside that asks for tokens, guard, twofa, sessions or profileNames does not start, with or without a config grant', () => {
    for (const asked of ['tokens', 'guard', 'twofa', 'sessions', 'profileNames']) {
        const sdir = path.join(root, 'st-' + asked);
        fs.mkdirSync(sdir, { recursive: true });
        const st = createModuleStore({ dir: sdir });
        const configFile = path.join(sdir, 'config.json'); fs.writeFileSync(configFile, '{}\n');
        const folder = makeModule(path.join(root, 'asking'), 'ask-' + asked.toLowerCase(), { manifest: { needs: [asked] } });
        let installed = null;
        try { st.install(folder, { configFile }); installed = st.installedPath('ask-' + asked.toLowerCase()); } catch (err) { assert.match(err.message, /safety check/, asked + ': the scanner may refuse it first'); }
        if (!installed) continue;
        const r = loadModules([{ path: installed, grant: [asked] }], { log: quiet, dataDir: root, store: st, sandbox: provider(), caps: factory });
        assert.strictEqual(r.modules.length, 0, asked);
        assert.match(r.problems.join(' '), /can only ask for farmRead, statsRead, accountStatusRead/, asked);
    }
});

test('account ids: one per module for modules from outside (two modules cannot match their data), the old one for bundled modules, never the login', async () => {
    const a = factory({ id: 'mod-a', community: true }).farmRead.list()[0];
    const b = factory({ id: 'mod-b', community: true }).farmRead.list()[0];
    const legacy = factory({}).farmRead.list()[0];
    assert.notStrictEqual(a.accountId, b.accountId);
    assert.notStrictEqual(a.accountId, legacy.accountId);
    assert.strictEqual(factory({ id: 'mod-a', community: true }).farmRead.list()[0].accountId, a.accountId, 'stable');
    assert.strictEqual(legacy.accountId, factory({}).farmRead.list()[0].accountId, 'bundled modules keep the id their saved history uses');
    for (const x of [a, b]) assert.ok(!JSON.stringify(x).includes('secretlogin'));
    // the profile name only with the owner's explicit consent
    assert.strictEqual(a.label.startsWith('Account '), true);
    assert.strictEqual(factory({ id: 'mod-a', community: true, sharePersonaNames: true }).farmRead.list()[0].label, 'Persona Name');
    assert.strictEqual(legacy.label, 'Persona Name', 'unchanged for the bundled modules');
});

test('capabilities for a module from outside hold exactly the three read-only views, as plain frozen data', () => {
    const caps = factory({ id: 'x', community: true });
    assert.deepStrictEqual(Object.keys(caps).sort(), [...COMMUNITY_CAPABILITIES].sort());
    assert.ok(Object.isFrozen(caps));
    for (const gone of ['tokens', 'guard', 'twofa', 'sessions', 'profileNames']) assert.strictEqual(caps[gone], undefined);
});

test('the host allowlist and the child proxy list name the same methods', () => {
    const child = fs.readFileSync(path.join(__dirname, '..', 'src', 'module-child.js'), 'utf8');
    const block = child.slice(child.indexOf('const METHODS = {'), child.indexOf('};', child.indexOf('const METHODS = {')));
    for (const [group, methods] of Object.entries(CAPABILITY_METHODS)) {
        if (methods[0] === null) continue;
        const m = new RegExp(group + ": \\[([^\\]]*)\\]").exec(block);
        assert.ok(m, group);
        assert.deepStrictEqual(m[1].split(',').map((x) => x.trim().replace(/'/g, '')).sort(), [...methods].sort(), group);
    }
});

test('config: "sharePersonaNames" is a yes/no per module entry and is kept', () => {
    const c = validate({ modules: [{ path: '/x', sharePersonaNames: true }] });
    assert.strictEqual(c.modules[0].sharePersonaNames, true);
    assert.throws(() => validate({ modules: [{ path: '/x', sharePersonaNames: 'yes' }] }), /sharePersonaNames/);
});

// ---- the Network Broker capability (spec 4.7) ----
const NET_PROBE = `'use strict';
let next = 9000;
const waiting = new Map();
const fs = require('fs');
const frame = (m) => { const p = Buffer.from(JSON.stringify(Object.assign({ v: 1 }, m))); const h = Buffer.alloc(4); h.writeUInt32BE(p.length); return Buffer.concat([h, p]); };
const rawSend = (m) => fs.writeSync(1, frame(m));
let acc = Buffer.alloc(0);
process.stdin.on('data', (d) => { acc = Buffer.concat([acc, d]); while (acc.length >= 4 && acc.length >= 4 + acc.readUInt32BE(0)) { const n = acc.readUInt32BE(0); const m = JSON.parse(acc.subarray(4, 4 + n).toString()); acc = acc.subarray(4 + n); if (m && m.t === 'cap-res' && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } } });
const ask = (name, args) => new Promise((resolve) => { const id = next++; waiting.set(id, resolve); rawSend({ t: 'cap', id, name, args: args || [] }); });
const brief = (r) => (r.ok ? { ok: true, value: r.value } : { ok: false, status: r.error && r.error.status, code: r.error && r.error.code });
module.exports = { create() { return { async handle() {
  return {
    declared: brief(await ask('network.request', ['news.app', { appid: 440, count: 3 }])),
    notDeclared: brief(await ask('network.request', ['store.search', { term: 'x', cc: 'us', l: 'english' }])),
    url: brief(await ask('network.request', ['https://127.0.0.1/x', {}])),
    headers: brief(await ask('network.request', ['news.app', { appid: 440, count: 3, headers: { Cookie: 'a' } }])),
    ctor: brief(await ask('network.constructor', [])),
    blocked: brief(await ask('network.blockedUntil', ['news.app'])),
    many: brief(await ask('network.request', ['news.app', { appid: 440, count: 3 }, 1, 2, 3])),
    sessions: brief(await ask('sessions.list', []))
  };
}, stop() {} }; } };
`;

function fakeBroker() {
    const calls = [];
    return { calls, request: async (o) => { calls.push(o); if (!/^(news\.app|store\.search)$/.test(o.endpoint)) throw Object.assign(new Error('Unknown endpoint.'), { status: 404, code: 'UNKNOWN_ENDPOINT' }); if (!o.allowed.includes(o.endpoint)) throw Object.assign(new Error('not declared'), { status: 403, code: 'ENDPOINT_NOT_DECLARED' }); if (o.params && o.params.headers) throw Object.assign(new Error('Unknown parameter'), { status: 400, code: 'BAD_PARAMS' }); return { status: 200, body: '{"appnews":{}}', blockedUntil: 0 }; }, blockedUntil: () => 0 };
}

test('network capability: a granted module reaches only its declared endpoints; addresses, extra keys, other names and a community module are all refused by the host', async () => {
    const dir = path.join(root, 'probe-net'); fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'server.js'), NET_PROBE);
    const broker = fakeBroker();
    const f = buildCapabilities({ idlers: [idler], store, stats, salt: 'a'.repeat(64), broker });
    const host = startModule({ id: 'probe-net', dir, entryFile: 'server.js', provider: provider(), community: false, dataRoot: dir, grants: ['network'], caps: f({ id: 'probe-net', endpoints: ['news.app'] }), log: quiet });
    const out = await host.handle({ method: 'GET', route: '/', body: null });
    host.stop();
    assert.strictEqual(out.declared.ok, true);
    assert.strictEqual(out.declared.value.body, '{"appnews":{}}');
    assert.strictEqual(out.notDeclared.status, 403); assert.strictEqual(out.notDeclared.code, 'ENDPOINT_NOT_DECLARED', 'the error code travels to the module');
    assert.strictEqual(out.url.status, 404);
    assert.strictEqual(out.headers.status, 400);
    assert.strictEqual(out.ctor.status, 404);
    assert.strictEqual(out.blocked.ok, true);
    assert.strictEqual(out.many.ok, false, 'more than four arguments are refused');
    assert.strictEqual(out.sessions.status, 403, 'not granted');
    assert.ok(broker.calls.every((c) => c.moduleId === 'probe-net' && JSON.stringify(c.allowed) === '["news.app"]'), 'the module id and its declared endpoints come from the host, never from the module');

    const commHost = startModule({ id: 'probe-netc', dir, entryFile: 'server.js', provider: provider(), community: true, dataRoot: dir, grants: ['network'], caps: f({ id: 'probe-netc', community: true, endpoints: ['news.app'] }), log: quiet });
    const denied = await commHost.handle({ method: 'GET', route: '/', body: null });
    commHost.stop();
    assert.deepStrictEqual(commHost.granted, []);
    for (const k of ['declared', 'notDeclared', 'url', 'headers', 'blocked']) assert.strictEqual(denied[k].status, 403, 'community module: ' + k);
    assert.strictEqual(f({ id: 'x', community: true }).network, undefined);
    assert.ok(!COMMUNITY_CAPABILITIES.includes('network'));
});

test('manifest: "network.endpoints" must be known catalog ids, listed together with "needs": ["network"]', () => {
    const mk = (id, manifest) => path.join(root, 'ep', id) && makeModule(path.join(root, 'ep'), id, { manifest });
    const load = (folder) => loadModules([{ path: folder }], { log: quiet, dataDir: root, verify: false, unsafeInProcessForTests: true, caps: factory });
    const good = load(mk('ep-good', { needs: ['network'], network: { hosts: ['api.steampowered.com'], endpoints: ['news.app'], reason: 'x' } }));
    assert.deepStrictEqual(good.problems, []);
    for (const [id, manifest, re] of [
        ['ep-unknown', { needs: ['network'], network: { hosts: [], endpoints: ['https://evil.example'] } }, /endpoint ids/],
        ['ep-many', { needs: ['network'], network: { endpoints: ['news.app', 'news.app', 'news.app', 'news.app', 'news.app', 'news.app', 'news.app', 'news.app', 'news.app'] } }, /endpoint ids/],
        ['ep-noneeds', { needs: [], network: { endpoints: ['news.app'] } }, /does not list "network"/],
        ['ep-noendpoints', { needs: ['network'] }, /endpoints" is empty/]
    ]) {
        const r = load(mk(id, manifest));
        assert.strictEqual(r.modules.length, 0, id);
        assert.match(r.problems.join(' '), re, id);
    }
});

test('23.5: resourceRead answers numbers only, is not offered to a community module, and is in the host call list', async () => {
    const own = factory({ id: 'res-a' });
    assert.deepStrictEqual(Object.keys(own.resourceRead).sort(), ['profile', 'snapshot']);
    assert.deepStrictEqual(CAPABILITY_METHODS.resourceRead.slice().sort(), ['profile', 'snapshot']);
    assert.strictEqual(factory({ id: 'res-b', community: true }).resourceRead, undefined);
    assert.ok(!COMMUNITY_CAPABILITIES.includes('resourceRead'));
    const snap = await own.resourceRead.snapshot();
    const text = JSON.stringify([own.resourceRead.profile(), snap]);
    for (const secret of SECRETS.concat([dataDir, require('os').hostname()])) assert.ok(!text.includes(secret), 'leaked ' + secret);
    const walk = (v) => { if (v === null || typeof v === 'number' || typeof v === 'boolean') return; if (typeof v === 'string') { assert.ok(v.length <= 16, 'a long string: ' + v); return; } Object.values(v).forEach(walk); };
    walk(JSON.parse(text));
});
