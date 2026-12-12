/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadModules } = require('../src/web/modules');

test('the panel never falls back to the masked login for an account name', () => {
    const app = fs.readFileSync(path.join(__dirname, '..', 'src', 'web', 'public', 'app.js'), 'utf8');
    assert.ok(!/\.name \|\| [a-z]+\.account/.test(app), 'use profileName(a), not name || account');
    assert.ok(!/\{account\}/.test(app.replace(/\/\/.*$/gm, '')), 'no text interpolates a login name');
    assert.ok(!app.includes("'shelf'"), 'the overview does not list the games an account plays');
});

test('a module gets the running profile names through create()', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-mod-'));
    fs.writeFileSync(path.join(dir, 'module.json'), JSON.stringify({ id: 'probe', title: 'Probe' }));
    fs.writeFileSync(path.join(dir, 'view.js'), '// view');
    fs.writeFileSync(path.join(dir, 'server.js'), "exports.create = (ctx) => ({ handle: () => ctx.profileNames() });");
    const names = () => new Map([['login', 'Name']]);
    const { modules, problems } = loadModules([{ path: dir }], { verify: false, unsafeInProcessForTests: true, log: null, dataDir: dir, profileNames: names });
    assert.deepStrictEqual(problems, []);
    assert.strictEqual(modules[0].handle().get('login'), 'Name');
    fs.rmSync(dir, { recursive: true, force: true });
});
