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
const EventEmitter = require('node:events');
const { createAvatars, hashFrom, DEFAULT_HASH } = require('../src/avatars');
const { Idler } = require('../src/idler');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-avatars-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const HASH = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(400, 7)]);
const reply = (status, body) => ({ status, headers: { get: () => String(body ? body.length : 0) }, arrayBuffer: async () => body });

test('hashFrom accepts a Buffer or hex text, rejects anything else, maps "no picture" to the default', () => {
    assert.strictEqual(hashFrom(Buffer.from(HASH, 'hex')), HASH);
    assert.strictEqual(hashFrom(HASH.toUpperCase()), HASH);
    assert.strictEqual(hashFrom(Buffer.alloc(20)), DEFAULT_HASH);
    assert.strictEqual(hashFrom('../../etc/passwd'), null);
    assert.strictEqual(hashFrom(HASH + '00'), null);
    assert.strictEqual(hashFrom(null), null);
    assert.strictEqual(hashFrom(42), null);
});

test('avatars: downloads once, caches on disk, tries the next address, remembers a miss, refuses odd hashes', async () => {
    const calls = [];
    const fetchFn = async (url) => {
        calls.push(url);
        if (url.includes('fastly')) return reply(404, null);
        return reply(200, JPEG);
    };
    let clock = 1000;
    const a = createAvatars({ dir: tmp, fetchFn, now: () => clock });

    assert.strictEqual(await a.get('not-a-hash'), null);
    assert.strictEqual(await a.get('../x'), null);
    assert.strictEqual(calls.length, 0, 'an invalid hash never reaches the network');

    const first = await a.get(HASH);
    assert.ok(first.equals(JPEG));
    assert.strictEqual(calls.length, 2, 'fastly said 404, akamai answered');
    assert.ok(calls.every((u) => u.includes(HASH) && !u.includes('?')), 'only the hash is sent');

    await a.get(HASH);
    assert.strictEqual(calls.length, 2, 'second time comes from the cache folder');
    assert.ok(fs.existsSync(path.join(tmp, 'avatar-' + HASH + '.jpg')));

    const other = 'f'.repeat(40);
    const failing = createAvatars({ dir: tmp, fetchFn: async () => reply(500, null), now: () => clock });
    assert.strictEqual(await failing.get(other), null);
    clock += 1000;
    let again = 0;
    const counting = createAvatars({ dir: tmp, fetchFn: async () => { again++; return reply(500, null); }, now: () => clock });
    await counting.get(other); await counting.get(other);
    assert.strictEqual(again, 3, 'a failed hash is not retried for a while (3 addresses once, then nothing)');
});

test('avatars: ignores non-JPEG and oversized answers', async () => {
    const dir = path.join(tmp, 'bad');
    const html = Buffer.from('<html>' + 'x'.repeat(500));
    const big = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(200 * 1024)]);
    const a = createAvatars({ dir, fetchFn: async (u) => (u.includes('fastly') ? reply(200, html) : reply(200, big)) });
    assert.strictEqual(await a.get('1'.repeat(40)), null);
    assert.ok(!fs.existsSync(dir) || fs.readdirSync(dir).length === 0);
});

test('the idler learns its own picture hash from the "user" event only, and exposes a short public key, not a URL', () => {
    const client = new EventEmitter();
    client.steamID = '76561198000000001';
    client.getOwnedApps = () => [];
    client.picsCache = { apps: {} };
    client.gamesPlayed = () => {};
    client.setPersona = () => {};
    client.logOn = () => {};
    client.logOff = () => {};
    const requested = [];
    client.getPersonas = (ids) => requested.push(ids);
    const idler = new Idler({
        account: 'someone', client, enums: { EPersonaState: { Invisible: 7 }, EResult: {} },
        config: { persona: 'invisible', idle: { batchSize: 2, rotateHours: 6, excludeApps: [] } },
        store: { getState: () => null, setState() {} }, getToken: () => 'T', log: { info() {}, warn() {}, error() {} },
        timers: { setTimeout: () => ({}), clearTimeout() {} }
    });
    idler.start();
    client.emit('loggedOn');
    assert.deepStrictEqual(requested, [['76561198000000001']], 'asks Steam for its own persona once');

    client.emit('user', '76561198999999999', { avatar_hash: Buffer.from('b'.repeat(40), 'hex') });
    assert.strictEqual(idler.snapshot().avatar, null, 'another user is ignored');

    client.emit('user', '76561198000000001', { avatar_hash: Buffer.from(HASH, 'hex'), player_name: 'Alex' });
    assert.strictEqual(idler.snapshot().avatar, HASH.slice(0, 12));
    assert.strictEqual(idler.snapshot().name, 'Alex', 'the name from the same update fills in when accountInfo was not seen');
    assert.ok(!JSON.stringify(idler.snapshot()).includes(HASH), 'the full hash and any URL stay inside the process');

    client.emit('user', '76561198000000001', null);
    client.emit('user', '76561198000000001', { avatar_hash: 'nonsense' });
    assert.strictEqual(idler.snapshot().avatar, HASH.slice(0, 12), 'malformed updates change nothing');
});

test('log lines call the account by its Steam profile name once Steam has sent it, and by the masked login before', () => {
    const client = new EventEmitter();
    client.steamID = '76561198000000001';
    client.getOwnedApps = () => [];
    client.picsCache = { apps: {} };
    client.gamesPlayed = () => {};
    client.setPersona = () => {};
    client.logOn = () => {};
    client.logOff = () => {};
    client.getPersonas = () => {};
    const lines = [];
    const idler = new Idler({
        account: 'someone', client, enums: { EPersonaState: { Invisible: 7 }, EResult: {} },
        config: { persona: 'invisible', idle: { batchSize: 2, rotateHours: 6, excludeApps: [] } },
        store: { getState: () => null, setState() {} }, getToken: () => 'T',
        log: { info: (m) => lines.push(m), warn: (m) => lines.push(m), error: (m) => lines.push(m) },
        timers: { setTimeout: () => ({}), clearTimeout() {} }
    });
    idler.start();
    assert.match(lines[0], /^so\*\*\*e: logging in/);
    client.emit('accountInfo', 'Alex');
    lines.length = 0;
    idler.pause();
    assert.match(lines[0], /^Alex: paused/);
    assert.strictEqual(idler.label, 'so***e', 'the masked label still identifies the account for settings and stats');
});
