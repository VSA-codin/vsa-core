/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const EventEmitter = require('node:events');
const { Idler, classifyError } = require('../src/idler');

const enums = {
    EPersonaState: { Offline: 0, Online: 1, Invisible: 7 },
    EResult: { InvalidPassword: 5, AccessDenied: 15, Expired: 27, AccountDisabled: 43, LoggedInElsewhere: 6, RateLimitExceeded: 84, AccountLoginDeniedThrottle: 87 }
};

function fakeClient(owned, types) {
    const c = new EventEmitter();
    c.calls = [];
    c.picsCache = { apps: {} };
    owned.forEach((id) => { c.picsCache.apps[id] = { appinfo: { common: { type: (types && types[id]) || 'game' } } }; });
    c.getOwnedApps = () => owned;
    c.gamesPlayed = (a) => c.calls.push(['gamesPlayed', a]);
    c.setPersona = (p) => c.calls.push(['setPersona', p]);
    c.logOn = (d) => c.calls.push(['logOn', Object.keys(d)]);
    c.logOff = () => c.calls.push(['logOff']);
    return c;
}

function harness(opts = {}) {
    const client = fakeClient(opts.owned || [1, 2, 3, 4, 5], opts.types);
    const logs = [];
    const states = {};
    const store = {
        getState: (a) => states[a] || null,
        setState: (a, s) => { states[a] = s; },
        setToken: (a, t) => { states.token = t; }
    };
    const timers = { list: [], cleared: 0,
        setTimeout: (fn, ms) => { const t = { fn, ms }; timers.list.push(t); return t; },
        clearTimeout: () => { timers.cleared++; } };
    let clock = 1000000;
    const events = { planned: 0, needsLogin: [] };
    const idler = new Idler({
        account: 'vsampleaccount', client, enums,
        config: { persona: 'invisible', idle: { batchSize: 2, rotateHours: 6, excludeApps: opts.exclude || [] } },
        store, getToken: () => (opts.noToken ? null : 'REFRESH-TOKEN-SECRET'),
        log: { info: (m) => logs.push(m), warn: (m) => logs.push(m), error: (m) => logs.push(m) },
        dryRun: !!opts.dryRun, now: () => clock, timers,
        onPlanned: () => { events.planned++; }, onNeedsLogin: (a) => events.needsLogin.push(a)
    });
    return { client, logs, states, store, timers, idler, events, tick: (ms) => { clock += ms; } };
}

test('classifyError sorts errors into reauth / slow / retry', () => {
    assert.strictEqual(classifyError({ eresult: 5 }, enums.EResult), 'reauth');
    assert.strictEqual(classifyError({ eresult: 15 }, enums.EResult), 'reauth');
    assert.strictEqual(classifyError({ eresult: 6 }, enums.EResult), 'slow');
    assert.strictEqual(classifyError({ eresult: 84 }, enums.EResult), 'slow');
    assert.strictEqual(classifyError({ eresult: 3 }, enums.EResult), 'retry');
    assert.strictEqual(classifyError(new Error('boom'), enums.EResult), 'retry');
    assert.strictEqual(classifyError(null, enums.EResult), 'retry');
});

test('start logs in with the saved refresh token only (no password)', () => {
    const h = harness();
    h.idler.start();
    assert.deepStrictEqual(h.client.calls[0], ['logOn', ['refreshToken']]);
});

test('logged in: persona goes invisible, ownership starts the first batch and a rotation timer', () => {
    const h = harness();
    h.idler.start();
    h.client.emit('loggedOn');
    h.client.emit('ownershipCached');
    assert.deepStrictEqual(h.client.calls.filter((c) => c[0] === 'setPersona'), [['setPersona', 7]]);
    assert.deepStrictEqual(h.client.calls.filter((c) => c[0] === 'gamesPlayed'), [['gamesPlayed', [1, 2]]]);
    assert.strictEqual(h.timers.list.length, 1);
    assert.strictEqual(h.timers.list[0].ms, 6 * 3600 * 1000);
    assert.deepStrictEqual(h.states.vsampleaccount.batchIndex, 0);
    assert.strictEqual(h.events.planned, 1);
});

test('the rotation timer moves to the next batch and wraps around', () => {
    const h = harness();
    h.idler.start();
    h.client.emit('ownershipCached');
    h.tick(6 * 3600 * 1000);
    h.timers.list[0].fn();
    h.tick(6 * 3600 * 1000);
    h.timers.list[1].fn();
    h.tick(6 * 3600 * 1000);
    h.timers.list[2].fn();
    const played = h.client.calls.filter((c) => c[0] === 'gamesPlayed').map((c) => c[1]);
    assert.deepStrictEqual(played, [[1, 2], [3, 4], [5], [1, 2]]);
});

