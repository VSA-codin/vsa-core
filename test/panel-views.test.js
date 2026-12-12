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

const PUB = path.join(__dirname, '..', 'src', 'web', 'public');
const html = fs.readFileSync(path.join(PUB, 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(PUB, 'app.js'), 'utf8');

test('every page of the panel (section and menu link) is in the list of views the script switches between', () => {
    const views = (/const VIEWS = \[([^\]]*)\]/.exec(app) || [, ''])[1].match(/'([^']+)'/g).map((x) => x.slice(1, -1));
    const sections = [...html.matchAll(/<section id="view-([a-z0-9-]+)"/g)].map((m) => m[1]).filter((n) => !n.startsWith('mod-'));
    const links = [...html.matchAll(/<a href="#([a-z0-9-]+)" data-view="([a-z0-9-]+)"/g)].map((m) => m[2]).filter((n) => !n.startsWith('mod-'));
    assert.ok(sections.length >= 12 && links.length >= 12);
    for (const n of sections) assert.ok(views.includes(n), 'section view-' + n + ' is not in VIEWS: its menu link would show the overview instead');
    for (const n of links) assert.ok(views.includes(n), 'menu link ' + n + ' is not in VIEWS');
    for (const n of views) assert.ok(sections.includes(n), 'VIEWS has ' + n + ' but index.html has no section for it');
});

test('the time zone is picked from a drop-down list, not typed', () => {
    assert.ok(/<select id="ui-zone"/.test(html) && /<select id="zone-input"/.test(html));
    assert.ok(!/id="(ui-zone|zone-input)" type="text"/.test(html) && !/<datalist/.test(html));
    assert.ok(/fillZoneSelect\(\$\('ui-zone'\)/.test(app) && /fillZoneSelect\(input/.test(app));
});

test('form controls and buttons have one font size and one corner radius for text fields and drop-downs', () => {
    const css = fs.readFileSync(path.join(PUB, 'style.css'), 'utf8');
    const block = (sel) => { const i = css.indexOf(sel + ' {'); assert.ok(i >= 0, sel); return css.slice(i, css.indexOf('}', i)); };
    for (const sel of ['button', 'select']) assert.ok(/font-size: 15px/.test(block(sel)), sel + ' has an explicit size');
    assert.ok(/font-size: 15px/.test(css.slice(css.indexOf('input[type=text], input[type=password]'), css.indexOf('input:focus-visible'))));
    assert.ok(/border-radius: 12px/.test(block('select')));
});

test('the Oversight page can reach the Notification Center: its variable is declared where the panel controller can see it', () => {
    const bin = fs.readFileSync(path.join(__dirname, '..', 'bin', 'vsa-idle.js'), 'utf8');
    assert.ok(/^let inboxCenter = null;/m.test(bin), 'it was once declared inside another function, so /api/oversight failed with "Could not read this page"');
    assert.strictEqual((bin.match(/\blet inboxCenter\b/g) || []).length, 1);
});

test('narrow phones: the status choices go in two rows and "Sign out everywhere" is a visible button, not bare text', () => {
    const css = fs.readFileSync(path.join(PUB, 'style.css'), 'utf8');
    assert.ok(/@media \(max-width: 360px\) \{[^@]*\.seg-control \{ display: grid; grid-template-columns: 1fr 1fr; \}/.test(css));
    assert.ok(/<button id="logout-all" type="button"/.test(html), 'a quiet (borderless) button looks like plain text on a touch screen');
});

test('a long module name in the side menu is cut with an ellipsis and never adds a scroll bar to the menu', () => {
    const css = fs.readFileSync(path.join(PUB, 'style.css'), 'utf8');
    assert.ok(/\.module-nav \{[^}]*grid-template-columns: minmax\(0, 1fr\)/.test(css));
    assert.ok(/\nnav \{[^}]*grid-template-columns: minmax\(0, 1fr\)/.test(css));
    assert.ok(/\.side \{[^}]*overflow-x: hidden/.test(css));
});
