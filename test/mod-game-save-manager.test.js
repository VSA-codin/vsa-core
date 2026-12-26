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
const crypto = require('node:crypto');
const { create } = require('../modules/game-save-manager/server');
const S = require('../modules/game-save-manager/saves');
const { createFileBroker } = require('../src/file-broker');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-sav-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const T0 = Date.parse('2026-12-05T12:00:00Z');

// the capability as the module sees it: the same shape src/capabilities.js gives, over the real File Access Broker
function capOf(broker) {
    return { roots: async () => broker.roots(), list: async (r, p) => broker.list(r, p), read: async (r, p, o, l) => { const x = broker.readRange(r, p, o, l); return { size: x.size, offset: x.offset, length: x.data.length, base64: x.data.toString('base64') }; } };
}
function world() {
    const game = fs.mkdtempSync(path.join(tmp, 'game-')); fs.mkdirSync(path.join(game, 'Saves', 'slot1'), { recursive: true });
    fs.writeFileSync(path.join(game, 'Saves', 'a.sav'), 'AAAA'); fs.writeFileSync(path.join(game, 'Saves', 'slot1', 'b.sav'), Buffer.alloc(300000, 7)); fs.writeFileSync(path.join(game, 'other.txt'), 'x');
    const old = new Date(T0 - 86400000); fs.utimesSync(path.join(game, 'Saves', 'a.sav'), old, old); fs.utimesSync(path.join(game, 'Saves', 'slot1', 'b.sav'), old, old);
    const dir = fs.mkdtempSync(path.join(tmp, 'data-')); const clock = { t: T0 };
    const broker = createFileBroker({ roots: { mygame: game }, perMinute: 100000 });
    const mod = create({ moduleData: dir, fileRead: capOf(broker), deps: { now: () => clock.t } });
    return { game, dir, clock, mod, post: (route, body) => mod.handle({ method: 'POST', route, body }), get: (route) => mod.handle({ method: 'GET', route }) };
}
const dirHash = (d) => { const h = crypto.createHash('sha256'); const walk = (x) => { for (const n of fs.readdirSync(x).sort()) { const p = path.join(x, n); const st = fs.lstatSync(p); if (st.isDirectory()) walk(p); else { h.update(p.slice(d.length) + fs.readFileSync(p).toString('hex') + st.mtimeMs); } } }; walk(d); return h.digest('hex'); };

test('a profile must name a folder that was shared, and a path inside it', async () => {
    const w = world();
    const bad = (o, re) => assert.rejects(w.post('profile', Object.assign({ name: 'G', root: 'mygame', path: 'Saves' }, o)), re);
    await bad({ name: '' }, /needs a name/); await bad({ root: 'nope' }, /not a folder shared/); await bad({ root: 'Bad Name' }, /Choose one of the folders/);
    for (const p of ['../x', '/etc', 'C:/x', 'a\\b', 'a//b', './a', 'a/../b']) await bad({ path: p }, /inside the shared folder/);
    await bad({ system: 'amiga' }, /system must be/); await bad({ appid: 'x' }, /appid/);
    const ok = await w.post('profile', { name: 'G', root: 'mygame', path: 'Saves', appid: 730, system: 'windows' });
    assert.strictEqual(ok.profile.id, 'p1');
    assert.deepStrictEqual((await w.get('state')).roots, ['mygame']);
});

