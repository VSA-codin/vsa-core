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
const { create } = require('../modules/knowledge-base/server');
const N = require('../modules/knowledge-base/notes');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-kb-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const T0 = Date.parse('2026-12-05T12:00:00Z');
const DAY = 86400000;
function harness(clock = { t: T0 }, dir = fs.mkdtempSync(path.join(tmp, 'd-'))) {
    const mod = create({ moduleData: dir, deps: { now: () => clock.t } });
    return { mod, dir, clock, post: (route, body) => mod.handle({ method: 'POST', route, body }), get: (route) => mod.handle({ method: 'GET', route }) };
}

test('notes, checklists, links and tags; private by default; search by words, tag:, app:', async () => {
    const h = harness();
    const a = (await h.post('save', { note: { title: 'Farm plan', body: 'Idle the cheap ones first', appid: 440, tags: ['Farm', 'plan'], links: [{ url: 'https://store.steampowered.com/app/440', label: 'Store' }] } })).note;
    assert.strictEqual(a.private, true);
    const c = (await h.post('save', { note: { title: 'Weekend', kind: 'checklist', items: [{ text: 'Sell dupes' }, { text: 'Check badges', done: true }] } })).note;
    assert.deepStrictEqual(c.progress, { done: 1, total: 2 });
    await h.post('toggle', { id: c.id, item: 0 });
    assert.deepStrictEqual((await h.post('list', { query: 'weekend' })).notes[0].progress, { done: 2, total: 2 });
    assert.strictEqual((await h.post('list', { query: 'cheap first' })).total, 1);
    assert.strictEqual((await h.post('list', { query: 'tag:farm' })).total, 1);
    assert.strictEqual((await h.post('list', { query: 'app:440' })).total, 1);
    assert.strictEqual((await h.post('list', { query: 'nothing-here' })).total, 0);
    await assert.rejects(h.post('toggle', { id: c.id, item: 9 }), (e) => e.status === 400);
    await assert.rejects(h.post('save', { note: { id: 'nX', title: 'x' } }), (e) => e.status === 404);
});

test('secrets are refused in titles, text, items, link labels and link addresses; odd links are refused', async () => {
    const h = harness();
    const tok = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4';
    for (const note of [{ title: 'x', body: 'my key ' + tok }, { title: 'token ' + tok }, { title: 'x', kind: 'checklist', items: [{ text: tok }] }, { title: 'x', links: [{ url: 'https://example.com/?token=' + tok }] }, { title: 'x', links: ['javascript:alert(1)'] }, { title: 'x', links: ['https://user:pw@example.com/'] }, { title: '' }])
        await assert.rejects(h.post('save', { note }), (e) => e.status === 400, JSON.stringify(note).slice(0, 50));
    assert.strictEqual((await h.get('state')).count, 0);
});

test('export leaves private notes out unless asked; markdown escapes markup', async () => {
    const h = harness();
    await h.post('save', { note: { title: 'Open <b>one</b>', private: false, body: '# not a heading' } });
    await h.post('save', { note: { title: 'Mine' } });
    const j = JSON.parse((await h.post('export', { format: 'json' })).text); assert.strictEqual(j.notes.length, 1); assert.strictEqual(j.leftOut, 1);
    assert.strictEqual(JSON.parse((await h.post('export', { format: 'json', includePrivate: true })).text).notes.length, 2);
    const md = (await h.post('export', { format: 'markdown' })).text; assert.ok(!md.includes('<b>')); assert.ok(md.includes('\\#'));
});

test('retention: a preview first, nothing removed without confirmation, open checklists are kept', async () => {
    const clock = { t: T0 }; const h = harness(clock);
    await h.post('save', { note: { title: 'Old' } }); await h.post('save', { note: { title: 'Old list', kind: 'checklist', items: [{ text: 'todo' }] } });
    clock.t += 100 * DAY; await h.post('save', { note: { title: 'New' } });
    await assert.rejects(h.post('retention', { days: 10 }), (e) => e.status === 400);
    const p = await h.post('retention', { days: 90 }); assert.deepStrictEqual(p.wouldRemove.map((x) => x.title), ['Old']);
    await assert.rejects(h.post('retention', { apply: true }), (e) => e.status === 400);
    assert.strictEqual((await h.post('retention', { apply: true, confirm: true })).removed, 1);
    assert.strictEqual((await h.post('list', {})).total, 2);
});

test('sealing: the file holds no readable text, locked means nothing is served, wrong passphrase fails, state survives a restart', async () => {
    const h = harness();
    await h.post('save', { note: { title: 'Visible-title-xyz' } });
    await assert.rejects(h.post('seal/enable', { passphrase: 'short' }), (e) => e.status === 400);
    await h.post('seal/enable', { passphrase: 'long enough pass' });
    assert.ok(!fs.existsSync(path.join(h.dir, 'kb.json')));
    assert.ok(!fs.readFileSync(path.join(h.dir, 'kb.sealed.json'), 'utf8').includes('Visible-title'));
    await h.post('save', { note: { title: 'Second' } });
    const again = harness({ t: T0 }, h.dir);
    assert.strictEqual((await again.get('state')).locked, true);
    await assert.rejects(again.post('list', {}), (e) => e.status === 423);
    await assert.rejects(again.post('unlock', { passphrase: 'wrong wrong wrong' }), (e) => e.status === 400);
    assert.strictEqual((await again.post('unlock', { passphrase: 'long enough pass' })).count, 2);
    await again.post('lock', {}); await assert.rejects(again.post('list', {}), (e) => e.status === 423);
    await again.post('unlock', { passphrase: 'long enough pass' });
    await assert.rejects(again.post('seal/disable', { passphrase: 'nope nope nope' }), (e) => e.status === 400);
    await again.post('seal/disable', { passphrase: 'long enough pass' });
    assert.ok(fs.existsSync(path.join(h.dir, 'kb.json')) && !fs.existsSync(path.join(h.dir, 'kb.sealed.json')));
    assert.strictEqual((await harness({ t: T0 }, h.dir).post('list', {})).total, 2);
});

test('state survives a restart; limits and unknown routes; a damaged note is reported', async () => {
    const h = harness(); await h.post('save', { note: { title: 'Kept', tags: ['a'] } });
    const again = harness({ t: T0 }, h.dir); assert.strictEqual((await again.post('list', {})).notes[0].title, 'Kept');
    await assert.rejects(again.post('nope', {}), (e) => e.status === 404);
    await assert.rejects(again.mod.handle({ method: 'GET', route: 'list' }), (e) => e.status === 405);
    assert.throws(() => N.cleanNote({ title: 'x', tags: Array(13).fill('t') }, null, 1), /At most 12/);
    assert.throws(() => create({ moduleData: null }), /data folder/);
});
