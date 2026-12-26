/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const { patchText, isPatched, appsFile, installedIsPatched } = require('../src/steam-user-patch');

test('patchText fixes both places, is repeatable and refuses a file it does not know', () => {
    const original = fs.readFileSync(appsFile(), 'utf8');
    // the installed file may already be fixed (npm install does it): rebuild the original from it
    const unfixed = original.includes("let appInfoVdf = app.buffer.toString('utf8');") ? original
        : original.split("let appInfoVdf = app.buffer ? app.buffer.toString('utf8') : ''; /* vsa-core: app without data */").join("let appInfoVdf = app.buffer.toString('utf8');")
            .split('appinfo: appInfoVdf ? VDF.parse(appInfoVdf).appinfo : undefined').join('appinfo: VDF.parse(appInfoVdf).appinfo');
    assert.strictEqual(isPatched(unfixed), false);
    const first = patchText(unfixed);
    assert.strictEqual(first.changed, true);
    assert.strictEqual(isPatched(first.text), true);
    assert.ok(!first.text.includes("app.buffer.toString('utf8');"));
    const second = patchText(first.text);
    assert.strictEqual(second.changed, false);
    assert.strictEqual(second.text, first.text);
    assert.match(patchText('something else entirely').error, /does not look like steam-user 5\.3\.0/);
});

test('the installed steam-user is fixed (npm install runs the fix) and an app without data no longer blocks the library', async () => {
    assert.strictEqual(installedIsPatched(), true, 'run: npm install  (or: node scripts/patch-steam-user.js)');
    const SteamUser = require('steam-user');
    const client = new SteamUser({ enablePicsCache: true, autoRelogin: false, dataDirectory: null });
    const good = Buffer.from('"appinfo"\n{\n\t"common"\n\t{\n\t\t"type"\t"game"\n\t}\n}\n');
    client._send = (emsg, body, callback) => {
        callback({
            apps: [{ appid: 10, buffer: null, missing_token: true, change_number: 1 }, { appid: 20, buffer: good, change_number: 2 }],
            packages: [], unknown_appids: [], unknown_packageids: [], response_pending: false
        });
    };
    const result = await Promise.race([
        client.getProductInfo([10, 20], [], false),
        new Promise((resolve) => setTimeout(() => resolve('hung'), 3000))
    ]);
    assert.notStrictEqual(result, 'hung', 'the request must finish');
    assert.strictEqual(result.apps[20].appinfo.common.type, 'game');
    assert.strictEqual(result.apps[10].appinfo, undefined);
    assert.strictEqual(client.picsCache.apps[10].appinfo, undefined, 'stored without appinfo');
});
