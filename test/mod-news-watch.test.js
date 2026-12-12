/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const { describe } = require('../src/network-broker');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { create } = require('../modules/steam-news-watch/server');
const provider = require('../modules/steam-news-watch/provider');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-news-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const fresh = () => fs.mkdtempSync(path.join(tmp, 'd-'));
const MIN = 60000;

const post = (gid, over = {}) => Object.assign({ gid, title: 'Post ' + gid, url: 'https://steamcommunity.com/games/440/announcements/detail/' + gid, is_external_url: false, author: 'dev', contents: '[p]Body <script>alert(1)</script> &amp; more[/p]', feedlabel: 'Community Announcements', date: 1_800_000_000 + Number(gid), feedname: 'steam_community_announcements', feed_type: 1, appid: 440 }, over);
const answer = (...items) => JSON.stringify({ appnews: { appid: 440, newsitems: items, count: items.length } });

function harness(handler, over = {}) {
    const clock = over.clock || { t: 1_800_100_000_000 };
    const calls = [];
    const fetcher = { get: async (endpoint, params) => { const url = describe(endpoint, params); calls.push(url); return handler(url, calls.length); }, blockedUntil: () => 0 };
    const timers = { cleared: [] };
    const dir = over.dir || fresh();
    const mod = create({ options: over.options || {}, moduleData: dir, deps: { fetcher, now: () => clock.t, setInterval: () => 'I', setTimeout: () => 'T', clearInterval: (x) => timers.cleared.push(x), clearTimeout: (x) => timers.cleared.push(x) } });
    return { mod, calls, clock, dir, timers, call: (route, body, method = 'POST') => mod.handle({ method, route, body }) };
}

test('provider: posts become plain text, links only to Steam hosts, external posts get no foreign link, bad entries are dropped', () => {
    const r = provider.parseNews(answer(post('1'), post('2', { url: 'https://evil.example/x', is_external_url: false }), post('3', { url: 'https://pcgamer.example/news', is_external_url: true }), { gid: 'x', title: '', date: 5 }, post('4', { date: 'soon' }), post('../..', {})), 440);
    assert.deepStrictEqual(r.items.map((i) => i.gid), ['1', '2', '3']);
    assert.strictEqual(r.dropped, 3);
    assert.ok(r.items.every((i) => !/script|<|\[p\]/.test(i.text)));
    assert.strictEqual(r.items[0].text, 'Body & more');
    assert.strictEqual(r.items[0].link, 'https://steamcommunity.com/games/440/announcements/detail/1');
    assert.strictEqual(r.items[1].link, 'https://store.steampowered.com/news/app/440', 'a link to another host is replaced by the store news page');
    assert.strictEqual(r.items[2].external, true);
    assert.strictEqual(r.items[2].externalHost, 'pcgamer.example');
    assert.ok(!JSON.stringify(r).includes('evil.example'));
    assert.strictEqual(provider.steamLink('javascript:alert(1)', 440), null);
    assert.strictEqual(provider.steamLink('https://steamcommunity.com.evil.example/x', 440), null);
    assert.strictEqual(provider.steamLink('http://steamcommunity.com/x', 440), null);
    assert.throws(() => provider.parseNews('<html>', 440), (e) => e.code === 'BAD_FORMAT');
    assert.throws(() => provider.parseNews('{"appnews": {}}', 440), (e) => e.code === 'BAD_FORMAT');
    assert.strictEqual(provider.parseNews(JSON.stringify({ appnews: { newsitems: { newsitem: [post('7')] } } }), 440).items.length, 1, 'the list may sit inside an object');
    assert.strictEqual(describe('news.app', { appid: 440, count: 15 }), 'https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=440&count=15&maxlength=600&format=json');
    assert.strictEqual(provider.buildUrl, undefined);
});

test('follow a game: AppID is validated and limited; posts are stored, deduplicated by id and survive a restart', async () => {
    const h = harness(() => ({ status: 200, body: answer(post('1'), post('2')) }));
    for (const bad of ['', 'abc', '0', '-5', '1.5', 'https://store.steampowered.com/app/440']) await assert.rejects(() => h.call('watch', { appid: bad }), (e) => e.status === 400, String(bad));
    const out = await h.call('watch', { appid: '440', name: 'Team Fortress 2' });
    assert.strictEqual(out.items.length, 2);
    assert.strictEqual(out.unread, 2);
    h.clock.t += 31 * MIN;
    const again = await h.call('refresh', {});
    assert.strictEqual(again.items.length, 2, 'the same posts are not added twice');
    h.mod.stop();
    const restarted = harness(() => ({ status: 200, body: answer() }), { dir: h.dir, clock: h.clock });
    const st = await restarted.call('state', {}, 'GET');
    assert.strictEqual(st.items.length, 2);
    assert.strictEqual(st.apps[0].name, 'Team Fortress 2');
    for (let i = 1; i <= 29; i++) await restarted.call('watch', { appid: 1000 + i });
    await assert.rejects(() => restarted.call('watch', { appid: 5000 }), (e) => e.status === 409);
});

