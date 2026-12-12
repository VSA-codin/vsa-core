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
const http = require('node:http');
const { createProjectGroup, parseGroup, GroupError, FILE } = require('../src/project-group');
const { createWebServer } = require('../src/web/server');

const GID = '103582791444444444';
const STEAM_ID = '76561198000000001';

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-group-')); }

// A fake Steam community: records what was asked, answers like the library does (callback style).
function fakeCommunity(world) {
    return {
        setCookies(c) { this.cookies = c; },
        loggedIn(cb) { cb(null, world.loggedIn !== false); },
        getSteamGroup(vanity, cb) {
            world.asked.push(['group', vanity, this.cookies ? 'session' : 'anonymous']);
            if (world.groupError || (world.anonGroupError && !this.cookies)) return cb(new Error(world.groupError || world.anonGroupError));
            cb(null, { steamID: { getSteamID64: () => GID } });
        },
        joinGroup(gid, cb) { world.asked.push(['join', gid, this.cookies && this.cookies[0]]); cb(world.joinError ? new Error(world.joinError) : null); },
        getSteamUser(id, cb) {
            world.asked.push(['user', id]);
            if (world.profileError) return cb(new Error('no profile'));
            cb(null, { groups: world.groups === undefined ? null : world.groups });
        }
    };
}

function idler(label, opts = {}) {
    const calls = { renew: 0 };
    return {
        label, calls,
        webSessionInfo: () => ({ steamId: opts.steamId === undefined ? STEAM_ID : opts.steamId, name: label, cookies: opts.cookies === undefined ? ['sessionid=abc'] : opts.cookies }),
        renewWebSession() { calls.renew++; return true; }
    };
}

function make(idlers, world = {}) {
    world.asked = world.asked || [];
    const pauses = [];
    const dir = tmp();
    const group = createProjectGroup({ dir, idlers, deps: { createCommunity: () => fakeCommunity(world), pause: async (ms) => { pauses.push(ms); } } });
    return { group, world, pauses, dir };
}

test('only a Steam group page link or a group ID is accepted', () => {
    assert.deepStrictEqual(parseGroup('https://steamcommunity.com/groups/vsa-core'), { vanity: 'vsa-core' });
    assert.deepStrictEqual(parseGroup('https://steamcommunity.com/groups/VSA_Core/'), { vanity: 'VSA_Core' });
    assert.deepStrictEqual(parseGroup('https://steamcommunity.com/gid/' + GID), { gid: GID });
    assert.deepStrictEqual(parseGroup(GID), { gid: GID });
    for (const bad of ['', '   ', 'vsa-core', 'http://steamcommunity.com/groups/x1', 'https://evil.example/groups/vsa-core', 'https://steamcommunity.com.evil.example/groups/vsa-core',
        'https://steamcommunity.com/groups/a', 'https://steamcommunity.com/groups/vsa core', 'https://steamcommunity.com/groups/vsa-core/../x', 'https://steamcommunity.com/groups/vsa-core?x=1',
        'https://steamcommunity.com/id/someone', '76561198000000001', '1035827914', null, undefined, 'x'.repeat(300)]) {
        assert.throws(() => parseGroup(bad), GroupError, 'refused: ' + String(bad).slice(0, 40));
    }
});

test('set, show and clear: only the group link is stored, readable by the owner only', () => {
    const { group, dir } = make([]);
    assert.strictEqual(group.snapshot().configured, false);
    const snap = group.set('https://steamcommunity.com/groups/vsa-core');
    assert.strictEqual(snap.configured, true);
    assert.strictEqual(snap.url, 'https://steamcommunity.com/groups/vsa-core');
    const file = path.join(dir, FILE);
    assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).group, 'https://steamcommunity.com/groups/vsa-core');
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);
    assert.throws(() => group.set('nonsense'), GroupError);
    assert.strictEqual(group.snapshot().url, 'https://steamcommunity.com/groups/vsa-core', 'a refused link changes nothing');
    assert.strictEqual(group.clear(), true);
    assert.strictEqual(group.clear(), false);
    assert.strictEqual(group.snapshot().configured, false);
    fs.writeFileSync(file, '{ broken');
    assert.strictEqual(group.snapshot().configured, false, 'a damaged file means "not set", not a crash');
});

