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
const http = require('node:http');
const { validate } = require('../src/config');
const { updateUi, updateAccountSettings } = require('../src/settings');
const { effective, changes } = require('../src/account-settings');
const { createStats } = require('../src/stats');
const { createWebServer } = require('../src/web/server');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-idle-uiacct-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('ui defaults: English, and no time zone until the owner chooses one', () => {
    assert.deepStrictEqual(validate({}).ui, { language: 'en', timeZone: null });
    assert.deepStrictEqual(validate({}).accountSettings, {});
});

test('updateUi saves language and time zone, keeps other keys, refuses bad values without writing', () => {
    const file = path.join(tmp, 'ui.json');
    fs.writeFileSync(file, JSON.stringify({ persona: 'away', web: { enabled: true } }));
    assert.deepStrictEqual(updateUi(file, { language: 'pl', timeZone: 'Europe/Warsaw' }), { language: 'pl', timeZone: 'Europe/Warsaw' });
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.strictEqual(raw.persona, 'away');
    assert.strictEqual(raw.web.enabled, true);

    const before = fs.readFileSync(file, 'utf8');
    assert.throws(() => updateUi(file, { language: 'tlh' }), /ui.language/);
    assert.throws(() => updateUi(file, { timeZone: 'Mars/Base' }), /ui.timeZone/);
    assert.throws(() => updateUi(file, { timeZone: 42 }), /ui.timeZone/);
    assert.throws(() => updateUi(file, { persona: 'online' }), /cannot be changed/);
    assert.throws(() => updateUi(file, []), /object/);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), before);
});

test('every language the config accepts can be saved', () => {
    const file = path.join(tmp, 'langs.json');
    for (const language of ['en', 'pl', 'de', 'ru', 'es', 'fr']) assert.strictEqual(updateUi(file, { language, timeZone: 'UTC' }).language, language);
});

test('updateAccountSettings merges per login, null removes a key, an empty override disappears', () => {
    const file = path.join(tmp, 'acct.json');
    fs.writeFileSync(file, JSON.stringify({ idle: { batchSize: 8 } }));
    assert.deepStrictEqual(updateAccountSettings(file, 'one', { persona: 'away', batchSize: 3 }), { persona: 'away', batchSize: 3 });
    assert.deepStrictEqual(updateAccountSettings(file, 'two', { farmEnabled: true }), { farmEnabled: true });
    assert.deepStrictEqual(updateAccountSettings(file, 'one', { persona: null }), { batchSize: 3 });
    assert.deepStrictEqual(updateAccountSettings(file, 'one', { batchSize: null }), {});
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepStrictEqual(raw.accountSettings, { two: { farmEnabled: true } });
    assert.strictEqual(raw.idle.batchSize, 8);

    const before = fs.readFileSync(file, 'utf8');
    assert.throws(() => updateAccountSettings(file, 'one', { batchSize: 99 }), /batchSize/);
    assert.throws(() => updateAccountSettings(file, 'one', { rotateHours: 0.1 }), /rotateHours/);
    assert.throws(() => updateAccountSettings(file, 'one', { persona: 'busy' }), /persona/);
    assert.throws(() => updateAccountSettings(file, 'one', { excludeApps: [1] }), /cannot be changed/);
    assert.throws(() => updateAccountSettings(file, 'one', { mode: 'selected' }), /selectedApps/);
    assert.throws(() => updateAccountSettings(file, 'one', { mode: 'selected', selectedApps: [] }), /selectedApps/);
    assert.throws(() => updateAccountSettings(file, 'one', { selectedApps: [0] }), /selectedApps/);
    assert.throws(() => updateAccountSettings(file, 'one', { mode: 'some' }), /mode/);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), before);
});

test('effective() applies only the overrides that are set', () => {
    const config = validate({ persona: 'invisible', idle: { mode: 'selected', selectedApps: [1, 2], batchSize: 8, rotateHours: 6 }, farm: { enabled: false } });
    assert.deepStrictEqual(effective(config, undefined).idle, config.idle);
    const e = effective(config, { persona: 'away', batchSize: 2, farmEnabled: true });
    assert.strictEqual(e.persona, 'away');
    assert.strictEqual(e.idle.batchSize, 2);
    assert.strictEqual(e.idle.rotateHours, 6);
    assert.deepStrictEqual(e.idle.selectedApps, [1, 2]);
    assert.strictEqual(e.farm.enabled, true);
    assert.strictEqual(config.farm.enabled, false, 'the global config is not modified');
});

