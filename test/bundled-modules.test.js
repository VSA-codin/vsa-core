/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const bundled = require('../src/bundled-modules');
const { loadModules } = require('../src/web/modules');

function tmpConfig(content) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-bm-'));
    const file = path.join(dir, 'config.json');
    if (content !== undefined) fs.writeFileSync(file, content);
    return file;
}

test('the bundled r4r folder exists and loads as a panel module', () => {
    const folder = bundled.folderOf('r4r');
    assert.ok(path.isAbsolute(folder));
    const quiet = { info() {}, warn() {} };
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-bm-data-'));
    const { modules, problems } = loadModules([{ path: folder, options: {} }], { log: quiet, dataDir });
    assert.deepEqual(problems, []);
    assert.equal(modules[0].id, 'r4r');
});

test('enable adds the folder once, disable removes it, other keys stay', () => {
    const file = tmpConfig(JSON.stringify({ persona: 'invisible', modules: [] }));
    assert.equal(bundled.setBundled(file, 'r4r', true).changed, true);
    assert.equal(bundled.setBundled(file, 'r4r', true).changed, false);
    assert.equal(bundled.isEnabled(file, 'r4r'), true);
    let raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(raw.persona, 'invisible');
    assert.equal(raw.modules.length, 1);
    assert.equal(bundled.setBundled(file, 'r4r', false).changed, true);
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(raw.modules, []);
});

test('works when config.json does not exist yet, and keeps other modules', () => {
    const file = tmpConfig();
    bundled.setBundled(file, 'r4r', true);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).modules.length, 1);

    const other = tmpConfig(JSON.stringify({ modules: [{ path: '/opt/other', options: { a: 1 } }] }));
    bundled.setBundled(other, 'r4r', true);
    bundled.setBundled(other, 'r4r', false);
    assert.deepEqual(JSON.parse(fs.readFileSync(other, 'utf8')).modules, [{ path: '/opt/other', options: { a: 1 } }]);
});

test('unknown names and a broken config.json are refused without writing', () => {
    const file = tmpConfig('{ not json');
    assert.throws(() => bundled.setBundled(file, 'r4r', true), /not valid JSON/);
    assert.equal(fs.readFileSync(file, 'utf8'), '{ not json');
    assert.throws(() => bundled.folderOf('../etc'), /Unknown bundled module/);
    assert.throws(() => bundled.folderOf('constructor'), /Unknown bundled module/);
});
