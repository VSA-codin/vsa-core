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

const PUBLIC = path.join(__dirname, '..', 'src', 'web', 'public');
const raw = fs.readFileSync(path.join(PUBLIC, 'style.css'), 'utf8');
const stripComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '');
// Blur behind panels is allowed in exactly one marked block, which only applies to a big screen with a mouse.
const GLASS_START = '/* GLASS-DESKTOP-START */';
const GLASS_END = '/* GLASS-DESKTOP-END */';
const glassAt = raw.indexOf(GLASS_START);
const glassEnd = raw.indexOf(GLASS_END);
const css = stripComments(raw.slice(0, glassAt) + raw.slice(glassEnd + GLASS_END.length));
const glass = stripComments(raw.slice(glassAt + GLASS_START.length, glassEnd));
const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');

// Things that make a page "float" on a phone: they are repainted or resized while you scroll, or shift the content by themselves.
test('stylesheet: nothing that repaints behind the content while it moves, no layout guesses', () => {
    assert.ok(glassAt > 0 && glassEnd > glassAt, 'the marked desktop glass block exists');
    assert.ok(!/backdrop-filter/.test(css), 'no backdrop-filter (blur behind panels) outside the desktop glass block');
    assert.ok(!/background-attachment\s*:\s*fixed/.test(css), 'no fixed background (iOS draws it wrongly)');
    assert.ok(!/content-visibility/.test(css), 'no content-visibility: a wrong size guess makes the page grow while you scroll');
    assert.ok(!/@keyframes|animation\s*:(?!\s*none)/.test(css), 'no endless animations');
    assert.ok(!/filter\s*:\s*blur/.test(css), 'no blur filters');
    assert.ok(!/url\(\s*['"]?(?:https?:|data:|\/\/)/.test(css), 'no external or inline images');
    assert.ok(!/@import|@font-face/.test(css), 'system fonts only, nothing to load');
});

test('stylesheet: stable page height and width', () => {
    assert.match(css, /scrollbar-gutter\s*:\s*stable/, 'the scroll bar space is always reserved');
    assert.match(css, /min-height\s*:\s*100dvh/, 'the page height follows the visible area of the phone');
    assert.match(css, /overscroll-behavior-y\s*:\s*none/, 'no rubber band under the page');
    // fields are 16px on phones, or iOS zooms the page in when one gets focus
    const phone = css.slice(css.indexOf('@media (max-width: 760px)'));
    assert.match(phone, /input\[type=text\][^{}]*select[^{}]*\{\s*font-size\s*:\s*16px/, 'fields are 16px on a phone');
    // the connection banner must not push the content down
    assert.match(css, /\.banner\s*\{[^}]*position\s*:\s*fixed/, 'the banner is an overlay');
});

test('phone menu: four pages in the bar, the rest under "More"', () => {
    const primary = [...html.matchAll(/<a href="#(\w+)" data-view="\w+" data-primary>/g)].map((m) => m[1]);
    assert.deepStrictEqual(primary, ['overview', 'games', 'farming', 'stats']);
    assert.match(html, /id="more"[^>]*aria-expanded="false"[^>]*aria-controls="more-sheet"/);
    assert.match(html, /id="more-sheet"[^>]*hidden/);
});

test('stylesheet: blur only for a wide screen with a mouse, and nowhere that scrolls with the page', () => {
    assert.match(glass.trim(), /^@media \(min-width: 1061px\) and \(hover: hover\) and \(pointer: fine\)/, 'the block starts with the desktop media query');
    assert.match(glass, /backdrop-filter/);
    // only these fixed or sticky chrome parts may blur; cards, tiles and lists never do
    const selectors = [...glass.matchAll(/([^{}]+)\{[^{}]*backdrop-filter/g)].map((m) => m[1].trim().replace(/^@supports[^{]*\{\s*/, ''));
    assert.deepStrictEqual(selectors.filter((x) => x.startsWith('.')).sort(), ['.gate-box', '.savebar', '.side', '.topbar']);
});

test('phone bar: a glass pill with five places and a marker that moves to the open page', () => {
    assert.match(html, /id="tab-bubble"[^>]*class="tab-bubble"|class="tab-bubble"[^>]*id="tab-bubble"/);
    const phone = css.slice(css.indexOf('@media (max-width: 760px)'));
    for (const slot of [1, 2, 3, 4]) assert.match(phone, new RegExp('\\.side\\[data-slot="' + slot + '"\\] \\.tab-bubble'), 'marker place ' + slot);
    assert.match(phone, /\.side \{[^}]*bottom\s*:\s*calc\(10px/, 'the bar is inset from the edges');
    assert.ok(!/\.side \{[^}]*(backdrop-filter)/.test(phone), 'no blur on the bar');
});

test('sign-in and welcome: one script, one overlay, played once', () => {
    assert.match(html, /<script src="\/welcome\.js"><\/script>/);
    assert.match(html, /id="welcome"[^>]*hidden/);
    assert.match(html, /id="welcome-canvas"/);
    const app = fs.readFileSync(path.join(PUBLIC, 'app.js'), 'utf8');
    assert.match(app, /vsaWelcome\.play\(t\('Welcome back to VSA Core'\)/);
});
