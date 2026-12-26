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
const I18N = require('../src/web/public/i18n.js');
const { LANGUAGES, validTimeZone } = require('../src/config');

const PUBLIC = path.join(__dirname, '..', 'src', 'web', 'public');
const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(PUBLIC, 'app.js'), 'utf8') + '\n' + fs.readFileSync(path.join(PUBLIC, 'module-kit.js'), 'utf8');

// Every English text the page can show: marked static texts, attribute texts, and t('...') calls in the script.
function usedKeys() {
    const keys = new Set();
    for (const m of html.matchAll(/<(\w+)[^<>]*\bdata-i18n(?!-)[^<>]*>([^<>]+)<\/\1>/g)) keys.add(m[2].trim());
    for (const m of html.matchAll(/<[a-z][^<>]*data-i18n-attrs="([^"]+)"[^<>]*>/g)) {
        for (const attr of m[1].split(',')) {
            const a = new RegExp('\\s' + attr + '="([^"]*)"').exec(m[0]);
            if (a) keys.add(a[1]);
        }
    }
    for (const m of js.matchAll(/\bt\('((?:[^'\\]|\\.)*)'/g)) keys.add(m[1].replace(/\\'/g, "'"));
    for (const m of js.matchAll(/(?:online|away|invisible|offline): '((?:[^'\\]|\\.)*)'/g)) keys.add(m[1]);
    ['Good night', 'Good morning', 'Good afternoon', 'Good evening'].forEach((k) => keys.add(k));
    keys.delete('−'); keys.delete('+'); keys.delete('VSA Core');
    return [...keys];
}

const placeholders = (s) => (s.match(/\{\w+\}/g) || []).sort().join(',');

test('the language list matches the config validation', () => {
    assert.deepStrictEqual(I18N.LANGS.map((l) => l.code), [...LANGUAGES]);
    assert.strictEqual(I18N.LANGS[0].code, 'en', 'English stays the main language');
});

test('every text on the page is translated in every language, with the same {placeholders}', () => {
    const keys = usedKeys();
    assert.ok(keys.length > 150, 'found ' + keys.length + ' texts');
    for (const lang of LANGUAGES.filter((l) => l !== 'en')) {
        const table = I18N.DICT[lang];
        const missing = keys.filter((k) => !(k in table));
        assert.deepStrictEqual(missing, [], lang + ' is missing texts');
        for (const k of keys) {
            assert.strictEqual(placeholders(table[k]), placeholders(k), lang + ': placeholders differ for "' + k + '"');
            assert.ok(table[k].trim().length > 0, lang + ': empty translation for "' + k + '"');
        }
        const unused = Object.keys(table).filter((k) => !keys.includes(k));
        assert.deepStrictEqual(unused, [], lang + ' has texts the page never uses');
    }
});

test('t() falls back to English and fills placeholders; nodes are left for the caller', () => {
    assert.strictEqual(I18N.t('en', 'Card drops left: {n}.', { n: 3 }), 'Card drops left: 3.');
    assert.strictEqual(I18N.t('pl', 'Card drops left: {n}.', { n: 3 }), 'Pozostałe dropy kart: 3.');
    assert.strictEqual(I18N.t('de', 'not a known key'), 'not a known key');
    assert.strictEqual(I18N.t('xx', 'Overview'), 'Overview');
    assert.strictEqual(I18N.t('en', 'Batch {batch}', { batch: { nodeType: 1 } }), 'Batch {batch}');
    assert.strictEqual(I18N.t('en', 'constructor'), 'constructor');
});

test('greeting changes with the hour in the chosen time zone', () => {
    const hours = [[0, 'Good night'], [4, 'Good night'], [5, 'Good morning'], [11, 'Good morning'], [12, 'Good afternoon'], [17, 'Good afternoon'], [18, 'Good evening'], [23, 'Good evening']];
    for (const [h, key] of hours) assert.strictEqual(I18N.greetingKey(h), key, 'hour ' + h);

    const instant = Date.UTC(2026, 10, 28, 13, 23, 5); // 13:23 UTC = 14:23 in Warsaw (winter), 22:23 in Tokyo, 08:23 in New York
    assert.strictEqual(I18N.hourIn('Europe/Warsaw', instant), 14);
    assert.strictEqual(I18N.hourIn('Asia/Tokyo', instant), 22);
    assert.strictEqual(I18N.hourIn('America/New_York', instant), 8);
    assert.strictEqual(I18N.hourIn('UTC', Date.UTC(2026, 10, 28, 0, 5)), 0); // midnight is 0, never 24
    assert.strictEqual(I18N.greetingKey(I18N.hourIn('Asia/Tokyo', instant)), 'Good evening');
    assert.strictEqual(I18N.greetingKey(I18N.hourIn('America/New_York', instant)), 'Good morning');
});

test('the clock shows the time of the chosen zone in 24-hour format', () => {
    const instant = Date.UTC(2026, 10, 28, 13, 23, 5);
    assert.strictEqual(I18N.formatClock(instant, 'Europe/Warsaw', 'pl'), '14:23:05');
    assert.strictEqual(I18N.formatClock(instant, 'America/New_York', 'en'), '08:23:05');
    assert.strictEqual(I18N.formatClock(Date.UTC(2026, 6, 1, 12, 0, 0), 'Europe/Warsaw', 'de'), '14:00:00'); // summer time
});

test('time zone validation is the same in the page and in the config', () => {
    for (const z of ['UTC', 'Europe/Warsaw', 'America/Argentina/Buenos_Aires', 'Etc/GMT+5']) {
        assert.strictEqual(I18N.validZone(z), true, z);
        assert.strictEqual(validTimeZone(z), true, z);
    }
    for (const z of ['', 'Mars/Base', '../etc/passwd', 'Europe/Warsaw; rm', 'x'.repeat(65), null, 5]) {
        assert.strictEqual(I18N.validZone(z), false, String(z));
        assert.strictEqual(validTimeZone(z), false, String(z));
    }
});
