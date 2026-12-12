/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const totp = require('../../r4r/steam-2fa/src/totp');
const { create } = require('../../src/twofa-service');

const SHARED = Buffer.from('0123456789abcdefghij').toString('base64');
const TOKEN = 'REFRESH-TOKEN-SECRET-xyz';
const silent = { info() {}, warn() {} };

// In-memory stand-ins for the secrets file and the login tokens.
function stores(opts = {}) {
    const saved = Object.assign({}, opts.saved || {});
    const pending = {};
    const secrets = {
        listAccounts: () => Object.keys(saved),
        hasAccountSecrets: (n) => Boolean(saved[n]),
        getAccountSecrets: (n) => saved[n] || null,
        readPending: (n) => (pending[n] ? pending[n] : null),
        writePending: (n, d) => { if (opts.readOnly) throw Object.assign(new Error('ro'), { code: 'EROFS' }); pending[n] = d; },
        saveAccountSecrets: (n, d) => { if (opts.saveFails) throw new Error('disk'); saved[n] = { shared_secret: d.shared_secret, identity_secret: d.identity_secret, revocation_code: d.revocation_code }; },
        deletePending: (n) => { delete pending[n]; }
    };
    const tokens = { listAccounts: () => opts.accounts || ['vsampleaccount', 'withguard'], getToken: (n) => ((opts.accounts || ['vsampleaccount', 'withguard']).includes(n) ? TOKEN : null) };
    return { saved, pending, secrets, tokens };
}

function fakeSteam(script = {}) {
    const calls = [];
    const factory = () => {
        const c = new EventEmitter();
        c.logOn = (d) => { calls.push(['logOn', d.refreshToken]); setImmediate(() => (script.logonError ? c.emit('error', new Error(script.logonError)) : c.emit('loggedOn'))); };
        c.logOff = () => calls.push(['logOff']);
        c.enableTwoFactor = async () => { calls.push(['enable']); return script.enable || { status: 1, shared_secret: SHARED, identity_secret: 'aWQ=', revocation_code: 'R99999', phone_number_hint: '42' }; };
        c.finalizeTwoFactor = async (secret, code) => { calls.push(['finalize', secret, code]); if (script.finalizeError) throw new Error(script.finalizeError); };
        return c;
    };
    factory.calls = calls;
    return factory;
}

function make(o = {}, script = {}) {
    const st = stores(o);
    const steam = fakeSteam(script);
    const clock = { t: 1000000 };
    const mod = create({ options: {}, log: silent, dataDir: '/unused', deps: { tokens: st.tokens, secrets: st.secrets, totp, createClient: steam, names: () => new Map([['vsampleaccount', 'Vac'], ['withguard', 'Guarded'], ['tokenless', 'Tokenless']].concat(o.names || [])), now: () => clock.t } });
    return { mod, st, steam, clock };
}

const get = (mod, route) => mod.handle({ method: 'GET', route, body: {} });
const post = (mod, route, body) => mod.handle({ method: 'POST', route, body });

test('codes: the list has handles and profile names only, never a code, a secret or a login', async () => {
    const { mod } = make({ saved: { withguard: { shared_secret: SHARED, identity_secret: 'aWQ=', revocation_code: 'R12345' } } });
    const { codes } = await get(mod, 'codes');
    assert.strictEqual(codes.length, 1);
    assert.deepStrictEqual(Object.keys(codes[0]).sort(), ['id', 'label', 'n']);
    assert.strictEqual(codes[0].label, 'Guarded');
    const text = JSON.stringify(codes);
    for (const s of [SHARED, 'R12345', 'withguard', TOKEN]) assert.ok(!text.includes(s));
});

test('code: one real 5-character code and the seconds left, only for the account asked about', async () => {
    const { mod } = make({ saved: { withguard: { shared_secret: SHARED } } });
    const id = (await get(mod, 'codes')).codes[0].id;
    const out = await post(mod, 'code', { id });
    assert.deepStrictEqual(Object.keys(out).sort(), ['code', 'secondsLeft']);
    assert.match(out.code, /^[0-9A-Z]{5}$/);
    assert.ok(out.secondsLeft >= 1 && out.secondsLeft <= 30);
    await assert.rejects(post(mod, 'code', { id: 'nope' }), (e) => e.status === 404);
    const noSecret = make({ saved: { withguard: { shared_secret: SHARED } } });
    const other = (await get(noSecret.mod, 'state')).accounts.find((a) => a.label === 'Vac').id;
    await assert.rejects(post(noSecret.mod, 'code', { id: other }), (e) => e.status === 404);
});