test('preview lists files with sizes and dates and writes nothing; a snapshot copies them, and the game folder stays byte-identical', async () => {
    const w = world(); await w.post('profile', { name: 'G', root: 'mygame', path: 'Saves' });
    const before = dirHash(w.game);
    const pv = await w.post('preview', { id: 'p1' });
    assert.deepStrictEqual(pv.files.map((f) => f.path), ['Saves/a.sav', 'Saves/slot1/b.sav']); assert.strictEqual(pv.totalBytes, 300004); assert.ok(pv.files.every((f) => Number.isFinite(f.mtimeMs)));
    const snap = await w.post('snapshot', { id: 'p1', note: 'first' });
    assert.strictEqual(snap.snapshot.fileCount, 2); assert.strictEqual(snap.snapshot.sealed, false);
    assert.strictEqual(dirHash(w.game), before, 'the game folder is untouched');
    const st = await w.get('state'); assert.strictEqual(st.profiles[0].snapshots.length, 1);
    const v = await w.post('verify', { id: 'p1', snapshot: snap.snapshot.id }); assert.strictEqual(v.ok, true);
    const m = (await w.post('manifest', { id: 'p1', snapshot: snap.snapshot.id })).manifest;
    assert.deepStrictEqual(m.files.map((f) => f.path), ['a.sav', 'slot1/b.sav']); assert.strictEqual(m.files[0].sha256, crypto.createHash('sha256').update('AAAA').digest('hex'));
});

test('a sealed snapshot needs its passphrase, is not readable on disk, and a wrong passphrase or a flipped byte is refused', async () => {
    const w = world(); await w.post('profile', { name: 'G', root: 'mygame', path: 'Saves' });
    await assert.rejects(w.post('snapshot', { id: 'p1', passphrase: 'short' }), /at least 8/);
    const s = (await w.post('snapshot', { id: 'p1', passphrase: 'correct horse' })).snapshot; assert.strictEqual(s.sealed, true);
    const dir = path.join(w.dir, 'snapshots', 'p1', s.id);
    assert.ok(fs.existsSync(path.join(dir, 'data.sealed.json')) && !fs.existsSync(path.join(dir, 'data.bin')));
    { const sealedText = fs.readFileSync(path.join(dir, 'data.sealed.json'), 'utf8'); assert.ok(!sealedText.includes('a.sav') && !sealedText.includes('BwcHBwcHBwcHBwcH'), 'neither a file name nor the repeated bytes of the big save may show (a short base64 run like AAAA can occur in random ciphertext by chance, so it is not used)'); }
    await assert.rejects(w.post('verify', { id: 'p1', snapshot: s.id }), /give the passphrase/);
    await assert.rejects(w.post('verify', { id: 'p1', snapshot: s.id, passphrase: 'wrong passphrase' }), /Wrong passphrase/);
    assert.strictEqual((await w.post('verify', { id: 'p1', snapshot: s.id, passphrase: 'correct horse' })).ok, true);
    const sealedFile = path.join(dir, 'data.sealed.json'); const o = JSON.parse(fs.readFileSync(sealedFile, 'utf8')); const d = Buffer.from(o.data, 'base64'); d[0] ^= 1; o.data = d.toString('base64'); fs.writeFileSync(sealedFile, JSON.stringify(o));
    await assert.rejects(w.post('verify', { id: 'p1', snapshot: s.id, passphrase: 'correct horse' }), /Wrong passphrase or damaged/);
});

test('a changed byte in a plain snapshot is found by the checksums, and the restore is refused', async () => {
    const w = world(); await w.post('profile', { name: 'G', root: 'mygame', path: 'Saves' });
    const s = (await w.post('snapshot', { id: 'p1' })).snapshot;
    const f = path.join(w.dir, 'snapshots', 'p1', s.id, 'data.bin'); const b = fs.readFileSync(f); b[0] ^= 1; fs.writeFileSync(f, b);
    const v = await w.post('verify', { id: 'p1', snapshot: s.id }); assert.strictEqual(v.ok, false); assert.match(v.problems[0], /checksum/);
    await assert.rejects(w.post('restore', { id: 'p1', snapshot: s.id, confirm: true }), /does not match its checksums/);
    await assert.rejects(w.post('plan', { id: 'p1', snapshot: s.id }), /does not match its checksums/);
});

