/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
// Spec 12.37 and 12.38: the Steam registry matches the code, parsers survive changed answers, unknown data is never zero.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const reg = require('../src/steam-registry');
const badges = require('../src/badges');
const freegames = require('../src/freegames');
const { CATALOG } = require('../src/network-broker');
const conf = require('../src/data-confidence');

const ROOT = path.join(__dirname, '..');
const FX = path.join(__dirname, 'fixtures', 'steam');
const fx = (n) => fs.readFileSync(path.join(FX, n), 'utf8');
const { integrations, problems } = reg.load(ROOT);
const byId = (id) => integrations.find((e) => e.id === id);
const src = (f) => fs.readFileSync(path.join(ROOT, 'src', f), 'utf8');

test('the registry is complete and well formed', () => { assert.deepStrictEqual(problems, []); assert.ok(integrations.length >= 10); });

test('every Steam-owned host named in the source is in the registry, and every registry host is in the data-flow map', () => {
    const known = new Set(reg.hosts(integrations));
    const found = new Set();
    const walk = (d) => { for (const n of fs.readdirSync(d)) { const p = path.join(d, n); const st = fs.statSync(p); if (st.isDirectory()) { if (n !== 'public') walk(p); } else if (n.endsWith('.js')) for (const m of fs.readFileSync(p, 'utf8').matchAll(/https?:\/\/([a-z0-9.-]+\.(?:steampowered\.com|steamcommunity\.com|steamstatic\.com))/gi)) found.add(m[1].toLowerCase()); } };
    walk(path.join(ROOT, 'src'));
    for (const h of found) assert.ok(known.has(h), 'host in code but not in steam-integrations.json: ' + h);
    const flows = JSON.parse(fs.readFileSync(path.join(ROOT, 'data-flows.json'), 'utf8')).flows;
    const flowHosts = new Set(flows.flatMap((f) => f.hosts || []));
    for (const h of known) assert.ok(flowHosts.has(h), 'registry host missing from data-flows.json: ' + h);
});

test('numbers in the registry equal the numbers in the code', () => {
    const num = (file, name) => Number(new RegExp('const ' + name + ' = ([\\d* ]+);').exec(src(file))[1].split('*').reduce((a, b) => a * Number(b), 1));
    assert.strictEqual(byId('badges-page').timeoutMs, num('badges.js', 'REQUEST_TIMEOUT_MS'));
    assert.match(byId('badges-page').limits, new RegExp('at most ' + badges.MAX_PAGES + ' pages'));
    assert.match(byId('badges-page').limits, new RegExp(num('badges.js', 'PAGE_DELAY_MS') + ' ms between'));
    assert.strictEqual(byId('free-games').timeoutMs, num('freegames.js', 'TIMEOUT_MS'));
    assert.ok(freegames.ENDPOINT.endsWith(byId('free-games').endpoint.split('?')[0]));
    assert.strictEqual(byId('game-artwork').timeoutMs, num('artwork.js', 'TIMEOUT_MS'));
    assert.strictEqual(byId('avatars').timeoutMs, num('avatars.js', 'TIMEOUT_MS'));
    assert.strictEqual(freegames.CHECK_EVERY_MS, 6 * 3600000); assert.match(byId('free-games').frequency, /6 hours/);
});

test('every network broker endpoint is registered with the same host, path and timeout', () => {
    for (const [k, def] of Object.entries(CATALOG)) {
        const e = integrations.find((x) => x.catalog === k);
        assert.ok(e, 'broker endpoint not in the registry: ' + k);
        assert.strictEqual(e.host, def.host); assert.strictEqual(e.endpoint, def.path); assert.strictEqual(e.timeoutMs, def.timeoutMs); assert.strictEqual(e.method, def.method);
    }
});

test('parser versions in the registry equal the parsers', () => {
    assert.strictEqual(byId('badges-page').parserVersion, badges.PARSER_VERSION);
    assert.strictEqual(byId('free-games').parserVersion, freegames.PARSER_VERSION);
});

test('registry does not claim more than the notes in the code support', () => {
    assert.notStrictEqual(byId('free-games').verification, 'verified-live');
    assert.strictEqual(byId('badges-page').verification, 'partly-verified-live');
    for (const e of integrations) assert.notStrictEqual(e.verification, 'verified-live', e.id + ' claims live verification; add evidence before changing this test');
});

// ---------- fixtures ----------
test('badges fixture: both wordings parse; hours with a thousands separator parse', () => {
    const r = badges.parseBadgesPage(fx('badges-ok.html'));
    assert.deepStrictEqual(r.map((g) => [g.appid, g.dropsRemaining, g.dropsKnown, g.hours]), [[1000, 0, true, 12.5], [2000, 3, true, 1204]]);
});
test('badges fixtures: a renamed class, a private page and unknown text never become "0 drops known"', () => {
    assert.deepStrictEqual(badges.parseBadgesPage(fx('badges-renamed-class.html')), []);
    assert.deepStrictEqual(badges.parseBadgesPage(fx('badges-private.html')), []);
    const u = badges.parseBadgesPage(fx('badges-unknown-text.html'));
    assert.strictEqual(u.length, 2); assert.ok(u.every((g) => g.dropsKnown === false));
});
test('badges parser survives bad encoding and junk without throwing', () => {
    const bad = Buffer.concat([Buffer.from('<div class="badge_row"><a href="/gamecards/5"></a> No card drops remaining '), Buffer.from([0xff, 0xfe, 0xc3, 0x28]), Buffer.from('</div>')]).toString('utf8');
    assert.doesNotThrow(() => badges.parseBadgesPage(bad));
    for (const junk of [null, undefined, 5, '', '<<<', '\u0000'.repeat(1000)]) assert.deepStrictEqual(badges.parseBadgesPage(junk), []);
});
test('specials fixtures: ok parses only 100% off; changed or missing structure is ok:false, not an empty list', () => {
    const ok = freegames.parseSpecials(JSON.parse(fx('specials-ok.json')));
    assert.strictEqual(ok.ok, true); assert.deepStrictEqual(ok.games.map((g) => g.appid), [111, 333]); assert.strictEqual(ok.games[1].expiresAt, null);
    assert.strictEqual(freegames.parseSpecials(JSON.parse(fx('specials-changed.json'))).ok, false);
    assert.strictEqual(freegames.parseSpecials(JSON.parse(fx('specials-missing.json'))).ok, false);
    for (const j of [null, 5, 'x', [], {}]) assert.strictEqual(freegames.parseSpecials(j).ok, false);
});

