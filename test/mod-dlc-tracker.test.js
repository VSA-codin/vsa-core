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
const { create } = require('../modules/dlc-tracker/server');
const T = require('../modules/dlc-tracker/tracker');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-dlc-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const T0 = Date.parse('2026-12-05T12:00:00Z');
function harness(clock = { t: T0 }, dir = fs.mkdtempSync(path.join(tmp, 'd-'))) {
    const mod = create({ moduleData: dir, deps: { now: () => clock.t } });
    return { mod, dir, clock, post: (route, body) => mod.handle({ method: 'POST', route, body }), get: (route) => mod.handle({ method: 'GET', route }) };
}

test('unknown is not "not owned": an add-on without an answer is listed as not known, never as missing', async () => {
    const h = harness();
    await h.post('entry', { appid: 100, type: 'game', name: 'Game', owned: 'yes' });
    await h.post('entry', { appid: 101, type: 'dlc', parent: 100, name: 'A', owned: 'yes' });
    await h.post('entry', { appid: 102, type: 'dlc', parent: 100, name: 'B', owned: 'no' });
    await h.post('entry', { appid: 103, type: 'dlc', parent: 100, name: 'C' });
    const row = (await h.get('state')).overview.rows[0];
    assert.deepStrictEqual(row.notOwned.map((d) => d.appid), [102]);
    assert.deepStrictEqual(row.unknown.map((d) => d.appid), [103]);
    assert.deepStrictEqual(row.ownedList.map((d) => d.appid), [101]);
    assert.strictEqual(row.dlcKnown, 3);
    assert.ok((await h.get('state')).notes.some((n) => /not the full list/.test(n)));
});

test('a DLC needs a game, a game has no parent, and an entry is not its own parent', async () => {
    const h = harness();
    await assert.rejects(h.post('entry', { appid: 5, type: 'dlc' }), /AppID of its game/);
    await assert.rejects(h.post('entry', { appid: 5, type: 'dlc', parent: 5 }), /own parent/);
    await assert.rejects(h.post('entry', { appid: 5, type: 'dlc', parent: 'x' }), /parent must be/);
    await assert.rejects(h.post('entry', { appid: 0, type: 'game' }), /appid/);
    await assert.rejects(h.post('entry', { appid: 5, type: 'thing' }), /type must be/);
    await assert.rejects(h.post('entry', { appid: 5, type: 'game', owned: 'maybe' }), /owned must be/);
    const g = await h.post('entry', { appid: 6, type: 'game', parent: 99 });
    assert.strictEqual(g.entry.parent, null);
});

test('add-ons whose game is not in the list are shown apart; a game with add-ons cannot be deleted first', async () => {
    const h = harness();
    await h.post('entry', { appid: 101, type: 'dlc', parent: 100, owned: 'yes' });
    let st = await h.get('state');
    assert.deepStrictEqual(st.overview.orphans.map((o) => o.parent), [100]);
    await h.post('entry', { appid: 100, type: 'game' });
    await assert.rejects(h.post('entry/delete', { appid: 100 }), /add-ons/);
    await h.post('entry/delete', { appid: 101 });
    await h.post('entry/delete', { appid: 100 });
    st = await h.get('state');
    assert.strictEqual(st.overview.totals.games, 0);
    await assert.rejects(h.post('entry/delete', { appid: 100 }), /No such entry/);
});

test('PackageIDs are validated, sorted, de-duplicated and listed per package', async () => {
    const h = harness();
    await h.post('entry', { appid: 1, type: 'game', packages: '30; 20 20' });
    await h.post('entry', { appid: 2, type: 'dlc', parent: 1, packages: [20] });
    await assert.rejects(h.post('entry', { appid: 3, type: 'game', packages: 'abc' }), /PackageID/);
    await assert.rejects(h.post('entry', { appid: 3, type: 'game', packages: Array.from({ length: 21 }, (_, i) => i + 1) }), /At most 20/);
    const st = await h.get('state');
    assert.deepStrictEqual(st.overview.rows[0].packages, [20, 30]);
    assert.deepStrictEqual(st.packages[20].map((x) => x.appid).sort(), [1, 2]);
});

test('names and notes are plain text; markup is removed', async () => {
    const h = harness();
    const r = await h.post('entry', { appid: 1, type: 'game', name: '<b>Game</b><script>x()</script>', note: '<img src=x onerror=1>hello' });
    assert.strictEqual(r.entry.name, 'Game');
    assert.strictEqual(r.entry.note, 'hello');
});

test('history logs a change of "owned" only, with the source and the time', async () => {
    const clock = { t: T0 }; const h = harness(clock);
    await h.post('entry', { appid: 1, type: 'game', owned: 'no' });
    clock.t += 1000;
    await h.post('entry', { appid: 1, note: 'only a note' });
    clock.t += 1000;
    await h.post('entry', { appid: 1, owned: 'yes' });
    const hist = await h.post('history', { appid: 1 });
    assert.strictEqual(hist.entries.length, 2);
    assert.deepStrictEqual(hist.entries.map((e) => e.to), [false, true]);
    assert.strictEqual(hist.entries[1].from, false);
    assert.strictEqual(hist.entries[1].source, 'manual');
    const e = (await h.get('state')).overview.rows[0];
    assert.strictEqual(e.owned, true);
});

