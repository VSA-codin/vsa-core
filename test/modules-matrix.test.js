/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const gen = require('../scripts/make-modules-matrix');
const bundled = require('../src/bundled-modules');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const SKIP = new Set(['twofa']);

test('docs/NEW-MODULES-MATRIX.md equals the generator output (capabilities and hosts come from the manifests)', () => {
    assert.strictEqual(fs.readFileSync(gen.OUT, 'utf8'), gen.render());
});

test('every bundled module is in the matrix and every matrix row is a bundled module with a manifest, a test file and a status', () => {
    const ids = Object.keys(bundled.BUNDLED).filter((k) => !SKIP.has(k)).sort();
    assert.deepStrictEqual(Object.keys(gen.META).sort(), ids);
    for (const [id, m] of Object.entries(gen.META)) {
        assert.ok(fs.existsSync(path.join(ROOT, 'test', m.test + '.test.js')), id + ' test ' + m.test);
        assert.ok(['PARTIAL', 'DONE', 'MISSING'].includes(m.status), id);
        assert.ok(['standalone', 'integrated', 'suite', 'core service'].includes(m.type), id);
        for (const k of ['name', 'src', 'scope', 'ret', 'spec']) assert.ok(m[k] && m[k].length > 3, id + ' ' + k);
        assert.strictEqual(JSON.parse(read('modules/' + id + '/module.json')).id, id);
    }
    for (const id of Object.keys(gen.SPECIAL)) assert.ok(gen.META[id], 'special requirement for an unknown module ' + id);
});

test('no bundled module asks for a secret or the config, and every network module declares hosts, endpoints and a reason', () => {
    for (const id of Object.keys(gen.META)) {
        const m = JSON.parse(read('modules/' + id + '/module.json'));
        for (const n of m.needs || []) assert.ok(!['tokens', 'guard', 'sessions', 'twofa', 'profileNames'].includes(n), id + ' asks for ' + n);
        if ((m.needs || []).includes('network')) { assert.ok(m.network.hosts.length && m.network.endpoints.length && m.network.reason, id); }
        else assert.ok(!m.network, id + ' declares a network without asking for it');
    }
});

test('the spec 26 special requirements that a manifest can prove hold', () => {
    const needs = (id) => JSON.parse(read('modules/' + id + '/module.json')).needs || [];
    for (const id of ['inventory-manager', 'achievement-tracker', 'badge-planner', 'workflow-studio', 'fleet-manager', 'workshop-watch', 'dlc-tracker', 'reports-studio', 'knowledge-base', 'community-game-db']) assert.deepStrictEqual(needs(id), [], id + ' has no permission');
    assert.deepStrictEqual(needs('game-storage-manager').sort(), ['fileRead', 'resourceRead']);
    assert.deepStrictEqual(needs('game-save-manager'), ['fileRead']);
    assert.deepStrictEqual(needs('integration-bridge'), ['deliver'], 'the bridge may only deliver through the destination broker');
    const storage = read('modules/game-storage-manager/storage.js') + read('modules/game-storage-manager/server.js');
    assert.ok(!/\bunlink(Sync)?\s*\(|\brmSync\s*\(|\brename(Sync)?\s*\(|writeFile/.test(storage.replace(/\/\/.*$/gm, '')), 'the storage manager has no function that deletes, moves or writes a file');
});

test('docs of this version: every file path they name exists, every relative link works, every vsa-idle command they show exists', () => {
    const files = ['docs/MODULE-ECOSYSTEM.md', 'docs/MODULE-DEPENDENCIES.md', 'docs/NEW-MODULES-MATRIX.md'].concat(fs.readdirSync(path.join(ROOT, 'docs', 'MODULE-DEVELOPMENT')).map((f) => 'docs/MODULE-DEVELOPMENT/' + f));
    const bin = read('bin/vsa-idle.js');
    const verbs = ['create', 'pack', 'verify-pack', 'add', 'approve', 'revoke', 'remove', 'list', 'receipts', 'enable', 'disable', 'scan'];
    for (const f of files) {
        const text = read(f);
        for (const m of text.matchAll(/`((?:test|src|docs|modules|extras|scripts)\/[A-Za-z0-9_./-]+\.(?:js|md|json))`/g)) assert.ok(['test/module.test.js', 'test/example.test.js'].includes(m[1]) || fs.existsSync(path.join(ROOT, m[1])), f + ' names a missing file ' + m[1]);
        for (const m of text.matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)) { if (/^[a-z]+:/.test(m[1])) continue; assert.ok(fs.existsSync(path.join(ROOT, path.dirname(f), m[1])), f + ' links to a missing file ' + m[1]); }
        for (const m of text.matchAll(/vsa-idle module (\w[\w-]*)/g)) assert.ok(verbs.includes(m[1]), f + ' shows an unknown command: module ' + m[1]);
        for (const m of text.matchAll(/vsa-idle (module-kit|sandbox|file-root|policy|doctor)\b/g)) assert.ok(bin.includes("case '" + m[1] + "'"), f + ' shows an unknown command ' + m[1]);
    }
});

test('docs of this version do not promise what the code does not do', () => {
    const all = ['docs/MODULE-DEVELOPMENT/README.md', 'docs/MODULE-DEVELOPMENT/SECURITY.md', 'docs/MODULE-DEVELOPMENT/PUBLISHING.md', 'docs/MODULE-ECOSYSTEM.md'].map(read).join('\n');
    const claim = /\b(is|are) (completely |totally )?(safe|secure)\b|ban[- ]proof|undetectable/i;
    for (const sentence of all.split(/(?<=[.!?\n])\s+/)) if (claim.test(sentence)) assert.ok(/\b(not|never|no|cannot|n't)\b/i.test(sentence), 'a claim of safety: ' + sentence.slice(0, 100));
    assert.match(read('docs/MODULE-DEVELOPMENT/SECURITY.md'), /not a proof/i);
});
