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
const { generateCode, secondsLeft, readSharedSecret, permissionWarning } = require('../src/guard');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-idle-guard-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

// Made-up secret (20 bytes, base64). The expected codes were produced by the
// separate "steam-totp" package (2.1.2) with the clock pinned to each time; that
// package is not a dependency of this project.
const SECRET = 'dnNhLWlkbGUgdGVzdCBzZWNyZXQ=';
const VECTORS = [
    [0, '6TKQ8'], [1699999999, '6K7CM'], [1700000000, '6K7CM'], [1700000009, '6K7CM'],
    [1700000010, 'RPBPV'], [1700000029, 'RPBPV'], [1764336000, '5YM73'], [2000000000, 'CRJMF']
];

test('codes match the reference implementation, including both sides of a 30 second boundary', () => {
    for (const [seconds, expected] of VECTORS) assert.strictEqual(generateCode(SECRET, seconds * 1000), expected, 'at ' + seconds);
});

test('a clock offset moves the step; the time left counts down to the next code', () => {
    assert.strictEqual(generateCode(SECRET, 1700000009 * 1000, 1), 'RPBPV');
    assert.strictEqual(generateCode(SECRET, 1700000010 * 1000, -1), '6K7CM');
    assert.strictEqual(secondsLeft(1700000010 * 1000), 30);
    assert.strictEqual(secondsLeft(1700000039 * 1000), 1);
});

test('bad secrets are refused without echoing them', () => {
    for (const bad of ['', 'not base64!!', 'AAAA', null, 12]) {
        assert.throws(() => generateCode(bad), (err) => !String(err.message).includes(String(bad || 'x____')) && /shared secret/.test(err.message));
    }
});

function write(name, content, mode) {
    const file = path.join(tmp, name);
    fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content), { mode });
    return file;
}

test('readSharedSecret finds the account (case-insensitive) and reads only shared_secret', () => {
    const file = write('ok.json', { MyAccount: { shared_secret: SECRET, identity_secret: 'IDENTITY-XYZ', revocation_code: 'R12345' }, other: { shared_secret: 'zzz' } }, 0o600);
    assert.strictEqual(readSharedSecret(file, 'myaccount'), SECRET);
});

test('readSharedSecret reports problems in plain words and never prints secrets', () => {
    const missing = path.join(tmp, 'nope.json');
    assert.throws(() => readSharedSecret(missing, 'a'), /not found/);

    const broken = write('broken.json', '{ "a": { "shared_secret": "' + SECRET, 0o600);
    assert.throws(() => readSharedSecret(broken, 'a'), (e) => /not valid JSON/.test(e.message) && !e.message.includes(SECRET));

    const arr = write('arr.json', [], 0o600);
    assert.throws(() => readSharedSecret(arr, 'a'), /JSON object/);

    const other = write('other.json', { b: { shared_secret: SECRET } }, 0o600);
    assert.throws(() => readSharedSecret(other, 'a'), (e) => /no entry for this account/.test(e.message) && !e.message.includes(SECRET));

    const none = write('none.json', { a: { identity_secret: 'X' } }, 0o600);
    assert.throws(() => readSharedSecret(none, 'a'), /no shared_secret/);

    const dup = write('dup.json', { A: { shared_secret: SECRET }, a: { shared_secret: SECRET } }, 0o600);
    assert.throws(() => readSharedSecret(dup, 'a'), /more than one/);

    assert.throws(() => readSharedSecret(tmp, 'a'), /not a normal small file/);
});

test('a file readable by other users produces a warning (not on Windows)', { skip: process.platform === 'win32' }, () => {
    const open = write('open.json', {}, 0o644);
    fs.chmodSync(open, 0o644);
    assert.match(permissionWarning(open), /chmod 600/);
    const closed = write('closed.json', {}, 0o600);
    assert.strictEqual(permissionWarning(closed), null);
});

test('the guard module touches nothing but the file it is given: no network, no writes, no logging', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'guard.js'), 'utf8');
    const code = src.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    assert.ok(!/require\('(https?|net|child_process|dns)'\)/.test(code));
    assert.ok(!/writeFile|appendFile|console\./.test(code));
});