test('CSV import: columns in any order, "owned" empty stays not known, source is recorded', async () => {
    const h = harness();
    const csv = 'name,appid,owned,type,parent,packages\nGame,10,yes,game,,100;200\nAddon One,11,,dlc,10,\nAddon Two,12,no,dlc,10,\n';
    const r = await h.post('import', { format: 'csv', text: csv });
    assert.strictEqual(r.added, 3);
    const row = (await h.get('state')).overview.rows[0];
    assert.deepStrictEqual(row.packages, [100, 200]);
    assert.deepStrictEqual(row.unknown.map((d) => d.appid), [11]);
    assert.deepStrictEqual(row.notOwned.map((d) => d.appid), [12]);
    const json = JSON.parse((await h.post('export', { format: 'json' })).text);
    assert.strictEqual(json.entries.find((e) => e.appid === 10).ownedSource, 'csv');
    assert.strictEqual(json.entries.find((e) => e.appid === 11).ownedSource, null);
});

test('a bad file changes nothing: bad row, unknown column, missing header, too large, wrong format', async () => {
    const h = harness();
    await h.post('entry', { appid: 1, type: 'game', owned: 'yes' });
    const before = JSON.stringify((await h.get('state')).overview);
    await assert.rejects(h.post('import', { format: 'csv', text: 'appid,type,owned\n5,game,yes\n6,game,maybe\n' }), /row 3.*nothing was changed/);
    await assert.rejects(h.post('import', { format: 'csv', text: 'appid,price\n5,1\n' }), /unknown column/);
    await assert.rejects(h.post('import', { format: 'csv', text: 'name\nx\n' }), /"appid" column/);
    await assert.rejects(h.post('import', { format: 'csv', text: 'appid\n' }), /header row and at least one/);
    await assert.rejects(h.post('import', { format: 'csv', text: 'appid\n' + '1'.repeat(450000) }), /at most/);
    await assert.rejects(h.post('import', { format: 'json', text: '{"format":"other","entries":[]}' }), /not a "vsa-core-dlc-tracker" file/);
    await assert.rejects(h.post('import', { format: 'json', text: 'not json' }), /not valid JSON/);
    await assert.rejects(h.post('import', { format: 'xml', text: '' }), /csv" or "json/);
    assert.strictEqual(JSON.stringify((await h.get('state')).overview), before);
});

test('export then import gives the same list (JSON and CSV); CSV export defuses formulas', async () => {
    const h = harness();
    await h.post('entry', { appid: 10, type: 'game', name: '=HYPERLINK("x")', owned: 'yes', packages: '5', note: 'a, "b"' });
    await h.post('entry', { appid: 11, type: 'dlc', parent: 10, owned: 'no' });
    const csv = (await h.post('export', { format: 'csv' })).text;
    assert.ok(csv.includes("'=HYPERLINK"), 'a leading = is defused');
    const json = (await h.post('export', { format: 'json' })).text;
    const h2 = harness(); await h2.post('import', { format: 'json', text: json });
    const a = (await h.get('state')).overview; const b = (await h2.get('state')).overview;
    assert.deepStrictEqual(b.rows.map((r) => [r.appid, r.owned, r.packages, r.dlcKnown]), a.rows.map((r) => [r.appid, r.owned, r.packages, r.dlcKnown]));
    const h3 = harness(); await h3.post('import', { format: 'csv', text: csv });
    assert.strictEqual((await h3.get('state')).overview.totals.dlc, 1);
});

test('a damaged data file is moved aside and the module starts empty; the next write does not use it', async () => {
    const dir = fs.mkdtempSync(path.join(tmp, 'bad-'));
    fs.writeFileSync(path.join(dir, 'dlc-tracker.json'), '{not json');
    const h = harness({ t: T0 }, dir);
    const st = await h.get('state');
    assert.strictEqual(st.damaged, true);
    assert.strictEqual(st.overview.totals.games, 0);
    assert.ok(fs.existsSync(path.join(dir, 'dlc-tracker.json.damaged')));
});

test('the data survives a restart, including when and how "owned" was set', async () => {
    const clock = { t: T0 }; const dir = fs.mkdtempSync(path.join(tmp, 'r-'));
    const a = harness(clock, dir);
    await a.post('entry', { appid: 1, type: 'game', owned: 'yes', name: 'G' });
    clock.t += 5000;
    const b = harness(clock, dir);
    const j = JSON.parse((await b.post('export', { format: 'json' })).text);
    assert.strictEqual(j.entries[0].ownedAt, T0);
    assert.strictEqual(j.entries[0].ownedSource, 'manual');
});

test('methods and routes: GET only for state, unknown routes refused, huge bodies refused', async () => {
    const h = harness();
    await assert.rejects(h.mod.handle({ method: 'GET', route: 'entry' }), /Use POST/);
    await assert.rejects(h.post('nope', {}), /Unknown route/);
    await assert.rejects(h.post('entry', { appid: 1, note: 'x'.repeat(700000) }), /Too much data/);
});

test('the module has no capability, no network code and no way to reach another module', () => {
    const dir = path.join(__dirname, '..', 'modules', 'dlc-tracker');
    const m = JSON.parse(fs.readFileSync(path.join(dir, 'module.json'), 'utf8'));
    assert.deepStrictEqual(m.needs, []);
    assert.strictEqual(m.network, undefined);
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
        const src = fs.readFileSync(path.join(dir, f), 'utf8');
        assert.ok(!/\b(fetch|https?\.request|net\.connect|child_process|XMLHttpRequest|WebSocket)\b/.test(src.replace(/\/\/.*$/gm, '')), f);
    }
    assert.ok(T.FORMAT);
});