test('changes() names only the parts that differ, so only the needed idler call is made', () => {
    const config = validate({});
    const a = effective(config, {});
    assert.deepStrictEqual(changes(a, effective(config, {})), { persona: false, farm: false, idle: false });
    assert.deepStrictEqual(changes(a, effective(config, { persona: 'away' })), { persona: true, farm: false, idle: false });
    assert.deepStrictEqual(changes(a, effective(config, { farmEnabled: true })), { persona: false, farm: true, idle: false });
    assert.deepStrictEqual(changes(a, effective(config, { rotateHours: 2 })), { persona: false, farm: false, idle: true });
});

test('stats: counts per day in the chosen time zone, keeps only counters, survives a restart', () => {
    const file = path.join(tmp, 'stats.json');
    let now = Date.UTC(2026, 10, 28, 22, 30); // 23:30 in Warsaw
    let zone = 'Europe/Warsaw';
    const s = createStats({ file, now: () => now, timeZone: () => zone });
    for (let i = 0; i < 10; i++) s.record('vs***t', true, 3, 1);
    s.record('vs***t', false, 3, 1);       // offline: not counted
    s.record('vs***t', true, 3, 0);        // zero length: not counted
    s.record('vs***t', true, 3, 5000);     // absurd length: not counted
    now = Date.UTC(2026, 10, 28, 23, 30);  // 00:30 next day in Warsaw
    for (let i = 0; i < 5; i++) s.record('vs***t', true, 2, 1);
    s.save();

    const sum = s.summary(3);
    assert.deepStrictEqual(sum.days.map((d) => d.day), ['2026-11-27', '2026-11-28', '2026-11-29']);
    assert.deepStrictEqual(sum.days.map((d) => d.gameMinutes), [0, 30, 10]);
    assert.deepStrictEqual(sum.accounts, [{ account: 'vs***t', onlineMinutes: 15, gameMinutes: 40 }]);

    const again = createStats({ file, now: () => now, timeZone: () => zone });
    assert.deepStrictEqual(again.summary(3), sum);
    const raw = fs.readFileSync(file, 'utf8');
    assert.ok(!/cookie|token|password/i.test(raw));
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);

    zone = null; // before a zone is chosen, days are UTC days
    assert.strictEqual(again.dayKey(Date.UTC(2026, 10, 28, 23, 30), null), '2026-11-28');
});

test('stats: a damaged or hostile file is ignored, old days are dropped', () => {
    const file = path.join(tmp, 'bad-stats.json');
    fs.writeFileSync(file, '{"days":{"2026-11-28":{"x":{"online":"a","games":1}},"nope":{"y":{"online":1,"games":1}},"2026-11-27":{"z":{"online":5,"games":7}}}}');
    const s = createStats({ file, now: () => Date.UTC(2026, 10, 28, 12), timeZone: () => 'UTC' });
    assert.deepStrictEqual(s.summary(2).accounts, [{ account: 'z', onlineMinutes: 5, gameMinutes: 7 }]);
    fs.writeFileSync(file, 'not json');
    assert.doesNotThrow(() => createStats({ file }));
});

async function panel(controller) {
    const p = createWebServer({ controller, token: 'e'.repeat(64), port: 0, log: { warn() {} } });
    const addr = await p.listen();
    const call = (method, route, body, auth = true, type = 'application/json') => new Promise((resolve, reject) => {
        const headers = { Host: '127.0.0.1:' + addr.port, 'Content-Type': type };
        if (auth) headers.Authorization = 'Bearer ' + 'e'.repeat(64);
        const req = http.request({ host: '127.0.0.1', port: addr.port, method, path: route, headers }, (res) => {
            let text = '';
            res.on('data', (d) => { text += d; });
            res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], text, json: () => JSON.parse(text) }));
        });
        req.on('error', reject);
        req.end(body === undefined ? undefined : JSON.stringify(body));
    });
    return { p, call };
}