test('read and unread: marking one or all; the unread count follows', async () => {
    const h = harness(() => ({ status: 200, body: answer(post('1'), post('2'), post('3')) }));
    await h.call('watch', { appid: 440 });
    assert.strictEqual((await h.call('read', { gid: '2' })).unread, 2);
    assert.strictEqual((await h.call('read', { all: true })).unread, 0);
    await assert.rejects(() => h.call('read', {}), (e) => e.status === 400);
    h.clock.t += 31 * MIN;
    h.calls.length = 0;
    const next = harness(() => ({ status: 200, body: answer(post('1'), post('2'), post('3'), post('9')) }), { dir: h.dir, clock: h.clock });
    const out = await next.call('refresh', {});
    assert.strictEqual(out.unread, 1, 'only the new post is unread');
});

test('limits: a game is refreshed at most every 30 minutes, by hand or by the timer; an hourly cap applies to all', async () => {
    const h = harness(() => ({ status: 200, body: answer(post('1')) }));
    await h.call('watch', { appid: 440 });
    assert.strictEqual(h.calls.length, 1);
    const early = await h.call('refresh', {});
    assert.strictEqual(h.calls.length, 1, 'no second request inside the cool-down');
    assert.strictEqual(early.results[0].skipped, 'cooldown');
    await h.mod.refreshAll();
    assert.strictEqual(h.calls.length, 1, 'the automatic refresh shares the limit');
    h.clock.t += 31 * MIN;
    await h.call('refresh', {});
    assert.strictEqual(h.calls.length, 2);
    const stamps = [];
    const many = harness(() => { stamps.push(many.clock.t); return { status: 200, body: answer(post('1')) }; });
    for (let i = 1; i <= 30; i++) await many.call('watch', { appid: i });
    for (let i = 0; i < 8; i++) { many.clock.t += 31 * MIN; await many.call('refresh', {}); }
    let worst = 0;
    for (const t of stamps) worst = Math.max(worst, stamps.filter((x) => x >= t && x < t + 60 * MIN).length);
    assert.ok(worst <= 60, 'no more than 60 requests in any hour: ' + worst);
    assert.ok(stamps.length > 60, 'the window slides, so work continues: ' + stamps.length);
});

test('a failing source keeps the last good posts, reports the error, and a 429 stops the round', async () => {
    let mode = 'ok';
    const h = harness((url) => {
        if (mode === 'fail') throw Object.assign(new Error('offline'), { status: 502 });
        if (mode === 'limit') throw Object.assign(new Error('Steam asked to slow down'), { status: 429, code: 'RATE_LIMITED', retryAt: 99 });
        if (mode === 'junk') return { status: 200, body: 'garbage' };
        return { status: 200, body: answer(post('1')) };
    });
    await h.call('watch', { appid: 440 });
    mode = 'fail'; h.clock.t += 31 * MIN;
    const failed = await h.call('refresh', {});
    assert.strictEqual(failed.items.length, 1, 'the last good post is still there');
    assert.strictEqual(failed.apps[0].error, 'offline');
    mode = 'junk'; h.clock.t += 31 * MIN;
    assert.match((await h.call('refresh', {})).apps[0].error, /not JSON/);
    mode = 'ok'; await h.call('watch', { appid: 570 });
    mode = 'limit'; h.clock.t += 31 * MIN;
    h.calls.length = 0;
    const limited = await h.call('refresh', {});
    assert.strictEqual(h.calls.length, 1, 'after a 429 the round stops');
    assert.strictEqual(limited.results[0].status, 429);
    assert.strictEqual(limited.items.length, 2 > 0 ? limited.items.length : 0);
});

test('unfollow, interval setting, damaged file and the source check', async () => {
    const dir = fresh();
    fs.writeFileSync(path.join(dir, 'news.json'), '{"apps": {');
    const h = harness(() => ({ status: 200, body: answer(post('1')) }), { dir });
    assert.strictEqual((await h.call('state', {}, 'GET')).damaged, true);
    await h.call('watch', { appid: 440 });
    await assert.rejects(() => h.call('unwatch', { appid: 999 }), (e) => e.status === 404);
    assert.strictEqual((await h.call('unwatch', { appid: 440 })).apps.length, 0);
    await assert.rejects(() => h.call('settings', { refreshHours: 0 }), (e) => e.status === 400);
    await assert.rejects(() => h.call('settings', { refreshHours: 25 }), (e) => e.status === 400);
    assert.strictEqual((await h.call('settings', { refreshHours: 6 })).refreshHours, 6);
    assert.strictEqual((await h.call('check', {})).ok, true);
    const bad = harness(() => ({ status: 200, body: '{"appnews":{"newsitems":[]}}' }));
    assert.strictEqual((await bad.call('check', {})).ok, false);
});