test('joining needs a group, picks and a free slot', async () => {
    const a = idler('ab***cd');
    const { group } = make([a]);
    await assert.rejects(group.join([{ id: 0, label: 'ab***cd' }]), /not set yet/);
    group.set('https://steamcommunity.com/groups/vsa-core');
    await assert.rejects(group.join([]), /at least one/);
    await assert.rejects(group.join('x'), /at least one/);
    await assert.rejects(group.join(Array.from({ length: 51 }, () => ({ id: 0, label: 'ab***cd' }))), /Too many/);
});

test('an account that is in the group afterwards is reported as joined; the group name is looked up once', async () => {
    const a = idler('ab***cd'); const b = idler('ef***gh');
    const world = { groups: [{ steamID: { getSteamID64: () => GID } }] };
    const { group, pauses } = make([a, b], world);
    group.set('https://steamcommunity.com/groups/vsa-core');
    const results = await group.join([{ id: 0, label: 'ab***cd' }, { id: 1, label: 'ef***gh' }]);
    assert.deepStrictEqual(results.map((r) => r.status), ['joined', 'joined']);
    assert.strictEqual(world.asked.filter((x) => x[0] === 'group').length, 1, 'one lookup of the group name');
    assert.deepStrictEqual(world.asked.filter((x) => x[0] === 'join').map((x) => x[1]), [GID, GID]);
    assert.deepStrictEqual(pauses.length, 1, 'a pause between the accounts, none before the first');
    assert.deepStrictEqual(group.snapshot().results.map((r) => r.id), [0, 1]);
});

test('a group ID link needs no lookup', async () => {
    const world = { groups: [{ steamID: { getSteamID64: () => GID } }] };
    const { group } = make([idler('ab***cd')], world);
    group.set('https://steamcommunity.com/gid/' + GID);
    await group.join([{ id: 0, label: 'ab***cd' }]);
    assert.strictEqual(world.asked.filter((x) => x[0] === 'group').length, 0);
});

test('Steam gave no error but the account is not listed (or its profile is private): "requested", never "joined"', async () => {
    const a = idler('ab***cd');
    const listedElsewhere = { groups: [{ steamID: { getSteamID64: () => '103582791400000000' } }] };
    let t = make([a], listedElsewhere); t.group.set('https://steamcommunity.com/groups/vsa-core');
    assert.strictEqual((await t.group.join([{ id: 0, label: 'ab***cd' }]))[0].status, 'requested');
    t = make([a], { groups: null }); t.group.set('https://steamcommunity.com/groups/vsa-core');
    const r = (await t.group.join([{ id: 0, label: 'ab***cd' }]))[0];
    assert.strictEqual(r.status, 'requested');
    assert.match(r.message, /private/);
    t = make([a], { profileError: true }); t.group.set('https://steamcommunity.com/groups/vsa-core');
    assert.strictEqual((await t.group.join([{ id: 0, label: 'ab***cd' }]))[0].status, 'requested');
});

