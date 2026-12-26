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
const { spawnSync } = require('node:child_process');
const { createStore } = require('../src/store');
const { createStats } = require('../src/stats');
const { createGoals } = require('../src/goals');
const { accountIdFactory } = require('../src/capabilities');
const { createRing } = require('../src/log');
const { createRedactor } = require('../src/redact');
const { validate } = require('../src/config');
const forget = require('../src/forget');
const { maskLogin } = require('../src/privacy');

const ALICE = 'alicelogin01';
const BOB = 'boblogin0002';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-forget-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;

function world({ twin = false } = {}) {
    const dir = path.join(tmp, 'w' + (n++));
    fs.mkdirSync(dir, { recursive: true });
    const store = createStore(dir);
    store.setToken(ALICE, 'TOKEN-ALICE-SECRET');
    store.setToken(BOB, 'TOKEN-BOB-SECRET');
    if (twin) store.setToken('alxxtwin0001', 'TOKEN-TWIN'); // masks to the same text as ALICE (first two and last character)
    store.setState(ALICE, { batchIndex: 1, rotatedAt: 1 });
    store.setState(BOB, { batchIndex: 2, rotatedAt: 2 });
    const stats = createStats({ file: path.join(dir, 'stats.json') });
    const goals = createGoals({ file: path.join(dir, 'goals.json') });
    const aLabel = maskLogin(ALICE);
    const bLabel = twin ? aLabel : maskLogin(BOB);
    stats.record(aLabel, true, 1, 5); stats.record(bLabel, true, 1, 7); stats.save();
    goals.add(aLabel, { 730: 1 }, [730], 1); goals.save();
    const accountIdOf = accountIdFactory(dir, 'a'.repeat(64));
    // module data written the way the bundled modules write it: jsonl lines with the id, json keyed by the id
    const idA = accountIdOf(ALICE, null); const idB = accountIdOf(BOB, null);
    const mdir = path.join(dir, 'modules', 'account-diary'); fs.mkdirSync(mdir, { recursive: true });
    fs.writeFileSync(path.join(mdir, 'events.jsonl'), [{ t: 1, a: idA, k: 's' }, { t: 2, a: idB, k: 's' }, { t: 3, a: idA, k: 'x' }].map((o) => JSON.stringify(o)).join('\n') + '\n');
    fs.writeFileSync(path.join(mdir, 'labels.json'), JSON.stringify({ [idA]: 'Alice', [idB]: 'Bob' }));
    const guard = { [ALICE]: { shared_secret: 'SECRET-GUARD' } }; const pend = {};
    const guardStore = { hasAccountSecrets: (a) => Boolean(guard[a]), readPending: (a) => pend[a] || null, deleteAccountSecrets: (a) => { const had = Boolean(guard[a]); delete guard[a]; return had; }, deletePending: (a) => { const had = Boolean(pend[a]); delete pend[a]; return had; } };
    const config = validate({ accountSettings: { [ALICE]: { rotateHours: 2 } } });
    return { dir, store, stats, goals, accountIdOf, idA, idB, guard, guardStore, config, aLabel };
}

const svcOf = (w, extra = {}) => forget.createForgetService(Object.assign({ store: w.store, dir: w.dir, getConfig: () => w.config, stats: w.stats, goals: w.goals, accountIdOf: w.accountIdOf, guardStore: w.guardStore, avatarsDir: null }, extra));

test('plan: every category is listed, the login never appears, and what cannot be removed is said plainly', () => {
    const w = world();
    const p = svcOf(w).previewOffline(ALICE);
    assert.deepStrictEqual(p.categories.map((c) => c.id), forget.CATEGORY_IDS);
    const present = p.categories.filter((c) => c.present).map((c) => c.id).sort();
    assert.deepStrictEqual(present, ['goals', 'module-data', 'rotation-state', 'settings', 'stats', 'token', 'twofa']);
    assert.ok(p.categories.find((c) => c.id === 'twofa').risk, 'removing the authenticator carries a warning');
    const text = JSON.stringify(p);
    for (const s of [ALICE, 'TOKEN-ALICE-SECRET', 'SECRET-GUARD', w.idA]) assert.ok(!text.includes(s), 'the preview never shows ' + s);
    const ext = p.external.join(' ');
    assert.match(ext, /Backups/); assert.match(ext, /Telegram/); assert.match(ext, /Steam/); assert.match(ext, /SSD/);
    assert.ok(!/all traces|completely erased|securely wiped/i.test(ext), 'no claim of total erasure');
});

