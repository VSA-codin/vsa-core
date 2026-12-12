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
const { create } = require('../modules/game-storage-manager/server');
const S = require('../modules/game-storage-manager/storage');
const { createFileBroker } = require('../src/file-broker');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-sto-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const T0 = Date.parse('2026-12-05T12:00:00Z'); const DAY = 86400000; const MB = 1048576;
function capOf(broker) { return { roots: async () => broker.roots(), list: async (r, p) => broker.list(r, p), read: async () => { throw new Error('not used'); } }; }
function lib() {
    const dir = fs.mkdtempSync(path.join(tmp, 'lib-'));
    const put = (rel, size, ageDays = 1) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, Buffer.alloc(size, 1)); const t = new Date(T0 - ageDays * DAY); fs.utimesSync(f, t, t); };
    put('GameA/data.pak', 2 * MB, 400); put('GameA/readme.txt', 100, 1); put('GameB/big.bin', 1 * MB, 2); put('GameB/sub/x.dat', 500000, 3); put('loose.txt', 10); put('GameA/vsa-keys/sessions.key', 64); put('GameA/tokens.json', 30);
    const data = fs.mkdtempSync(path.join(tmp, 'data-')); const clock = { t: T0 };
    const mod = create({ moduleData: data, fileRead: capOf(createFileBroker({ roots: { library: dir }, perMinute: 100000 })), resourceRead: { snapshot: async () => ({ disk: { totalBytes: 100 * MB, freeBytes: 40 * MB } }) }, deps: { now: () => clock.t } });
    return { dir, data, clock, put, mod, post: (r, b) => mod.handle({ method: 'POST', route: r, body: b }), get: (r) => mod.handle({ method: 'GET', route: r }) };
}
const snapshot = (d) => { const o = {}; const w = (x) => { for (const n of fs.readdirSync(x)) { const p = path.join(x, n); const st = fs.lstatSync(p); if (st.isDirectory()) w(p); else o[p] = crypto.createHash('sha1').update(fs.readFileSync(p)).digest('hex') + st.mtimeMs; } }; w(d); return o; };

test('a scan adds up sizes per folder, per type and the largest files, and says how far it got', async () => {
    const w = lib(); const before = snapshot(w.dir);
    const r = await w.post('scan', { root: 'library', path: '' });
    const s = r.summary;
    assert.strictEqual(s.complete, true); assert.strictEqual(s.totalBytes, 2 * MB + 100 + MB + 500000 + 10 + 64 + 30);
    assert.deepStrictEqual(s.children.map((c) => c.name), ['GameA', 'GameB', '(files in the folder itself)']);
    assert.strictEqual(s.children[0].bytes, 2 * MB + 100); assert.strictEqual(s.children[1].bytes, MB + 500000);
    assert.strictEqual(s.largest[0].path, 'GameA/data.pak'); assert.strictEqual(s.extensions[0].ext, 'pak');
    assert.deepStrictEqual(snapshot(w.dir), before, 'a scan changes nothing');
});

test('files that look like keys or tokens are counted but never named, in the result or the report', async () => {
    const w = lib(); const r = await w.post('scan', { root: 'library', path: '' });
    assert.strictEqual(r.summary.hiddenSecrets.files, 2); assert.strictEqual(r.summary.hiddenSecrets.bytes, 94);
    const text = JSON.stringify(r) + (await w.post('report', { key: r.key })).text;
    assert.ok(!/sessions\.key|tokens\.json|vsa-keys/.test(text), 'a secret name leaked');
    assert.ok(S.isSecretName('x/steamLoginSecure.txt') && S.isSecretName('a/b.maFile') && !S.isSecretName('GameA/data.pak'));
});

test('"not modified for a long time" is a proposal: only large old files, with the reason in the note, and there is no way to delete', async () => {
    const w = lib();
    let r = await w.post('scan', { root: 'library', path: '' });
    assert.deepStrictEqual(r.summary.candidates.items, [], 'a 2 MB file is below the default 50 MB'); assert.match(r.summary.candidates.note, /not proof/); assert.match(r.summary.candidates.note, /cannot delete/);
    await w.post('settings', { settings: { staleDays: 30, minCandidateMB: 1 } });
    r = await w.post('scan', { root: 'library', path: '' }); assert.deepStrictEqual(r.summary.candidates.items.map((x) => x.path), ['GameA/data.pak']);
    await assert.rejects(w.post('settings', { settings: { staleDays: 5 } }), /staleDays/); await assert.rejects(w.post('settings', { settings: { minCandidateMB: 0 } }), /minCandidateMB/);
    for (const route of ['delete', 'remove', 'cleanup', 'move']) await assert.rejects(w.post(route, { path: 'GameA' }), /Unknown route/);
});