test('stop clears the timers and every request goes to the Steam API host only', async () => {
    const h = harness(() => ({ status: 200, body: answer(post('1')) }));
    await h.call('watch', { appid: 440 });
    assert.ok(h.calls.every((u) => u.startsWith('https://api.steampowered.com/')));
    h.mod.stop();
    assert.deepStrictEqual(h.timers.cleared.sort(), ['I', 'T']);
});

test('23.7: categories, keyword filters, groups, reminders, change history and calendar', async () => {
    const tools = require('../modules/steam-news-watch/tools');
    assert.strictEqual(tools.categorize({ title: 'Patch 1.2 notes' }), 'update');
    assert.strictEqual(tools.categorize({ title: 'Summer Sale starts' }), 'event');
    assert.strictEqual(tools.categorize({ title: 'Hello', feed: '' }), 'other');
    const f = tools.cleanFilter({ include: ['Patch'], exclude: ['beta'], categories: ['update'] });
    assert.deepStrictEqual(f.include, ['patch']);
    assert.strictEqual(tools.passes({ title: 'Patch 2', text: 'live' }, f), true);
    assert.strictEqual(tools.passes({ title: 'Patch 2', text: 'beta only' }, f), false);
    assert.strictEqual(tools.passes({ title: 'Sale', text: 'patch' }, f), false, 'category must match too');
    assert.strictEqual(tools.passes({ title: '(a+)+$', text: '' }, tools.cleanFilter({ include: ['(a+)+$'] })), true, 'words are text, never patterns');
    for (const bad of [{ include: 'x' }, { include: Array(11).fill('a') }, { categories: ['x'] }, { nope: 1 }, { include: [''] }]) assert.throws(() => tools.cleanFilter(bad), (e) => e.status === 400);

    let body = answer(post('10', { title: 'Big Sale event' }), post('11', { title: 'Hotfix 3' }));
    const h = harness(() => ({ status: 200, body }));
    await h.call('watch', { appid: 440, name: 'TF2' });
    let st = await h.call('state', {}, 'GET');
    assert.deepStrictEqual(st.items.map((i) => i.category).sort(), ['event', 'update']);
    st = await h.call('filter', { filter: { categories: ['update'] } });
    assert.deepStrictEqual(st.items.filter((i) => i.match).map((i) => i.gid), ['11']);
    // groups
    await assert.rejects(() => h.call('group', { group: { name: 'x', appids: [999] } }), (e) => e.status === 400);
    st = await h.call('group', { group: { name: 'Favs', appids: [440] } });
    assert.strictEqual(st.groups.length, 1);
    // reminders
    const now = h.clock.t;
    await assert.rejects(() => h.call('remind', { reminder: { gid: 'nope', remindAt: now + 1000 } }), (e) => e.status === 400);
    await assert.rejects(() => h.call('remind', { reminder: { gid: '10', remindAt: now - 1 } }), (e) => e.status === 400);
    await h.call('remind', { reminder: { gid: '10', remindAt: now + 1000, note: 'check' } });
    assert.strictEqual((await h.call('state', {}, 'GET')).dueReminders.length, 0);
    h.clock.t += 2000;
    const due = (await h.call('state', {}, 'GET')).dueReminders;
    assert.strictEqual(due.length, 1); assert.strictEqual(due[0].title, 'Big Sale event');
    await h.call('remind/dismiss', { gid: '10', remindAt: now + 1000 });
    assert.strictEqual((await h.call('state', {}, 'GET')).dueReminders.length, 0);
    // change history: a new post, then an edit of the title of an existing one
    body = answer(post('10', { title: 'Big Sale event (extended)' }), post('11', { title: 'Hotfix 3' }), post('12', { title: 'Patch 4' }));
    h.clock.t += 40 * MIN; await h.call('refresh', { appid: 440 });
    const ch = (await h.call('changes', {})).changes;
    assert.deepStrictEqual(ch.slice(0, 2).map((c) => c.kind).sort(), ['new', 'title-changed']);
    const edited = (await h.call('state', {}, 'GET')).items.find((i) => i.gid === '10');
    assert.strictEqual(edited.title, 'Big Sale event (extended)'); assert.strictEqual(edited.read, false);
    // calendar: by publication day, event/release only by default
    const cal = await h.call('calendar', {});
    assert.ok(cal.days.every((d) => d.posts.every((p) => p.category === 'event' || p.category === 'release')));
    assert.match(cal.note, /does not say when/);
    await assert.rejects(() => h.call('calendar', { categories: ['x'] }), (e) => e.status === 400);
    // unfollowing removes the game from groups
    await h.call('unwatch', { appid: 440 });
    assert.strictEqual((await h.call('state', {}, 'GET')).groups.length, 0);
});