test('run: only this account is removed, the other account keeps everything, and no safety copy keeps the old token', () => {
    const w = world();
    const r = svcOf(w).runOffline(ALICE, undefined, { clearSettings: () => { w.cleared = true; } });
    assert.ok(r.done.every((d) => d.ok), JSON.stringify(r.done));
    assert.strictEqual(w.store.getToken(ALICE), null);
    assert.strictEqual(w.store.getToken(BOB), 'TOKEN-BOB-SECRET');
    assert.strictEqual(w.store.hasState(ALICE), false);
    assert.strictEqual(w.store.hasState(BOB), true);
    assert.strictEqual(w.cleared, true);
    assert.strictEqual(w.stats.has(w.aLabel), false);
    assert.strictEqual(w.stats.has(maskLogin(BOB)), true);
    assert.strictEqual(w.goals.has(w.aLabel), false);
    assert.strictEqual(w.guard[ALICE], undefined);
    const events = fs.readFileSync(path.join(w.dir, 'modules', 'account-diary', 'events.jsonl'), 'utf8');
    assert.ok(!events.includes(w.idA) && events.includes(w.idB), 'diary lines of the other account stay');
    const labels = JSON.parse(fs.readFileSync(path.join(w.dir, 'modules', 'account-diary', 'labels.json'), 'utf8'));
    assert.deepStrictEqual(Object.keys(labels), [w.idB]);
    // no copy of the token, in any form, in any file of the data folder
    for (const f of fs.readdirSync(w.dir)) {
        const full = path.join(w.dir, f);
        if (fs.statSync(full).isFile()) assert.ok(!fs.readFileSync(full).includes('TOKEN-ALICE-SECRET'), f);
    }
    assert.ok(!fs.existsSync(path.join(w.dir, 'tokens.json.prev')) && !fs.existsSync(path.join(w.dir, 'state.json.prev')));
    // a second run finds nothing
    assert.deepStrictEqual(svcOf(w).previewOffline(ALICE).categories.filter((c) => c.present).map((c) => c.id), ['settings'], 'only the config entry remains here (the test config is not rewritten)');
});

test('mapping guard: two accounts with the same masked name keep their statistics and goals, and it is said why', () => {
    const w = world({ twin: true });
    const p = svcOf(w).previewOffline(ALICE);
    assert.ok(p.categories.find((c) => c.id === 'stats').blocked);
    assert.ok(p.categories.find((c) => c.id === 'goals').blocked);
    const r = svcOf(w).runOffline(ALICE, ['stats', 'goals', 'token'], {});
    assert.strictEqual(w.stats.has(w.aLabel), true, 'the numbers were not touched');
    assert.strictEqual(w.goals.has(w.aLabel), true);
    assert.strictEqual(w.store.getToken(ALICE), null, 'the unambiguous parts were removed');
    assert.ok(r.done.find((d) => d.id === 'stats').skipped);
});

test('selection: a category that was not chosen is kept; unknown names are ignored', () => {
    const w = world();
    const r = svcOf(w).runOffline(ALICE, ['rotation-state', 'nonsense', '__proto__'], {});
    assert.deepStrictEqual(r.done.map((d) => d.id), ['rotation-state']);
    assert.strictEqual(w.store.getToken(ALICE), 'TOKEN-ALICE-SECRET');
    assert.strictEqual(w.guard[ALICE].shared_secret, 'SECRET-GUARD');
});