test('growth is reported between complete scans of the same folder, new and removed folders included', async () => {
    const w = lib(); await w.post('scan', { root: 'library', path: '' }); w.clock.t += DAY;
    w.put('GameB/more.bin', MB); w.put('GameC/n.bin', 1000); fs.rmSync(path.join(w.dir, 'GameA'), { recursive: true });
    const r = await w.post('scan', { root: 'library', path: '' });
    assert.strictEqual(r.growth.comparable, true);
    const byName = Object.fromEntries(r.growth.rows.map((x) => [x.name, x]));
    assert.strictEqual(byName.GameB.delta, MB); assert.strictEqual(byName.GameC.isNew, true); assert.strictEqual(byName.GameA.removed, true);
    assert.strictEqual(r.growth.totalDelta, r.summary.totalBytes - (2 * MB + 100 + MB + 500000 + 10 + 94));
    const h = await w.post('history', {}); assert.strictEqual(h.entries.length, 2);
});

test('a sub-folder scan works; a scan of a folder that was not shared, or a path that leaves it, is refused; no grant means 403', async () => {
    const w = lib();
    const r = await w.post('scan', { root: 'library', path: 'GameB' }); assert.deepStrictEqual(r.summary.children.map((c) => c.name), ['(files in the folder itself)', 'sub']); assert.strictEqual(r.summary.totalBytes, MB + 500000);
    await assert.rejects(w.post('scan', { root: 'elsewhere', path: '' }), /not a folder shared/);
    for (const p of ['../x', '/etc', 'a\\b', 'C:/x']) await assert.rejects(w.post('scan', { root: 'library', path: p }), /inside the shared folder/);
    await assert.rejects(w.post('scan', { root: 'library', path: 'nope' }), (e) => e.status === 502 || /read|found/.test(e.message));
    await assert.rejects(w.post('report', { key: 'library/none' }), /Scan this folder first/);
    const none = create({ moduleData: fs.mkdtempSync(path.join(tmp, 'n-')), fileRead: null, resourceRead: null, deps: { now: () => T0 } });
    await assert.rejects(none.handle({ method: 'POST', route: 'scan', body: { root: 'library' } }), /not granted/);
    assert.deepStrictEqual((await none.handle({ method: 'GET', route: 'state' })).roots, []);
});

test('free space is only the volume of the data folder and says so; a scan cut short is marked and not compared', async () => {
    const w = lib(); const st = await w.get('state'); assert.strictEqual(st.disk.freeBytes, 40 * MB); assert.match(st.disk.volume, /data folder/); assert.ok(st.notes.some((n) => /not known here/.test(n)));
    const sum = S.summarize([{ path: 'a/x', size: 5, mtimeMs: 1 }], { now: T0, complete: false });
    assert.strictEqual(sum.totalIsAtLeast, true);
    assert.strictEqual(S.growth({ complete: true, children: [], totalBytes: 0 }, sum).comparable, false);
    assert.strictEqual(S.growth(null, sum), null);
    const s2 = S.summarize([{ path: 'a', size: null }, { path: 'b', size: 3 }], { now: T0 }); assert.strictEqual(s2.unknownSizes, 1); assert.strictEqual(s2.totalBytes, 3);
});

test('needs only fileRead and resourceRead; no network, no write or delete calls in the code', () => {
    const dir = path.join(__dirname, '..', 'modules', 'game-storage-manager');
    const m = JSON.parse(fs.readFileSync(path.join(dir, 'module.json'), 'utf8')); assert.deepStrictEqual(m.needs, ['fileRead', 'resourceRead']); assert.strictEqual(m.network, undefined);
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
        const src = fs.readFileSync(path.join(dir, f), 'utf8').replace(/\/\/.*$/gm, '');
        assert.ok(!/\b(fetch|https?\.request|net\.connect|child_process|XMLHttpRequest|WebSocket|unlink|rmSync|rmdir|renameSync\([^)]*root)\b/.test(src), f);
    }
});