test('names: no login or masked login anywhere; the name comes from the running idler first, an unknown one is null', async () => {
    const st = stores({ saved: { withguard: { shared_secret: SHARED }, broken: { shared_secret: 'AAAA' } }, accounts: ['withguard', 'vsampleaccount', 'unnamed'] });
    const mod = create({ options: {}, log: silent, dataDir: '/unused', profileNames: () => new Map([['withguard', 'Alex']]), deps: { tokens: st.tokens, secrets: st.secrets, totp, createClient: fakeSteam(), names: () => new Map([['withguard', 'Old name'], ['vsampleaccount', 'Vac']]), now: () => 1000000 } });
    assert.deepStrictEqual((await get(mod, 'codes')).codes.map((c) => c.label), ['Alex']);
    const labels = (await get(mod, 'state')).accounts.map((a) => a.label).sort((a, b) => String(a).localeCompare(String(b)));
    assert.deepStrictEqual(labels, ['Alex', 'null', 'null', 'Vac'].map((x) => (x === 'null' ? null : x)), 'unnamed and broken accounts have no label');
    const text = JSON.stringify(await get(mod, 'state')) + JSON.stringify(await get(mod, 'codes'));
    for (const s of ['withguard', 'vsampleaccount', 'unnamed', 'broken', 'wi***d', 'un***d', 'br***n']) assert.ok(!text.includes(s), s);
});

test('state: who has Guard, who can be set up (has a login token), nothing but masked names and handles', async () => {
    const { mod } = make({ saved: { withguard: { shared_secret: SHARED } } });
    const { accounts } = await get(mod, 'state');
    const by = Object.fromEntries(accounts.map((a) => [a.label, a]));
    assert.strictEqual(by['Guarded'].guard, true);
    assert.strictEqual(by['Guarded'].canSetup, false);
    assert.strictEqual(by['Vac'].guard, false);
    assert.strictEqual(by['Vac'].canSetup, true);
    assert.ok(!JSON.stringify(accounts).includes('vsampleaccount'));
    assert.ok(!JSON.stringify(accounts).includes(TOKEN));
});

test('set-up: begin saves the secret as pending at once, finish confirms with Steam, saves the secrets and clears the pending file', async () => {
    const { mod, st, steam, clock } = make({ saved: { withguard: { shared_secret: SHARED } } });
    const id = (await get(mod, 'state')).accounts.find((a) => a.label === 'Vac').id;

    const begun = await post(mod, 'begin', { id });
    assert.deepStrictEqual(begun, { ok: true, resumed: false, hint: '42' });
    assert.ok(st.pending.vsampleaccount, 'the pending file exists before the code is typed');
    assert.deepStrictEqual(steam.calls.filter((c) => c[0] === 'logOn'), [['logOn', TOKEN]]);
    assert.ok(steam.calls.some((c) => c[0] === 'logOff'));
    assert.strictEqual((await get(mod, 'state')).accounts.find((a) => a.id === id).pending, true);

    clock.t += 10000;
    await assert.rejects(post(mod, 'finish', { id, code: '' }), (e) => e.status === 400);
    assert.deepStrictEqual(await post(mod, 'finish', { id, code: ' AB12C ' }), { ok: true });
    assert.deepStrictEqual(steam.calls.find((c) => c[0] === 'finalize'), ['finalize', SHARED, 'AB12C']);
    assert.strictEqual(st.saved.vsampleaccount.revocation_code, 'R99999');
    assert.strictEqual(st.pending.vsampleaccount, undefined);
    assert.strictEqual((await get(mod, 'codes')).codes.length, 2);
});

test('set-up: a wrong activation code keeps the pending set-up; a failed save keeps the pending file and says so', async () => {
    const wrong = make({}, { finalizeError: 'Invalid activation code' });
    const id = (await get(wrong.mod, 'state')).accounts.find((a) => a.label === 'Vac').id;
    await post(wrong.mod, 'begin', { id });
    wrong.clock.t += 10000;
    await assert.rejects(post(wrong.mod, 'finish', { id, code: 'WRONG1' }), (e) => e.status === 400 && /wrong/.test(e.message));
    assert.ok(wrong.st.pending.vsampleaccount);

    const bad = make({ saveFails: true });
    const id2 = (await get(bad.mod, 'state')).accounts.find((a) => a.label === 'Vac').id;
    await post(bad.mod, 'begin', { id: id2 });
    bad.clock.t += 10000;
    await assert.rejects(post(bad.mod, 'finish', { id: id2, code: 'AB12C' }), (e) => e.status === 500 && /pending file/.test(e.message));
    assert.ok(bad.st.pending.vsampleaccount, 'the secret is not deleted when saving failed');
});