test('module data scrub: keys and array items for the id go, everything else (and other ids) stays; unreadable or huge files are skipped', () => {
    const ids = ['aaaaaaaaaaaaaaaa'];
    const c = { n: 0 };
    const out = forget.scrubValue({ aaaaaaaaaaaaaaaa: 1, keep: [{ a: 'aaaaaaaaaaaaaaaa' }, { a: 'bbbbbbbbbbbbbbbb' }, 'aaaaaaaaaaaaaaaa', 'x'], nested: { aaaaaaaaaaaaaaaa: { z: 1 }, ok: true } }, ids, c);
    assert.deepStrictEqual(out, { keep: [{ a: 'bbbbbbbbbbbbbbbb' }, 'x'], nested: { ok: true } });
    assert.strictEqual(c.n, 4);
    const f = path.join(tmp, 'broken.json'); fs.writeFileSync(f, '{nope aaaaaaaaaaaaaaaa');
    assert.deepStrictEqual(forget.scrubFile({ file: f, ids }, true), { n: 0, skipped: 'not readable JSON' });
    assert.strictEqual(fs.readFileSync(f, 'utf8'), '{nope aaaaaaaaaaaaaaaa', 'an unreadable file is never rewritten');
});

test('running program: a stale page cannot hit another account, the token removal stops the account, log lines go, the name is unlearned', () => {
    const w = world();
    const stopped = [];
    const idlers = [
        { account: ALICE, label: maskLogin(ALICE), avatarHash: null, personaName: 'Alice Persona', webSessionInfo: () => ({ steamId: '76561198000000001' }) },
        { account: BOB, label: maskLogin(BOB), avatarHash: null, personaName: null, webSessionInfo: () => ({ steamId: null }) }
    ];
    const ring = createRing(50); ring.push('[INFO] ' + maskLogin(ALICE) + ': logging in'); ring.push('[INFO] ' + maskLogin(BOB) + ': logging in');
    const r4 = { removed: [], hasAccount: (s) => s === '76561198000000001', removeAccount(s) { this.removed.push(s); return true; } };
    const redactor = createRedactor(); redactor.learn(ALICE); redactor.learn('Alice Persona', 'name');
    const svc = svcOf(w, { runtime: { idlers, ring, rep4rep: r4, clearSettings: () => {}, dropIdler: (id) => { stopped.push(id); idlers.splice(id, 1); } }, redactor });
    assert.throws(() => svc.preview(0, maskLogin(BOB)), /No such account/);
    assert.throws(() => svc.run(1, maskLogin(ALICE), []), /No such account/);
    const p = svc.preview(0, maskLogin(ALICE));
    assert.ok(p.categories.find((c) => c.id === 'rep4rep').present && p.categories.find((c) => c.id === 'log').present);
    const out = svc.run(0, maskLogin(ALICE), null);
    assert.strictEqual(out.stopped, true);
    assert.deepStrictEqual(stopped, [0]);
    assert.deepStrictEqual(r4.removed, ['76561198000000001']);
    assert.deepStrictEqual(ring.lines(), ['[INFO] ' + maskLogin(BOB) + ': logging in']);
    assert.strictEqual(redactor.redact('x ' + ALICE + ' Alice Persona'), 'x ' + ALICE + ' Alice Persona', 'no longer hidden once nothing of it remains');
    assert.strictEqual(w.store.getToken(BOB), 'TOKEN-BOB-SECRET');
});

test('2FA store: deleting an account removes its entry and the older copy of the file, and no other account', () => {
    const dirx = fs.mkdtempSync(path.join(tmp, 'g-'));
    const script = `
      const s = require(${JSON.stringify(path.join(__dirname, '..', 'r4r', 'steam-2fa', 'src', 'store'))});
      s.saveAccountSecrets('one', { shared_secret: 'SEC-ONE-xxxxxxxx' });
      s.saveAccountSecrets('two', { shared_secret: 'SEC-TWO-xxxxxxxx' });
      const had = s.deleteAccountSecrets('one');
      console.log(JSON.stringify({ had, list: s.listAccounts(), again: s.deleteAccountSecrets('one') }));`;
    const r = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', env: Object.assign({}, process.env, { R4R_2FA_DIR: dirx }) });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual(JSON.parse(r.stdout.trim().split('\n').pop()), { had: true, list: ['two'], again: false });
    assert.ok(!fs.existsSync(path.join(dirx, 'steam-2fa.json.prev')), 'no older copy that still holds the secret');
});
