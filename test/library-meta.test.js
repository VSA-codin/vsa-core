/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const L = require('../src/library-meta');

const games = [{ appid: 10, name: 'Alpha' }, { appid: 20, name: 'Beta' }, { appid: 30, name: '' }, { appid: 40, name: '=HYPERLINK("x")' }];

test('favorites and tags: add, remove, bulk, limits, bad input', () => {
    const m = L.createLibraryMeta();
    assert.strictEqual(m.setFavorite([10, 20], true), 2);
    assert.strictEqual(m.setFavorite([10], false), 1);
    assert.strictEqual(m.addTag([10, 20, 30], 'Co-op'), 3);
    assert.deepStrictEqual(m.tagsOf(20), ['Co-op']);
    assert.strictEqual(m.removeTag([10, 99], 'Co-op'), 1);
    assert.strictEqual(m.removeTag([20, 30], 'Co-op'), 2);
    assert.deepStrictEqual(m.get().tags, {});
    for (const bad of [[], [0], ['1'], [1.5], new Array(1001).fill(1)]) assert.throws(() => m.setFavorite(bad, true), /app ids/);
    for (const t of ['', ' x', 'x'.repeat(25), '<b>', 'a/b']) assert.throws(() => m.addTag([1], t), /tag is/);
    for (let i = 0; i < 32; i++) m.addTag([1], 'tag' + i);
    assert.throws(() => m.addTag([1], 'one-more'), /at most 32/);
});

test('saved filters: valid, tag must exist, bad shapes refused, deleting a tag removes filters using it', () => {
    const m = L.createLibraryMeta();
    m.addTag([10], 'Chill');
    assert.deepStrictEqual(m.saveFilter('Chill favs', { tag: 'Chill', favorite: true, state: 'any' }), { tag: 'Chill', favorite: true });
    assert.throws(() => m.saveFilter('x1', { tag: 'Nope' }), /does not exist/);
    assert.throws(() => m.saveFilter('x2', { state: 'weird' }), /not valid/);
    assert.throws(() => m.saveFilter('x3', { extra: 1 }), /not valid/);
    assert.throws(() => m.saveFilter('x4', { text: 'a'.repeat(65) }), /not valid/);
    m.deleteTag('Chill');
    assert.deepStrictEqual(m.get().filters, {});
});

test('applyFilter: text, favorite, tag, selected, excluded, playing, and honest drop states', () => {
    const ctx = { favorites: new Set([10, 30]), tags: { Chill: [20, 30] }, selected: new Set([10]), excluded: new Set([20]), playing: new Set([30]), drops: new Map([[10, 3], [20, 0]]) };
    const ids = (spec, c = ctx) => L.applyFilter(games, spec, c).map((g) => g.appid);
    assert.deepStrictEqual(ids({ text: 'alp' }), [10]);
    assert.deepStrictEqual(ids({ text: '30' }), [30]);
    assert.deepStrictEqual(ids({ favorite: true }), [10, 30]);
    assert.deepStrictEqual(ids({ tag: 'Chill' }), [20, 30]);
    assert.deepStrictEqual(ids({ tag: 'Chill', favorite: true }), [30]);
    assert.deepStrictEqual(ids({ state: 'selected' }), [10]);
    assert.deepStrictEqual(ids({ state: 'excluded' }), [20]);
    assert.deepStrictEqual(ids({ state: 'playing' }), [30]);
    assert.deepStrictEqual(ids({ state: 'drops' }), [10]);
    assert.deepStrictEqual(ids({ state: 'no-drops' }), [20]);
    assert.deepStrictEqual(ids({ state: 'unknown-drops' }), [30, 40]);
    const noReading = { ...ctx, drops: null };
    assert.deepStrictEqual(ids({ state: 'drops' }, noReading), []);
    assert.deepStrictEqual(ids({ state: 'no-drops' }, noReading), []);
    assert.deepStrictEqual(ids({ state: 'unknown-drops' }, noReading), [10, 20, 30, 40]);
    assert.deepStrictEqual(ids({}), [10, 20, 30, 40]);
});