test('problems are reported per account and never stop the others', async () => {
    const good = idler('ab***cd'); const noSession = idler('ef***gh', { cookies: [] }); const noId = idler('ij***kl', { steamId: null });
    const world = { groups: [{ steamID: { getSteamID64: () => GID } }] };
    const { group } = make([good, noSession, noId], world);
    group.set('https://steamcommunity.com/groups/vsa-core');
    const results = await group.join([{ id: 1, label: 'ef***gh' }, { id: 2, label: 'ij***kl' }, { id: 0, label: 'ab***cd' }, { id: 7, label: 'zz' }, { id: 0, label: 'wrong' }]);
    assert.deepStrictEqual(results.map((r) => r.status), ['no-session', 'no-session', 'joined', 'failed', 'failed']);
    assert.strictEqual(noSession.calls.renew, 1, 'the account is asked to renew its web session');
    assert.strictEqual(noId.calls.renew, 1);
    assert.match(results[3].message, /not in the list/);
    // a rejected session and a Steam error
    const t = make([idler('ab***cd')], { loggedIn: false }); t.group.set('https://steamcommunity.com/groups/vsa-core');
    assert.strictEqual((await t.group.join([{ id: 0, label: 'ab***cd' }]))[0].status, 'no-session');
    const u = make([idler('ab***cd')], { joinError: 'HTTP error 429' }); u.group.set('https://steamcommunity.com/groups/vsa-core');
    const f = (await u.group.join([{ id: 0, label: 'ab***cd' }]))[0];
    assert.strictEqual(f.status, 'failed');
    assert.match(f.message, /429/);
});

test('no cookie, login or result reaches the disk or the answer', async () => {
    const a = idler('ab***cd', { cookies: ['sessionid=SECRETCOOKIE'] });
    const world = { groups: [{ steamID: { getSteamID64: () => GID } }] };
    const { group, dir } = make([a], world);
    group.set('https://steamcommunity.com/groups/vsa-core');
    const results = await group.join([{ id: 0, label: 'ab***cd' }]);
    const everything = fs.readdirSync(dir).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n') + JSON.stringify(results) + JSON.stringify(group.snapshot());
    assert.ok(!/SECRETCOOKIE|sessionid|7656119/.test(everything));
    assert.deepStrictEqual(fs.readdirSync(dir), [FILE], 'only the group link is on disk');
});

test('two joins at once are refused', async () => {
    const world = { asked: [], groups: [{ steamID: { getSteamID64: () => GID } }] };
    let release;
    const gate = new Promise((r) => { release = r; });
    const dir = tmp();
    const a = idler('ab***cd');
    const group = createProjectGroup({ dir, idlers: [a], deps: { createCommunity: () => fakeCommunity(world), pause: () => gate } });
    group.set('https://steamcommunity.com/groups/vsa-core');
    const first = group.join([{ id: 0, label: 'ab***cd' }, { id: 0, label: 'ab***cd' }]);
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(group.snapshot().busy, true);
    await assert.rejects(group.join([{ id: 0, label: 'ab***cd' }]), /already running/);
    release();
    await first;
    assert.strictEqual(group.snapshot().busy, false);
});

// ---- the panel route ----

const TOKEN = 'c'.repeat(64);
async function panel(controller) {
    const server = createWebServer({ controller, token: TOKEN, host: '127.0.0.1', port: 0, log: { warn() {} } });
    const addr = await server.listen();
    const origin = 'http://127.0.0.1:' + addr.port;
    const request = (opts) => new Promise((resolve, reject) => {
        const body = opts.body === undefined ? null : JSON.stringify(opts.body);
        const headers = { Host: '127.0.0.1:' + addr.port, ...(opts.headers || {}) };
        if (body !== null) headers['Content-Type'] = 'application/json';
        const req = http.request({ host: '127.0.0.1', port: addr.port, method: opts.method || 'GET', path: opts.path, headers }, (res) => {
            let text = '';
            res.on('data', (d) => { text += d; });
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, json: () => JSON.parse(text) }));
        });
        req.on('error', reject);
        if (body !== null) req.write(body);
        req.end();
    });
    const login = await request({ method: 'POST', path: '/api/login', headers: { Origin: origin }, body: { token: TOKEN } });
    return { server, request, origin, cookie: String(login.headers['set-cookie'][0]).split(';')[0] };
}