test('web: /api/ui, /api/account-settings and /api/stats need sign-in, answer readable errors, and /i18n.js is served', async () => {
    const seen = [];
    const { p, call } = await panel({
        snapshot: () => ({}), logs: () => [],
        updateUi: (patch) => { if (patch.language === 'xx') throw new Error('Invalid config: "ui.language" must be one of en.'); seen.push(['ui', patch]); return { language: patch.language, timeZone: patch.timeZone }; },
        accountSettings: () => [{ id: 0, account: 'vs***t', override: {} }],
        updateAccountSettings: (id, patch) => { if (id !== 0) throw new Error('Invalid config: no such account.'); seen.push(['acct', id, patch]); return patch; },
        stats: (days) => { seen.push(['stats', days]); return { days: [], accounts: [] }; }
    });
    try {
        assert.strictEqual((await call('POST', '/api/ui', { language: 'pl' }, false)).status, 401);
        assert.strictEqual((await call('GET', '/api/stats', undefined, false)).status, 401);
        assert.strictEqual((await call('GET', '/api/account-settings', undefined, false)).status, 401);

        const ok = await call('POST', '/api/ui', { language: 'pl', timeZone: 'Europe/Warsaw' });
        assert.strictEqual(ok.status, 200);
        assert.deepStrictEqual(ok.json().ui, { language: 'pl', timeZone: 'Europe/Warsaw' });
        const bad = await call('POST', '/api/ui', { language: 'xx' });
        assert.strictEqual(bad.status, 400);
        assert.match(bad.json().error, /ui.language/);
        assert.ok(!/Invalid config/.test(bad.json().error));
        assert.strictEqual((await call('POST', '/api/ui', { language: 'pl' }, true, 'text/plain')).status, 403);

        assert.strictEqual((await call('GET', '/api/account-settings')).json().accounts[0].account, 'vs***t');
        assert.strictEqual((await call('POST', '/api/account-settings', { id: 0, patch: { persona: 'away' } })).status, 200);
        assert.strictEqual((await call('POST', '/api/account-settings', { id: 7, patch: {} })).status, 400);
        assert.strictEqual((await call('POST', '/api/account-settings', { id: '0', patch: {} })).status, 400);

        await call('GET', '/api/stats?days=7');
        await call('GET', '/api/stats?days=9999');
        await call('GET', '/api/stats');
        assert.deepStrictEqual(seen.filter((s) => s[0] === 'stats').map((s) => s[1]), [7, 14, 14]);

        const script = await call('GET', '/i18n.js', undefined, false);
        assert.strictEqual(script.status, 200);
        assert.match(script.type, /javascript/);
        assert.match(script.text, /VsaI18n/);
    } finally {
        await p.close();
    }
});

test('applyEnv: container overrides for the panel; invalid values are refused; the input is not changed', () => {
    const { applyEnv } = require('../src/config');
    const base = validate({});
    assert.strictEqual(applyEnv(base, {}).web.enabled, false);
    assert.throws(() => applyEnv(base, { VSA_IDLE_WEB: '1', VSA_IDLE_WEB_HOST: '0.0.0.0' }), /plain HTTP/, 'a reachable panel needs TLS or an explicit opt-in');
    const c = applyEnv(base, { VSA_IDLE_WEB: '1', VSA_IDLE_WEB_HOST: ' 0.0.0.0 ', VSA_IDLE_WEB_INSECURE_HTTP: '1' });
    assert.strictEqual(c.web.enabled, true);
    assert.strictEqual(c.web.host, '0.0.0.0');
    assert.strictEqual(base.web.enabled, false);
    assert.strictEqual(base.web.host, '127.0.0.1');
    assert.strictEqual(applyEnv(base, { VSA_IDLE_WEB: '0' }).web.enabled, false);
    assert.throws(() => applyEnv(base, { VSA_IDLE_WEB_HOST: 'a b' }), /VSA_IDLE_WEB_HOST/);
    assert.throws(() => applyEnv(base, { VSA_IDLE_WEB_HOST: 'x/y' }), /VSA_IDLE_WEB_HOST/);
});

test('an account can have its own games: saved per login, other accounts keep the global ones', () => {
    const file = path.join(tmp, 'games.json');
    fs.writeFileSync(file, JSON.stringify({ idle: { mode: 'selected', selectedApps: [1, 2] } }));
    const saved = updateAccountSettings(file, 'one', { mode: 'selected', selectedApps: [7, 7, 9], batchSize: 3 });
    assert.deepStrictEqual(saved, { mode: 'selected', selectedApps: [7, 9], batchSize: 3 });

    const config = validate(JSON.parse(fs.readFileSync(file, 'utf8')));
    const mine = effective(config, config.accountSettings.one);
    assert.strictEqual(mine.idle.mode, 'selected');
    assert.deepStrictEqual(mine.idle.selectedApps, [7, 9]);
    assert.strictEqual(mine.idle.batchSize, 3);
    assert.deepStrictEqual(effective(config, config.accountSettings.two).idle.selectedApps, [1, 2]);
    assert.deepStrictEqual(config.idle.selectedApps, [1, 2], 'the global games are not modified');

    // a change of games alone is an "idle" change, so the rotation restarts for that account only
    assert.deepStrictEqual(changes(effective(config, {}), mine), { persona: false, farm: false, idle: true });

    // switching to "whole library" for this account only
    updateAccountSettings(file, 'one', { mode: 'all', selectedApps: [] });
    const again = validate(JSON.parse(fs.readFileSync(file, 'utf8')));
    assert.strictEqual(effective(again, again.accountSettings.one).idle.mode, 'all');

    // null removes the own games again
    updateAccountSettings(file, 'one', { mode: null, selectedApps: null, batchSize: null });
    assert.deepStrictEqual(validate(JSON.parse(fs.readFileSync(file, 'utf8'))).accountSettings, {});
});