test('non-games and excluded apps are never played', () => {
    const h = harness({ owned: [1, 2, 3, 4], types: { 2: 'DLC' }, exclude: [4] });
    h.idler.start();
    h.client.emit('ownershipCached');
    assert.deepStrictEqual(h.client.calls.find((c) => c[0] === 'gamesPlayed')[1], [1, 3]);
});

test('dry run connects and plans but never plays or schedules rotation', () => {
    const h = harness({ dryRun: true });
    h.idler.start();
    h.client.emit('ownershipCached');
    assert.strictEqual(h.client.calls.filter((c) => c[0] === 'gamesPlayed').length, 0);
    assert.strictEqual(h.timers.list.length, 0);
    assert.ok(h.logs.some((l) => l.includes('would idle')));
});

test('another session playing pauses idling and resumes afterwards', () => {
    const h = harness();
    h.idler.start();
    h.client.emit('ownershipCached');
    h.client.emit('playingState', true, 570);
    assert.strictEqual(h.timers.cleared > 0, true);
    h.client.emit('ownershipCached'); // ignored while blocked
    assert.strictEqual(h.client.calls.filter((c) => c[0] === 'gamesPlayed').length, 1);
    h.client.emit('playingState', false, 0);
    assert.strictEqual(h.client.calls.filter((c) => c[0] === 'gamesPlayed').length, 2);
});

test('a rejected login stops retrying and asks for a new login', () => {
    const h = harness();
    h.idler.start();
    h.client.emit('error', Object.assign(new Error('x'), { eresult: 5 }));
    assert.deepStrictEqual(h.events.needsLogin, ['vsampleaccount']);
    assert.strictEqual(h.timers.list.length, 0);
});

test('network errors retry with growing delays', () => {
    const h = harness();
    h.idler.start();
    h.client.emit('error', new Error('net'));
    h.client.emit('error', new Error('net'));
    assert.deepStrictEqual(h.timers.list.map((t) => t.ms), [30000, 60000]);
    h.timers.list[1].fn();
    assert.strictEqual(h.client.calls.filter((c) => c[0] === 'logOn').length, 2);
});

test('no saved token means needs login without touching Steam', () => {
    const h = harness({ noToken: true });
    h.idler.start();
    assert.deepStrictEqual(h.events.needsLogin, ['vsampleaccount']);
    assert.strictEqual(h.client.calls.length, 0);
});

test('logs never contain the token or the full login name', () => {
    const h = harness();
    h.idler.start();
    h.client.emit('loggedOn');
    h.client.emit('ownershipCached');
    h.client.emit('error', new Error('net'));
    h.client.emit('refreshToken', 'NEW-TOKEN');
    const text = h.logs.join('\n');
    assert.ok(!text.includes('REFRESH-TOKEN-SECRET') && !text.includes('NEW-TOKEN'));
    assert.ok(!text.includes('vsampleaccount'));
    assert.ok(text.includes('vs***t'));
    assert.strictEqual(h.states.token, 'NEW-TOKEN');
});

test('stop clears timers and leaves Steam', () => {
    const h = harness();
    h.idler.start();
    h.client.emit('ownershipCached');
    h.idler.stop();
    const names = h.client.calls.map((c) => c[0]);
    assert.ok(names.includes('logOff'));
    assert.deepStrictEqual(h.client.calls.filter((c) => c[0] === 'gamesPlayed').pop(), ['gamesPlayed', []]);
});

test('the panel shows the Steam profile name (emoji kept, control characters dropped), not the login', () => {
    const h = harness();
    h.idler.start();
    assert.strictEqual(h.idler.snapshot().name, 'vs***t', 'before Steam sends the name, the masked login is shown');

    h.client.emit('accountInfo', 'Alex\u{1F90D}');
    assert.strictEqual(h.idler.snapshot().name, 'Alex\u{1F90D}');
    assert.strictEqual(h.idler.snapshot().account, 'vs***t', 'logs and counters keep the masked login');

    h.client.emit('accountInfo', '  Eve\n\u202Eil\u0000  ');
    assert.strictEqual(h.idler.snapshot().name, 'Eveil');

    h.client.emit('accountInfo', 'x'.repeat(200));
    assert.strictEqual(h.idler.snapshot().name.length, 64);

    h.client.emit('accountInfo', '');
    assert.strictEqual(h.idler.snapshot().name, 'vs***t');
    h.client.emit('accountInfo', null);
    assert.strictEqual(h.idler.snapshot().name, 'vs***t');
    assert.ok(!JSON.stringify(h.idler.snapshot()).includes('vsampleaccount'));
});