test('route /api/group: needs the session, a same-origin JSON post, and passes only picks to the controller', async () => {
    const seen = [];
    const controller = {
        snapshot: () => ({ version: '1', startedAt: 1, accounts: [] }),
        group: () => ({ configured: true, url: 'https://steamcommunity.com/groups/vsa-core', busy: false, results: null }),
        groupJoin: async (picks) => { seen.push(picks); if (!picks || !picks.length) throw new GroupError('Pick at least one account.'); return picks.map((p) => ({ id: p.id, status: 'joined', message: 'ok' })); }
    };
    const t = await panel(controller);
    try {
        assert.strictEqual((await t.request({ path: '/api/group' })).status, 401, 'no session, no answer');
        const get = await t.request({ path: '/api/group', headers: { Cookie: t.cookie } });
        assert.strictEqual(get.status, 200);
        assert.strictEqual(get.json().url, 'https://steamcommunity.com/groups/vsa-core');
        const noOrigin = await t.request({ method: 'POST', path: '/api/group', headers: { Cookie: t.cookie }, body: { accounts: [{ id: 0, label: 'x' }] } });
        assert.strictEqual(noOrigin.status, 403, 'a post from another page is refused');
        assert.deepStrictEqual(seen, []);
        const ok = await t.request({ method: 'POST', path: '/api/group', headers: { Cookie: t.cookie, Origin: t.origin }, body: { accounts: [{ id: 0, label: 'x' }] } });
        assert.strictEqual(ok.status, 200);
        assert.deepStrictEqual(ok.json().results.map((r) => r.status), ['joined']);
        assert.deepStrictEqual(seen, [[{ id: 0, label: 'x' }]]);
        const bad = await t.request({ method: 'POST', path: '/api/group', headers: { Cookie: t.cookie, Origin: t.origin }, body: { accounts: [] } });
        assert.strictEqual(bad.status, 400);
        assert.match(bad.json().error, /at least one/);
    } finally { await t.server.close(); }
});

test('route /api/group is absent without a controller part for it, and the asset is served', async () => {
    const t = await panel({ snapshot: () => ({ version: '1', startedAt: 1, accounts: [] }) });
    try {
        assert.strictEqual((await t.request({ path: '/api/group', headers: { Cookie: t.cookie } })).status, 404);
        assert.strictEqual((await t.request({ path: '/welcome.js' })).status, 200);
    } finally { await t.server.close(); }
});

test('Steam limiting the anonymous group lookup (HTTP 429): the lookup is repeated once with the account session', async () => {
    const a = idler('ab***cd');
    const { group, world } = make([a], { anonGroupError: 'HTTP error 429', groups: [{ steamID: { getSteamID64: () => GID } }] });
    group.set('https://steamcommunity.com/groups/vsa-core');
    const out = await group.join([{ id: 0, label: 'ab***cd' }]);
    assert.strictEqual(out[0].status, 'joined');
    assert.deepStrictEqual(world.asked.filter((q) => q[0] === 'group').map((q) => q[2]), ['anonymous', 'session']);
    await group.join([{ id: 0, label: 'ab***cd' }]);
    assert.strictEqual(world.asked.filter((q) => q[0] === 'group').length, 2, 'the ID is kept in memory, no third lookup');
});

test('Steam limiting every lookup: a plain message, nothing is joined', async () => {
    const a = idler('ab***cd');
    const { group, world } = make([a], { groupError: 'HTTP error 429' });
    group.set('https://steamcommunity.com/groups/vsa-core');
    await assert.rejects(group.join([{ id: 0, label: 'ab***cd' }]), (err) => err instanceof GroupError && /limiting requests/.test(err.message) && /few minutes/.test(err.message) && !/HTTP error 429$/.test(err.message));
    assert.ok(!world.asked.some((q) => q[0] === 'join'));
    // the slot is free again afterwards
    world.groupError = null;
    const out = await group.join([{ id: 0, label: 'ab***cd' }]);
    assert.strictEqual(out[0].status === 'requested' || out[0].status === 'joined', true);
});