function fakeFetch(pages, log = []) {
    return async (url) => {
        log.push(url);
        const p = Number(/[?&]p=(\d+)/.exec(url)[1]);
        const body = pages[p - 1];
        if (body instanceof Error) throw body;
        if (typeof body === 'number') return { status: body, headers: { get: () => null }, text: async () => '' };
        return { status: 200, headers: { get: () => null }, text: async () => body === undefined ? '<html></html>' : body };
    };
}
const ARGS = { steamId: '76561198000000000', cookies: ['sessionid=x'], delayMs: 0, sleep: async () => {} };

test('pagination: reads pages until an empty one, merges, and stops at maxPages', async () => {
    const p1 = fx('badges-ok.html');
    const p2 = '<div class="badge_row"><a href="/gamecards/3000"></a> 1 card drop remaining </div>';
    const log = [];
    const r = await badges.fetchBadges(Object.assign({ fetchFn: fakeFetch([p1, p2], log) }, ARGS));
    assert.strictEqual(r.badges.length, 3); assert.strictEqual(r.pages, 3); assert.strictEqual(log.length, 3);
    const capped = await badges.fetchBadges(Object.assign({ fetchFn: fakeFetch([p1, p2, p1, p2]), maxPages: 2 }, ARGS));
    assert.strictEqual(capped.pages, 2);
});
test('timeout, HTTP 429, HTTP 500 and a refused session are errors, not empty results', async () => {
    const te = Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    await assert.rejects(badges.fetchBadges(Object.assign({ fetchFn: fakeFetch([te]) }, ARGS)), /timed out/);
    await assert.rejects(badges.fetchBadges(Object.assign({ fetchFn: fakeFetch([429]) }, ARGS)));
    await assert.rejects(badges.fetchBadges(Object.assign({ fetchFn: fakeFetch([500]) }, ARGS)));
    await assert.rejects(badges.fetchBadges(Object.assign({ fetchFn: fakeFetch([403]) }, ARGS)), (e) => e.code === 'SESSION');
});
test('a page change gives a result the confidence layer calls UNKNOWN', async () => {
    const r = await badges.fetchBadges(Object.assign({ fetchFn: fakeFetch([fx('badges-renamed-class.html')]) }, ARGS));
    const c = conf.fromBadges({ result: r, fetchedAt: 0, now: 1000 });
    assert.strictEqual(c.status, 'unknown'); assert.strictEqual(c.validation, 'invalid'); assert.match(c.note, /UNKNOWN, not zero/);
});

// ---------- confidence ----------
test('confidence: valid, partial, unknown, failed and never-read are told apart', () => {
    const now = 10 * 3600 * 1000;
    const ok = conf.fromBadges({ result: { badges: [{ dropsKnown: true }], rows: 1, unrecognized: 0 }, fetchedAt: now - 60000, now });
    assert.deepStrictEqual([ok.status, ok.validation, ok.ageSeconds, ok.stale], ['confirmed', 'valid', 60, false]);
    const part = conf.fromBadges({ result: { badges: [{}, {}], rows: 2, unrecognized: 1 }, fetchedAt: now, now });
    assert.deepStrictEqual([part.status, part.validation], ['confirmed', 'partial']); assert.match(part.note, /UNKNOWN/);
    assert.strictEqual(conf.fromBadges({ result: { badges: [{}], rows: 1, unrecognized: 1 }, fetchedAt: now, now }).status, 'unknown');
    const stale = conf.fromBadges({ result: { badges: [{}], rows: 1, unrecognized: 0 }, fetchedAt: 0, now });
    assert.strictEqual(stale.stale, true);
    const failed = conf.fromBadges({ result: null, error: 'timed out' });
    assert.deepStrictEqual([failed.status, failed.validation, failed.fetchedAt, failed.ageSeconds], ['unknown', 'none', null, null]);
    assert.strictEqual(conf.fromSpecials({ parsed: { ok: false, error: 'unexpected answer' }, fetchedAt: now, now }).status, 'unknown');
    assert.strictEqual(conf.fromSpecials({ parsed: { ok: true, games: [] }, fetchedAt: now, now }).status, 'confirmed');
    assert.throws(() => conf.make({ domain: 'x', source: 'x', parser: 'x', validation: 'valid', status: 'guess' }));
    assert.match(conf.explain(ok), /CONFIRMED \(valid\), 60 s old.*parser badges.parseBadgesPage v1/);
});
test('the program makes no completion-time forecast for farming', () => {
    for (const f of ['idler.js', 'farm.js']) assert.ok(!/\b(eta|forecast|completion time|finish(es)? in)\b/i.test(src(f).replace(/\/\/.*$/gm, '')), f);
});