test('export: json, csv with formula protection and quoting, txt ids only; unknown format refused', () => {
    const j = JSON.parse(L.exportGames(games, 'json').body);
    assert.strictEqual(j.games.length, 4); assert.strictEqual(j.games[2].name, '');
    const csv = L.exportGames([...games, { appid: 50, name: 'Say "hi", ok' }], 'csv').body.split('\n');
    assert.strictEqual(csv[0], 'appid,name'); assert.strictEqual(csv[3], '30,');
    assert.strictEqual(csv[4], "40,'=HYPERLINK(\"\"x\"\")".replace(/^40,'(.*)$/, (m, r) => '40,"\'' + r + '"').replace('""x""', '""x""'));
    assert.strictEqual(csv[5], '50,"Say ""hi"", ok"');
    assert.strictEqual(L.exportGames(games, 'txt').body, '10\n20\n30\n40\n');
    assert.strictEqual(L.exportGames([], 'csv').body, 'appid,name\n');
    assert.throws(() => L.exportGames(games, 'xml'), /format/);
});

test('copySelection keeps only games the target owns and reports the rest', () => {
    assert.deepStrictEqual(L.copySelection([1, 2, 2, 3, 'x', -1], [2, 3, 9]), { apps: [2, 3], copied: 2, skipped: [1] });
    assert.deepStrictEqual(L.copySelection(undefined, undefined), { apps: [], copied: 0, skipped: [] });
});

test('persistence: saved with mode 600, read back, a damaged file gives an empty library meta, bad entries are dropped', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-'));
    const m = L.createLibraryMeta({ dir });
    m.setFavorite([10], true); m.addTag([10], 'A'); m.saveFilter('F', { favorite: true }); m.save();
    const f = path.join(dir, L.FILE);
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(f).mode & 0o777, 0o600);
    assert.deepStrictEqual(L.createLibraryMeta({ dir }).get(), m.get());
    fs.writeFileSync(f, '{ not json'); assert.deepStrictEqual(L.createLibraryMeta({ dir }).get().favorites, []);
    fs.writeFileSync(f, JSON.stringify({ favorites: [1, 'x', -2, 1], tags: { '<bad>': [1], Good: [5, 'y'] }, filters: { F: { state: 'zzz' } } }));
    const g = L.createLibraryMeta({ dir }).get();
    assert.deepStrictEqual([g.favorites, g.tags, g.filters], [[1], { Good: [5] }, {}]);
});

// ---- spec 21.10: collections ----
test('collections: three lists, notes, counts, "with cards" is a view and unknown without a reading', () => {
    const { createLibraryMeta, LIST_NAMES } = require('../src/library-meta');
    const m = createLibraryMeta({});
    assert.deepStrictEqual(LIST_NAMES, ['to-play', 'to-finish', 'to-watch']);
    assert.strictEqual(m.listAdd('to-play', [10, 20, 10]), 2);
    assert.strictEqual(m.listRemove('to-play', [10]), 1);
    assert.throws(() => m.listAdd('constructor', [1]), /one of/);
    assert.throws(() => m.listAdd('to-play', []), /app ids/);
    m.setFavorite([30], true); m.addTag([40], 'co-op');
    assert.strictEqual(m.setNote(10, '  finish   the\nstory  '), true);
    assert.strictEqual(m.get().notes['10'], 'finish the story');
    assert.strictEqual(m.setNote(10, ''), false);
    assert.throws(() => m.setNote(0, 'x'), /app id/);
    const none = m.collections({});
    assert.strictEqual(none.find((c) => c.id === 'with-cards').count, null);
    const cards = m.collections({ drops: new Map([[1, 3], [2, 0], [3, null]]) });
    assert.strictEqual(cards.find((c) => c.id === 'with-cards').count, 1);
    assert.strictEqual(cards.find((c) => c.id === 'to-play').count, 1);
    assert.deepStrictEqual(m.appsOf('tag:co-op'), [40]);
    assert.deepStrictEqual(m.appsOf('favorites'), [30]);
    assert.strictEqual(m.appsOf('__proto__'), null);
    assert.strictEqual(m.collections({ owned: new Set([20]) }).find((c) => c.id === 'to-play').count, 1);
});

