/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { buildCapabilities, COMMUNITY_CAPABILITIES } = require('../src/capabilities');
const { createIntelligence } = require('../src/shared-intelligence');
const { CAPABILITY_METHODS, CAPABILITIES } = require('../src/module-host');
const sdk = require('../src/module-sdk');

const idler = (lib) => ({ account: 'secretlogin', personaName: 'Persona', status: 'online', library: () => lib, snapshot: () => ({}), webSessionInfo: () => ({ steamId: '76561198000000001', name: 'Persona' }), renewWebSession: () => true });
const mk = (lib = [{ appid: 440, name: 'Team Fortress 2' }, { appid: 570, name: 'Dota 2' }]) => {
    const idlers = [idler(lib), idler(lib)];
    const intel = createIntelligence({ idlers: () => idlers });
    const f = buildCapabilities({ idlers, store: { dir: null, listAccounts: () => [], getToken: () => '' }, salt: 'a'.repeat(64), intelligence: () => intel });
    return f('mod-x');
};

test('gameMetadata is a known read capability, bundled modules only, with exactly three methods', () => {
    assert.ok(CAPABILITIES.includes('gameMetadata'));
    assert.deepStrictEqual([...CAPABILITY_METHODS.gameMetadata], ['get', 'search', 'status']);
    assert.ok(!COMMUNITY_CAPABILITIES.includes('gameMetadata'), 'a module from outside must not hold it');
    assert.strictEqual(sdk.CAPABILITIES.gameMetadata.community, false);
    assert.deepStrictEqual(sdk.CAPABILITIES.gameMetadata.methods, ['get', 'search', 'status']);
});

test('it answers with names and a COUNT of owners, never which account', () => {
    const c = mk();
    const one = c.gameMetadata.get(440);
    assert.strictEqual(one.name, 'Team Fortress 2'); assert.strictEqual(one.ownedByAccounts, 2);
    assert.strictEqual(c.gameMetadata.get(999999), null);
    assert.deepStrictEqual(c.gameMetadata.search('dota').map((g) => g.appid), [570]);
    assert.strictEqual(c.gameMetadata.status(440).known, true);
    const everything = JSON.stringify([one, c.gameMetadata.search('a'), c.gameMetadata.status(570)]);
    for (const s of ['secretlogin', 'Persona', '76561198000000001']) assert.ok(!everything.includes(s), s + ' must not appear');
});

test('bad arguments are 400 (not a crash), and a missing metadata source is 503', () => {
    const c = mk();
    for (const bad of ['440', -1, 1.5, null, {}, 2 ** 40]) assert.throws(() => c.gameMetadata.get(bad), (e) => e.status === 400, String(bad));
    assert.throws(() => c.gameMetadata.search(''), (e) => e.status === 400);
    assert.throws(() => c.gameMetadata.search('x'.repeat(65)), (e) => e.status === 400);
    assert.throws(() => c.gameMetadata.search(['a']), (e) => e.status === 400);
    const none = buildCapabilities({ idlers: [], store: { dir: null, listAccounts: () => [], getToken: () => '' }, salt: 'a'.repeat(64) })('m');
    assert.throws(() => none.gameMetadata.get(440), (e) => e.status === 503);
});

test('the result size is bounded by the search limit', () => {
    const lib = Array.from({ length: 300 }, (_, i) => ({ appid: i + 1, name: 'Game ' + i }));
    const c = mk(lib);
    assert.ok(c.gameMetadata.search('Game', 1000).length <= 50);
    assert.ok(c.gameMetadata.search('Game', 5).length === 5);
});