test('set-up: refusals from Steam, a login failure without the token, a read-only secrets folder, rate gates, unknown ids', async () => {
    const already = make({}, { enable: { status: 29 } });
    const id = (await get(already.mod, 'state')).accounts.find((a) => a.label === 'Vac').id;
    await assert.rejects(post(already.mod, 'begin', { id }), (e) => e.status === 409 && /already has an authenticator/.test(e.message));

    const denied = make({}, { enable: { status: 2 } });
    await assert.rejects(post(denied.mod, 'begin', { id: (await get(denied.mod, 'state')).accounts.find((a) => a.label === 'Vac').id }), (e) => e.status === 502 && /status 2/.test(e.message));

    const down = make({}, { logonError: 'LoggedInElsewhere ' + TOKEN });
    await assert.rejects(post(down.mod, 'begin', { id: (await get(down.mod, 'state')).accounts.find((a) => a.label === 'Vac').id }), (e) => e.status === 502 && !e.message.includes(TOKEN));

    const ro = make({ readOnly: true });
    await assert.rejects(post(ro.mod, 'begin', { id: (await get(ro.mod, 'state')).accounts.find((a) => a.label === 'Vac').id }), (e) => e.status === 500 && /ReadWritePaths/.test(e.message));

    const gate = make();
    const gid = (await get(gate.mod, 'state')).accounts.find((a) => a.label === 'Vac').id;
    await post(gate.mod, 'begin', { id: gid });
    await post(gate.mod, 'cancel', { id: gid });
    await assert.rejects(post(gate.mod, 'begin', { id: gid }), (e) => e.status === 429);
    await assert.rejects(post(gate.mod, 'begin', { id: 'nope' }), (e) => e.status === 404);
    await assert.rejects(get(gate.mod, 'secrets'), (e) => e.status === 404);
});

test('set-up: an account that already has a secret cannot be set up again, and one without a token cannot start', async () => {
    const { mod } = make({ saved: { withguard: { shared_secret: SHARED } } });
    const guarded = (await get(mod, 'state')).accounts.find((a) => a.label === 'Guarded').id;
    await assert.rejects(post(mod, 'begin', { id: guarded }), (e) => e.status === 409);

    const only = make({ accounts: ['vsampleaccount'], saved: { tokenless: { shared_secret: SHARED } } });
    const tokenless = (await get(only.mod, 'state')).accounts.find((a) => a.label === 'Tokenless').id;
    assert.strictEqual((await get(only.mod, 'state')).accounts.find((a) => a.id === tokenless).canSetup, false);
});

test('code: at most 20 codes a minute, then 429; the capability object has exactly six operations and no secret or token reader', async () => {
    const { mod, clock } = make({ saved: { withguard: { shared_secret: SHARED } } });
    const id = (await get(mod, 'codes')).codes[0].id;
    for (let i = 0; i < 20; i++) await post(mod, 'code', { id });
    await assert.rejects(post(mod, 'code', { id }), (e) => e.status === 429);
    clock.t += 61000;
    assert.ok((await post(mod, 'code', { id })).code);
    const { createTwofaService } = require('../../src/twofa-service');
    const svc = createTwofaService({ deps: { tokens: { listAccounts: () => [], getToken: () => null }, secrets: stores().secrets, totp } });
    assert.deepStrictEqual(Object.keys(svc.api).sort(), ['begin', 'cancel', 'code', 'codes', 'finish', 'state']);
    await assert.rejects(svc.api.code(12345), (e) => e.status === 400, 'an id that is not text is refused');
});

test('the 2FA page module is a thin proxy: it passes the six requests to the capability and holds no secret or token', async () => {
    const { create: thin } = require('../panel-module/server');
    const seen = [];
    const twofa = { state: () => 's', codes: () => 'c', code: (id) => { seen.push(['code', id]); return 'x'; }, begin: (id) => { seen.push(['begin', id]); }, finish: (id, c) => { seen.push(['finish', id, c]); }, cancel: (id) => { seen.push(['cancel', id]); } };
    const m = thin({ twofa });
    assert.strictEqual(await m.handle({ method: 'GET', route: 'state', body: {} }), 's');
    await m.handle({ method: 'POST', route: 'finish', body: { id: 'a', code: '12345' } });
    await m.handle({ method: 'POST', route: 'code', body: { id: { evil: 1 } } });
    assert.deepStrictEqual(seen, [['finish', 'a', '12345'], ['code', '']]);
    await assert.rejects(m.handle({ method: 'GET', route: 'secrets', body: {} }), (e) => e.status === 404);
    await assert.rejects(thin({}).handle({ method: 'GET', route: 'state', body: {} }), (e) => e.status === 503);
    const text = require('fs').readFileSync(require.resolve('../panel-module/server'), 'utf8');
    assert.ok(!/require\(/.test(text) && !/token|secret(?!s)/i.test(text.replace(/\/\/.*$/gm, '')), 'no require, no token or secret in the page module code');
});