test('the plan marks files that are newer on disk as conflicts; a restore needs confirm and, with conflicts, an acknowledgement; it writes only into the restore folder', async () => {
    const w = world(); await w.post('profile', { name: 'G', root: 'mygame', path: 'Saves' });
    const s = (await w.post('snapshot', { id: 'p1' })).snapshot;
    w.clock.t += 3600000;
    let plan = await w.post('plan', { id: 'p1', snapshot: s.id });
    assert.strictEqual(plan.conflicts, 0); assert.strictEqual(plan.summary.same, 2);
    fs.writeFileSync(path.join(w.game, 'Saves', 'a.sav'), 'BBBB'); fs.writeFileSync(path.join(w.game, 'Saves', 'new.sav'), 'n'); fs.rmSync(path.join(w.game, 'Saves', 'slot1', 'b.sav'));
    const future = new Date(Date.now() + 60000); fs.utimesSync(path.join(w.game, 'Saves', 'a.sav'), future, future);
    plan = await w.post('plan', { id: 'p1', snapshot: s.id });
    assert.deepStrictEqual(plan.rows.map((r) => [r.path, r.state]), [['a.sav', 'newer-on-disk'], ['slot1/b.sav', 'missing-on-disk'], ['new.sav', 'only-on-disk']]);
    assert.strictEqual(plan.conflicts, 1);
    const before = dirHash(w.game);
    await assert.rejects(w.post('restore', { id: 'p1', snapshot: s.id }), /confirm/);
    await assert.rejects(w.post('restore', { id: 'p1', snapshot: s.id, confirm: true }), (e) => e.status === 409 && /newer than this snapshot/.test(e.message));
    const r = await w.post('restore', { id: 'p1', snapshot: s.id, confirm: true, acknowledgeConflicts: true });
    assert.match(r.restoredTo, /^restore\//); assert.strictEqual(r.files, 2);
    assert.strictEqual(dirHash(w.game), before, 'the game folder is not touched by a restore');
    const out = path.join(w.dir, r.restoredTo);
    assert.strictEqual(fs.readFileSync(path.join(out, 'a.sav'), 'utf8'), 'AAAA'); assert.strictEqual(fs.readFileSync(path.join(out, 'slot1', 'b.sav')).length, 300000);
    assert.ok(!fs.existsSync(path.join(out, '..', '..', 'a.sav')));
});

test('versions: the oldest snapshots beyond the limit are pruned, a snapshot can be deleted only with confirm, a profile takes its snapshots with it', async () => {
    const w = world(); await w.post('profile', { name: 'G', root: 'mygame', path: 'Saves/slot1' });
    fs.rmSync(path.join(w.game, 'Saves', 'slot1', 'b.sav')); fs.writeFileSync(path.join(w.game, 'Saves', 'slot1', 'c.sav'), 'c');
    let last; for (let i = 0; i < S.MAX_SNAPSHOTS_PER_PROFILE + 2; i++) { w.clock.t += 1000; last = await w.post('snapshot', { id: 'p1' }); }
    assert.strictEqual(last.pruned.length, 1);
    const list = (await w.get('state')).profiles[0].snapshots; assert.strictEqual(list.length, S.MAX_SNAPSHOTS_PER_PROFILE); assert.ok(list[0].takenAt > list[1].takenAt);
    await assert.rejects(w.post('snapshot/delete', { id: 'p1', snapshot: list[0].id }), /confirm/);
    await w.post('snapshot/delete', { id: 'p1', snapshot: list[0].id, confirm: true });
    await assert.rejects(w.post('snapshot/delete', { id: 'p1', snapshot: list[0].id, confirm: true }), /No such snapshot/);
    await assert.rejects(w.post('snapshot/delete', { id: 'p1', snapshot: '../../x', confirm: true }), /Bad snapshot id/);
    await assert.rejects(w.post('profile/delete', { id: 'p1' }), /confirm/);
    await w.post('profile/delete', { id: 'p1', confirm: true });
    assert.ok(!fs.existsSync(path.join(w.dir, 'snapshots', 'p1')));
});

test('a link inside the folder is not followed, an empty folder cannot be snapshotted, a file that changes while read is an error, no grant means 403', async () => {
    const w = world(); await w.post('profile', { name: 'G', root: 'mygame', path: 'Saves' });
    fs.writeFileSync(path.join(w.dir, 'secret.txt'), 'SECRET'); fs.symlinkSync(path.join(w.dir, 'secret.txt'), path.join(w.game, 'Saves', 'evil.sav'));
    const pv = await w.post('preview', { id: 'p1' }); assert.ok(!pv.files.some((f) => /evil/.test(f.path)));
    const s = (await w.post('snapshot', { id: 'p1' })).snapshot; assert.ok(!fs.readFileSync(path.join(w.dir, 'snapshots', 'p1', s.id, 'data.bin')).includes('SECRET'));
    fs.mkdirSync(path.join(w.game, 'empty')); await w.post('profile', { name: 'E', root: 'mygame', path: 'empty' });
    await assert.rejects(w.post('snapshot', { id: 'p2' }), /no files to keep/);
    const flaky = { roots: async () => ['mygame'], list: async () => [{ name: 'a.sav', type: 'file', size: 4, mtimeMs: 1 }], read: async () => ({ size: 5, offset: 0, length: 4, base64: 'QUFBQQ==' }) };
    const m2 = create({ moduleData: fs.mkdtempSync(path.join(tmp, 'f-')), fileRead: flaky, deps: { now: () => T0 } });
    await m2.handle({ method: 'POST', route: 'profile', body: { name: 'G', root: 'mygame', path: '' } });
    await assert.rejects(m2.handle({ method: 'POST', route: 'snapshot', body: { id: 'p1' } }), /changed while it was being read/);
    const m3 = create({ moduleData: fs.mkdtempSync(path.join(tmp, 'n-')), fileRead: null, deps: { now: () => T0 } });
    assert.deepStrictEqual((await m3.handle({ method: 'GET', route: 'state' })).roots, []);
    await assert.rejects(m3.handle({ method: 'POST', route: 'profile', body: { name: 'G', root: 'mygame', path: '' } }), /not a folder shared/);
});

test('pack and verify limits: too many files, too big, unsafe names, duplicates, wrong order', () => {
    const f = (p, n = 1) => ({ path: p, size: n, mtimeMs: 1, data: Buffer.alloc(n) });
    assert.throws(() => S.pack([]), /no files/);
    assert.throws(() => S.pack(Array.from({ length: S.MAX_FILES + 1 }, (_, i) => f('f' + i))), /More than 2000/);
    assert.throws(() => S.pack([f('a'), f('a')]), /twice/);
    assert.throws(() => S.pack([f('../x')]), /not safe/);
    assert.throws(() => S.pack([f('a', S.MAX_FILE_BYTES + 1)]), /larger than 20 MB/);
    const { manifest, blob } = S.pack([f('a', 3), f('b/c', 2)]);
    assert.strictEqual(S.verify(manifest, blob).ok, true);
    assert.strictEqual(S.verify(manifest, blob.subarray(1)).ok, false);
    assert.strictEqual(S.verify({ files: [{ path: '../x', size: 1, offset: 0, sha256: 'x' }] }, Buffer.alloc(1)).ok, false);
});

test('the module asks for only fileRead, has no network code and no way to write outside its own folder', () => {
    const dir = path.join(__dirname, '..', 'modules', 'game-save-manager');
    const m = JSON.parse(fs.readFileSync(path.join(dir, 'module.json'), 'utf8'));
    assert.deepStrictEqual(m.needs, ['fileRead']); assert.strictEqual(m.network, undefined); assert.deepStrictEqual(m.sandbox.write, []);
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
        const src = fs.readFileSync(path.join(dir, f), 'utf8').replace(/\/\/.*$/gm, '');
        assert.ok(!/\b(fetch|https?\.request|net\.connect|child_process|XMLHttpRequest|WebSocket)\b/.test(src), f);
    }
});
