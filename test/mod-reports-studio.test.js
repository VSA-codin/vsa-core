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
const { create } = require('../modules/reports-studio/server');
const R = require('../modules/reports-studio/report');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-rep-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
function harness(dir = fs.mkdtempSync(path.join(tmp, 'd-'))) {
    const mod = create({ moduleData: dir, deps: { now: () => Date.parse('2026-12-05T12:00:00Z') } });
    return { mod, dir, post: (route, body) => mod.handle({ method: 'POST', route, body }), get: (route) => mod.handle({ method: 'GET', route }) };
}
const DATA = JSON.stringify([
    { game: 'Alpha', hours: 12, login: 'denis123', note: 'see C:\\Users\\Denis\\Games\\a.log', owner: '76561198012345678' },
    { game: 'Beta <b>', hours: 3, login: 'denis123', note: 'mail me at me@example.com from 10.0.0.5', owner: 'x' }]);
const base = { data: DATA, kind: 'json', format: 'csv', title: 'My games' };

test('columns with private names are dropped, private-looking values are replaced, and the preview says what was done', async () => {
    const h = harness();
    const c = await h.post('columns', { data: DATA, kind: 'json' }); assert.deepStrictEqual(c.columns.filter((x) => x.removed).map((x) => x.name), ['login']);
    const p = await h.post('preview', base);
    assert.deepStrictEqual(p.removedColumns, ['login']);
    assert.ok(!/denis123|C:\\Users|me@example|10\.0\.0\.5|76561198012345678/.test(p.text), p.text);
    assert.deepStrictEqual(p.redactions, { path: 1, steamid: 1, email: 1, ip: 1 });
    assert.ok(p.text.startsWith('game,hours,note,owner\n'));
});

test('a secret-looking value or title is removed or refused; field choice is honoured and must exist', async () => {
    const h = harness(); const tok = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4';
    const p = await h.post('preview', { data: JSON.stringify([{ a: 'x ' + tok, b: 'ok' }]), kind: 'json', format: 'json' });
    assert.ok(!p.text.includes(tok)); assert.strictEqual(p.redactions.secret, 1);
    await assert.rejects(h.post('preview', Object.assign({}, base, { title: 'key ' + tok })), (e) => e.status === 400);
    assert.deepStrictEqual(JSON.parse((await h.post('preview', Object.assign({}, base, { format: 'json', fields: ['game'] }))).text).columns, ['game']);
    await assert.rejects(h.post('preview', Object.assign({}, base, { fields: ['nope'] })), /no column/);
    await assert.rejects(h.post('preview', Object.assign({}, base, { fields: ['login'] })), /No column is left/);
});

test('HTML output escapes everything, has no script or link, and a policy forbidding all but inline style; CSV defuses formulas', async () => {
    const h = harness();
    const html = (await h.post('preview', Object.assign({}, base, { format: 'html' }))).text;
    assert.ok(!html.includes('<b>')); const amp = (await h.post('preview', { data: 'n\nA & B "q"\n', kind: 'csv', format: 'html' })).text; assert.ok(amp.includes('A &amp; B &quot;q&quot;')); assert.ok(!/<script|<a |href=|<img|src=/i.test(html)); assert.ok(html.includes("default-src 'none'"));
    const csv = (await h.post('preview', { data: 'name,v\n=cmd(),1\n', kind: 'csv', format: 'csv' })).text; assert.ok(csv.includes("'=cmd()"));
});

test('make needs confirm and the hash of what was previewed; changed data is refused; reports are kept, re-readable, deletable and capped', async () => {
    const h = harness();
    const p = await h.post('preview', base);
    await assert.rejects(h.post('make', Object.assign({}, base, { hash: p.hash })), (e) => e.status === 400);
    await assert.rejects(h.post('make', Object.assign({}, base, { hash: 'f'.repeat(64), confirm: true })), (e) => e.status === 409);
    await assert.rejects(h.post('make', Object.assign({}, base, { title: 'Other', hash: p.hash, confirm: true })), (e) => e.status === 409 || e.status === 400);
    const m = await h.post('make', Object.assign({}, base, { hash: p.hash, confirm: true })); assert.strictEqual(m.text, p.text);
    assert.strictEqual((await h.post('get', { id: m.report.id })).text, p.text);
    assert.strictEqual((await harness(h.dir).get('state')).reports.length, 1);
    for (let i = 0; i < 22; i++) { const t = Object.assign({}, base, { title: 'R' + i }); const q = await h.post('preview', t); await h.post('make', Object.assign(t, { hash: q.hash, confirm: true })); }
    assert.strictEqual((await h.get('state')).reports.length, 20);
    await h.post('delete', { id: (await h.get('state')).reports[0].id }); assert.strictEqual((await h.get('state')).reports.length, 19);
    await assert.rejects(h.post('get', { id: 'nope' }), (e) => e.status === 404);
});

test('bad data is refused: not a list, bad JSON, duplicate or empty columns, too many columns/rows, unknown kind or format', async () => {
    const h = harness();
    for (const b of [{ data: '{"a":1}', kind: 'json' }, { data: '[1,2]', kind: 'json' }, { data: 'nope', kind: 'json' }, { data: 'a,a\n1,2\n', kind: 'csv' }, { data: 'a,\n1,2\n', kind: 'csv' }, { data: 'a\n', kind: 'csv' }, { data: '', kind: 'csv' }, { data: 'a\n1\n', kind: 'xml' },
        { data: JSON.stringify([Object.fromEntries(Array.from({ length: 31 }, (_, i) => ['c' + i, i]))]), kind: 'json' }, { data: JSON.stringify(Array.from({ length: 2001 }, (_, i) => ({ a: i }))), kind: 'json' }])
        await assert.rejects(h.post('preview', Object.assign({ format: 'csv' }, b)), (e) => e.status === 400 || e.status === 413, JSON.stringify(b).slice(0, 40));
    await assert.rejects(h.post('preview', Object.assign({}, base, { format: 'pdf' })), /format must be/);
    assert.ok(R.redactValue('plain').hits.length === 0);
    await assert.rejects(h.post('nope', {}), (e) => e.status === 404);
});
