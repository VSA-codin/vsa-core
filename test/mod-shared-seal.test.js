/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const S = require('../modules/_shared/seal');

test('seal and open round-trip; the passphrase is not in the result; two seals of the same text differ', () => {
    const a = S.seal('private note ąę', 'correct horse'); const b = S.seal('private note ąę', 'correct horse');
    assert.notStrictEqual(a, b);
    assert.ok(!a.includes('correct horse') && !a.includes('private'));
    assert.strictEqual(S.open(a, 'correct horse').toString('utf8'), 'private note ąę');
    assert.ok(S.isSealed(a)); assert.ok(!S.isSealed('{"x":1}')); assert.ok(!S.isSealed('nope'));
});

test('a wrong passphrase, a changed byte, a changed tag or a different format fail with one message', () => {
    const a = JSON.parse(S.seal('text', 'passphrase1'));
    assert.throws(() => S.open(a, 'passphrase2'), /Wrong passphrase or damaged/);
    const data = Buffer.from(a.data, 'base64'); data[0] ^= 1;
    assert.throws(() => S.open(Object.assign({}, a, { data: data.toString('base64') }), 'passphrase1'), /Wrong passphrase or damaged/);
    const tag = Buffer.from(a.tag, 'base64'); tag[0] ^= 1;
    assert.throws(() => S.open(Object.assign({}, a, { tag: tag.toString('base64') }), 'passphrase1'), /Wrong passphrase or damaged/);
    assert.throws(() => S.open('{"v":2}', 'x'), /not sealed data/);
    assert.throws(() => S.open('garbage', 'x'), /not sealed data/);
    assert.throws(() => S.seal('x', 'short'), /at least 8/);
});

test('secret-like text is recognised and ordinary notes are not', () => {
    for (const s of ['steamLoginSecure=abc', 'password: hunter22', 'eyJhbGciOiJIUzI1NiIsInR5.eyJzdWIiOiIxMjM0NTY3ODkw.sig', 'A'.repeat(45), '-----BEGIN PRIVATE KEY-----', 'refresh_token=x']) assert.ok(S.looksSecret(s), s);
    for (const s of ['Finish the second chapter before the sale', 'drop rate looks lower than last week', 'https://store.steampowered.com/app/730']) assert.ok(!S.looksSecret(s), s);
});
