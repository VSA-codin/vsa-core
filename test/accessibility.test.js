/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
// Static accessibility checks of the panel files (spec 12.64). They look at markup and CSS; they do NOT replace a screen-reader run, a keyboard-only
// walk-through or a contrast measurement in a browser (NOT RUN). A pass here means these specific things are present.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const PUB = path.join(__dirname, '..', 'src', 'web', 'public');
const html = fs.readFileSync(path.join(PUB, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(PUB, 'style.css'), 'utf8');
const strip = (s) => s.replace(/<!--[\s\S]*?-->/g, '');
const page = strip(html);
const tags = (name) => [...page.matchAll(new RegExp('<' + name + '\\b[^>]*>(?:[\\s\\S]*?</' + name + '>)?', 'gi'))].map((m) => m[0]);
const attr = (tag, a) => { const m = new RegExp('\\s' + a + '="([^"]*)"').exec(tag.split('>')[0]); return m ? m[1] : null; };

test('the page declares its language, a viewport that allows zoom, and a title', () => {
    assert.match(page, /<html lang="[a-z]{2}/);
    const vp = /<meta name="viewport" content="([^"]*)"/.exec(page); assert.ok(vp);
    assert.ok(!/user-scalable\s*=\s*no|maximum-scale\s*=\s*1(\.0)?\b/.test(vp[1]), 'zoom must not be blocked');
    assert.match(page, /<title>[^<]+<\/title>/);
});
test('every button has a name: text, aria-label or title', () => {
    for (const b of tags('button')) {
        const inner = b.replace(/^<button[^>]*>/, '').replace(/<\/button>$/, '').replace(/<[^>]+>/g, '').trim();
        assert.ok(inner || attr(b, 'aria-label') || attr(b, 'title'), 'unnamed button: ' + b.slice(0, 100));
    }
});
test('every form field has a label (wrapping label, for=, aria-label, or title); hidden fields are exempt', () => {
    const ids = new Set([...page.matchAll(/<label\b[^>]*\sfor="([^"]+)"/g)].map((m) => m[1]));
    const wrapped = [...page.matchAll(/<label\b[^>]*>[\s\S]*?<\/label>/g)].map((m) => m[0]);
    const problems = [];
    for (const f of [...tags('input'), ...tags('select'), ...tags('textarea')]) {
        const type = attr(f, 'type');
        if (type === 'hidden') continue;
        const id = attr(f, 'id');
        const ok = attr(f, 'aria-label') || attr(f, 'title') || attr(f, 'aria-labelledby') || (id && ids.has(id)) || wrapped.some((w) => w.includes(f.split('>')[0]));
        if (!ok) problems.push(f.slice(0, 90));
    }
    assert.deepStrictEqual(problems, []);
});
test('informative images have alt text; decorative ones say so with alt=""', () => {
    for (const i of tags('img')) assert.notStrictEqual(attr(i, 'alt'), null, 'img without alt: ' + i.slice(0, 80));
});
test('the page has landmarks and one main heading', () => {
    assert.match(page, /<main\b|role="main"/); assert.match(page, /<nav\b|role="navigation"/);
    assert.ok(tags('h1').length >= 1);
});
test('keyboard focus is visible, and nothing removes the outline without replacing it', () => {
    assert.match(css, /:focus-visible\s*\{[^}]*outline/);
    for (const m of css.matchAll(/([^{}]+)\{([^}]*outline\s*:\s*(?:none|0)[^}]*)\}/g)) assert.match(m[2], /box-shadow|border-color|outline-color/, 'outline removed without replacement: ' + m[1].trim());
});
test('animation respects "reduce motion", and dark and light colour schemes are both supported', () => {
    assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
    assert.match(page, /color-scheme/); assert.match(css, /prefers-color-scheme|\[data-theme/);
});
test('no element is made clickable with a bare onclick on a non-interactive tag in the markup', () => {
    for (const m of page.matchAll(/<(div|span|li|td|p)\b[^>]*\sonclick=/gi)) assert.fail('onclick on a non-interactive tag: ' + m[0].slice(0, 80));
});
