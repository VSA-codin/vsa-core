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
const path = require('node:path');
const vm = require('node:vm');

const file = path.join(__dirname, '..', 'panel-module', 'view.js');
const source = fs.readFileSync(file, 'utf8');

// Texts the VSA Core panel already translates itself, so the module may use them without its own copy.
const PANEL_TEXTS = new Set(['Paused', 'Resume', 'Pause']);
const LANGS = ['pl', 'de', 'ru', 'es', 'fr'];

function loadDefinition() {
    let def = null;
    const sandbox = { window: { vsaCore: { registerModule: (d) => { def = d; } } }, document: {} };
    vm.runInNewContext(source, sandbox, { filename: 'view.js' });
    return def;
}

const placeholders = (s) => (s.match(/\{\w+\}/g) || []).sort().join(',');

test('the R4R page registers itself and has its own translations for every other panel language', () => {
    const def = loadDefinition();
    assert.strictEqual(def.id, 'r4r');
    assert.strictEqual(typeof def.render, 'function');

    const keys = new Set();
    for (const m of source.matchAll(/api\.t\('((?:[^'\\]|\\.)*)'/g)) keys.add(m[1].replace(/\\(['"])/g, '$1'));
    const note = /const NOTE = '((?:[^'\\]|\\.)*)'/.exec(source);
    keys.add(note[1].replace(/\\(['"])/g, '$1'));
    for (const k of PANEL_TEXTS) keys.delete(k);
    assert.ok(keys.size >= 15, 'found ' + keys.size + ' texts');

    for (const lang of LANGS) {
        const table = def.translations[lang];
        assert.ok(table, 'no translations for ' + lang);
        for (const k of keys) {
            assert.ok(typeof table[k] === 'string' && table[k].trim(), lang + ': missing "' + k + '"');
            assert.strictEqual(placeholders(table[k]), placeholders(k), lang + ': placeholders differ for "' + k + '"');
        }
        const unused = Object.keys(table).filter((k) => !keys.has(k));
        assert.deepStrictEqual(unused, [], lang + ' has unused texts');
    }
});

test('the view never builds HTML from text', () => {
    assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/.test(source));
});