test('collections: export has no secrets; import previews first, merges, replaces and refuses bad documents', () => {
    const { createLibraryMeta } = require('../src/library-meta');
    const a = createLibraryMeta({}); a.setFavorite([1], true); a.listAdd('to-watch', [2]); a.addTag([3], 'rpg'); a.setNote(3, 'good');
    const exp = a.exportCollections();
    assert.strictEqual(exp.type, 'application/json');
    assert.ok(!/token|cookie|password|login|steamid/i.test(exp.body));
    const b = createLibraryMeta({}); b.setFavorite([9], true);
    const prev = b.importCollections(exp.body, {});
    assert.strictEqual(prev.applied, false); assert.deepStrictEqual(b.get().favorites, [9]);
    const merged = b.importCollections(exp.body, { apply: true });
    assert.strictEqual(merged.applied, true);
    assert.deepStrictEqual(b.get().favorites.sort(), [1, 9]); assert.deepStrictEqual(b.get().lists['to-watch'], [2]); assert.strictEqual(b.get().notes['3'], 'good');
    b.importCollections(exp.body, { apply: true, mode: 'replace' });
    assert.deepStrictEqual(b.get().favorites, [1]);
    for (const bad of ['', 'not json', '[]', JSON.stringify({ format: 'other', version: 1 }), JSON.stringify({ format: 'vsa-core-collections', version: 2 }), JSON.stringify({ format: 'vsa-core-collections', version: 1, accounts: ['x'] }), 'x'.repeat(600 * 1024)]) assert.throws(() => b.importCollections(bad, {}), RangeError);
    assert.throws(() => b.importCollections(exp.body, { mode: 'rm' }), /mode/);
    // junk inside a valid envelope is dropped, not trusted
    const junk = JSON.stringify({ format: 'vsa-core-collections', version: 1, favorites: [0, -1, 'a', 5], lists: { 'to-play': [7, 'x'], bogus: [1], __proto__: [2] }, tags: { 'bad tag!!!': [1], ok: [8] }, notes: { '8': 'n', 'x': 'no', '0': 'no' } });
    const c = createLibraryMeta({}); c.importCollections(junk, { apply: true });
    assert.deepStrictEqual(c.get().favorites, [5]); assert.deepStrictEqual(Object.keys(c.get().lists), ['to-play']); assert.deepStrictEqual(Object.keys(c.get().tags), ['ok']); assert.deepStrictEqual(Object.keys(c.get().notes), ['8']);
});

test('collections: saved to the file and read back; forgetApps clears lists and notes', () => {
    const fs2 = require('node:fs'); const os2 = require('node:os'); const path2 = require('node:path');
    const { createLibraryMeta } = require('../src/library-meta');
    const dir = fs2.mkdtempSync(path2.join(os2.tmpdir(), 'vsa-col-'));
    try {
        const m = createLibraryMeta({ dir }); m.listAdd('to-finish', [5, 6]); m.setNote(5, 'n'); m.save();
        const again = createLibraryMeta({ dir });
        assert.deepStrictEqual(again.get().lists['to-finish'], [5, 6]); assert.strictEqual(again.get().notes['5'], 'n');
        again.forgetApps([5]); assert.deepStrictEqual(again.get().lists['to-finish'], [6]); assert.strictEqual(again.get().notes['5'], undefined);
    } finally { fs2.rmSync(dir, { recursive: true, force: true }); }
});
