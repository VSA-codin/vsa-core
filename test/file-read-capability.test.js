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
const { createFileBroker } = require('../src/file-broker');
const roots = require('../src/file-roots');
const { buildCapabilities, COMMUNITY_CAPABILITIES } = require('../src/capabilities');
const { CAPABILITY_METHODS } = require('../src/module-host');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-fr-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const mk = (n) => { const d = path.join(tmp, n); fs.mkdirSync(d, { recursive: true }); return d; };

test('readRange returns a piece, refuses links, bad ranges, folders and leaving the root', () => {
    const base = mk('saves'); fs.writeFileSync(path.join(base, 'a.sav'), Buffer.from('0123456789'));
    fs.mkdirSync(path.join(base, 'sub')); fs.writeFileSync(path.join(tmp, 'secret.txt'), 'x');
    fs.symlinkSync(path.join(tmp, 'secret.txt'), path.join(base, 'link.txt'));
    const log = []; const b = createFileBroker({ roots: { saves: base }, audit: (e) => log.push(e) });
    const r = b.readRange('saves', 'a.sav', 2, 4);
    assert.strictEqual(r.data.toString(), '2345'); assert.strictEqual(r.size, 10);
    assert.strictEqual(b.readRange('saves', 'a.sav', 8, 100).data.toString(), '89');
    assert.strictEqual(b.readRange('saves', 'a.sav', 50, 10).data.length, 0);
    for (const [rel, off, len, code] of [['link.txt', 0, 5, 'SYMLINK'], ['sub', 0, 5, 'NOT_FILE'], ['../secret.txt', 0, 5, 'BAD_PATH'], ['a.sav', -1, 5, 'BAD_RANGE'], ['a.sav', 0, 300000, 'BAD_RANGE'], ['nope', 0, 5, 'NOT_FOUND']]) {
        assert.throws(() => b.readRange('saves', rel, off, len), (e) => e.code === code, rel);
    }
    assert.ok(log.some((e) => /refused/.test(e)));
});

test('the rate limit can be raised for a snapshot, and stays low by default', () => {
    const base = mk('rate'); fs.writeFileSync(path.join(base, 'f'), 'x');
    const low = createFileBroker({ roots: { rr: base } });
    for (let i = 0; i < 30; i++) low.readRange('rr', 'f', 0, 1);
    assert.throws(() => low.readRange('rr', 'f', 0, 1), (e) => e.code === 'RATE');
    const high = createFileBroker({ roots: { rr: base }, perMinute: 1200 });
    for (let i = 0; i < 100; i++) high.readRange('rr', 'f', 0, 1);
});

test('file-roots: only existing folders, never the data or key folder or one that holds them, never a whole drive', () => {
    const data = mk('data'); const keys = mk('keys'); const game = mk('game'); const parent = mk('parent'); const inner = path.join(parent, 'data2'); fs.mkdirSync(inner);
    assert.throws(() => roots.add(data, 'saves', path.join(tmp, 'nope'), [keys]), /does not exist/);
    assert.throws(() => roots.add(data, 'Bad Name', game, [keys]), /name must be/);
    assert.throws(() => roots.add(data, 'rel', 'relative/dir', [keys]), /absolute/);
    assert.throws(() => roots.add(data, 'kk', keys, [keys]), /own data or keys/);
    assert.throws(() => roots.add(data, 'pp', parent, [inner]), /own data or keys/, 'a folder that holds a protected one');
    assert.throws(() => roots.add(data, 'dd', data, [keys]), /own data or keys/);
    assert.throws(() => roots.add(data, 'root', path.parse(game).root, [keys]), /whole drive/);
    roots.add(data, 'game', game, [keys]);
    assert.deepStrictEqual(Object.keys(roots.read(data)), ['game']);
    assert.strictEqual((fs.statSync(path.join(data, 'file-roots.json')).mode & 0o777), 0o600);
    assert.ok(roots.open(data, { protectedDirs: [keys] }));
    fs.rmSync(game, { recursive: true });
    assert.strictEqual(roots.open(data, { protectedDirs: [keys] }), null, 'a missing folder is skipped');
    assert.strictEqual(roots.remove(data, 'game'), true); assert.strictEqual(roots.remove(data, 'game'), false);
});

test('fileRead: base64 pieces, no write method, not for a module from outside, in the host call list', async () => {
    const base = mk('cap'); fs.writeFileSync(path.join(base, 'a.bin'), Buffer.from([1, 2, 3, 4]));
    const factory = buildCapabilities({ idlers: [], store: { dir: mk('capdata') }, fileBroker: () => createFileBroker({ roots: { saves: base } }) });
    const own = factory({ id: 'fr-a' });
    assert.deepStrictEqual(Object.keys(own.fileRead).sort(), ['list', 'read', 'roots']);
    assert.deepStrictEqual(CAPABILITY_METHODS.fileRead.slice().sort(), ['list', 'read', 'roots']);
    assert.deepStrictEqual(own.fileRead.roots(), ['saves']);
    const r = own.fileRead.read('saves', 'a.bin', 1, 2);
    assert.deepStrictEqual([r.size, r.offset, r.length, r.base64], [4, 1, 2, Buffer.from([2, 3]).toString('base64')]);
    assert.deepStrictEqual(own.fileRead.list('saves').map((e) => e.name), ['a.bin']);
    assert.throws(() => own.fileRead.read('saves', '../x', 0, 1), /path/);
    assert.strictEqual(factory({ id: 'fr-b', community: true }).fileRead, undefined);
    assert.ok(!COMMUNITY_CAPABILITIES.includes('fileRead'));
    const none = buildCapabilities({ idlers: [], store: { dir: mk('capdata2') } })({ id: 'fr-c' });
    assert.deepStrictEqual(none.fileRead.roots(), []);
    assert.throws(() => none.fileRead.list('saves'), /No folder was chosen/);
});
