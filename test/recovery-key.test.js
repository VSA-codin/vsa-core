/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const rec = require('../src/recovery-key');
const { tmpDir } = require('./helpers-modules');

const root = tmpDir('vsa-rec-');
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const keys = () => ({ sessions: crypto.randomBytes(32), guard: crypto.randomBytes(32) });

test('recovery key: 56 characters, a check group, typing variants accepted, typing mistakes refused', () => {
    const k = keys();
    const made = rec.create(k);
    assert.match(made.recoveryKey, /^([A-Z2-7]{4}-){13}[A-Z2-7]{4}$/);
    assert.ok(rec.parseKey(made.recoveryKey));
    assert.ok(rec.parseKey(made.recoveryKey.toLowerCase().replace(/-/g, ' ')), 'case and separators do not matter');
    const flipped = made.recoveryKey.replace(/^./, (c) => (c === 'A' ? 'B' : 'A'));
    assert.strictEqual(rec.parseKey(flipped), null, 'a mistake fails the check group');
    assert.strictEqual(rec.parseKey('too short'), null);
    assert.notStrictEqual(rec.create(k).recoveryKey, made.recoveryKey, 'every file has its own recovery key');
});

test('open: the right key returns both Vault keys; a wrong key, a changed file and a foreign file do not', () => {
    const k = keys();
    const { recoveryKey, file } = rec.create(k, { core: '1.2.3' });
    const opened = rec.open(file, recoveryKey);
    assert.ok(opened.sessions.equals(k.sessions) && opened.guard.equals(k.guard));
    assert.strictEqual(file.core, '1.2.3');
    assert.ok(!JSON.stringify(file).includes(k.sessions.toString('hex')) && !JSON.stringify(file).includes(k.sessions.toString('base64')), 'no key in clear in the file');
    assert.throws(() => rec.open(file, rec.create(keys()).recoveryKey), (e) => e.code === 'EBADKEY');
    assert.throws(() => rec.open(file, 'AAAA-BBBB'), (e) => e.code === 'EBADKEY');
    const bad = JSON.parse(JSON.stringify(file));
    const raw = Buffer.from(bad.keys.guard.data, 'base64'); raw[40] ^= 1; bad.keys.guard.data = raw.toString('base64');
    assert.throws(() => rec.open(bad, recoveryKey), (e) => e.code === 'EBADKEY');
    const moved = JSON.parse(JSON.stringify(file)); moved.keys.guard.kid = '00000000';
    assert.throws(() => rec.open(moved, recoveryKey), (e) => e.code === 'EBADKEY', 'the key id is authenticated');
    assert.throws(() => rec.open({ format: 'x' }, recoveryKey), (e) => e.code === 'EFORMAT');
});

test('restore: writes missing key files (mode 600), never overwrites a different key without force, keeps the old one with force', () => {
    const k = keys();
    const { recoveryKey, file } = rec.create(k);
    const opened = rec.open(file, recoveryKey);
    const dir = path.join(root, 'keys');
    const r1 = rec.restore(opened, { keyDir: dir });
    assert.deepStrictEqual(r1.written.sort(), ['guard', 'sessions']);
    assert.strictEqual(fs.readFileSync(path.join(dir, 'sessions.key'), 'utf8').trim(), k.sessions.toString('hex'));
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(path.join(dir, 'sessions.key')).mode & 0o777, 0o600);
    assert.deepStrictEqual(rec.restore(opened, { keyDir: dir }).same.sort(), ['guard', 'sessions'], 'a second run changes nothing');

    const second = rec.create(keys());
    const otherKeys = rec.open(second.file, second.recoveryKey);
    assert.throws(() => rec.restore(otherKeys, { keyDir: dir }), (e) => e.code === 'EEXISTS');
    assert.strictEqual(fs.readFileSync(path.join(dir, 'sessions.key'), 'utf8').trim(), k.sessions.toString('hex'), 'nothing changed after the refusal');
    const forced = rec.restore(otherKeys, { keyDir: dir, force: true });
    assert.strictEqual(forced.replaced.length, 2);
    assert.ok(forced.replaced.every((f) => fs.existsSync(f)));
    assert.strictEqual(fs.readFileSync(path.join(dir, 'sessions.key'), 'utf8').trim(), otherKeys.sessions.toString('hex'));
});

test('status: none, current, stale after a key was replaced; the note holds no secret', () => {
    const dir = path.join(root, 'data');
    const k = keys();
    const kids = (x) => ({ sessions: crypto.createHash('sha256').update(x.sessions).digest('hex').slice(0, 8), guard: crypto.createHash('sha256').update(x.guard).digest('hex').slice(0, 8) });
    assert.strictEqual(rec.statusOf(rec.readInfo(dir), kids(k)).state, 'none');
    const made = rec.create(k);
    rec.writeInfo(dir, { sessions: made.file.keys.sessions.kid, guard: made.file.keys.guard.kid });
    assert.strictEqual(rec.statusOf(rec.readInfo(dir), kids(k)).state, 'current');
    const rotated = { sessions: crypto.randomBytes(32), guard: k.guard };
    const st = rec.statusOf(rec.readInfo(dir), kids(rotated));
    assert.deepStrictEqual([st.state, st.stale], ['stale', ['sessions']]);
    const text = fs.readFileSync(path.join(dir, rec.INFO_FILE), 'utf8');
    assert.ok(!text.includes(k.sessions.toString('hex')) && !text.includes(made.recoveryKey));
});
