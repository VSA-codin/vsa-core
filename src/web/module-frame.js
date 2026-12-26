/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// The page of ONE module, served for a sandboxed frame (spec 4.6). The panel embeds it as
//   <iframe sandbox="allow-scripts" src="/modules/<id>/frame?n=<nonce>">
// (no allow-same-origin: the frame has an opaque origin, so it cannot read the panel's cookies, storage, DOM or scripts, cannot call the
// panel's API itself and cannot navigate the panel).
//
// Everything the page needs is INSIDE this one document (styles, translations, the module's own view script), so the frame needs no
// request of its own (a request from an opaque origin carries no session cookie). The document has its own Content-Security-Policy
// that allows exactly these inline blocks by hash and nothing else: no network, no frames, no forms, no base tag, no objects.
// The panel's own policy is not loosened for this.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PUBLIC_DIR = path.join(__dirname, 'public');
const MODULE_ID_RE = /^[a-z][a-z0-9-]{1,23}$/;
const NONCE_RE = /^[A-Za-z0-9_-]{16,64}$/;
const MAX_VIEW_BYTES = 512 * 1024;

const FRAME_STYLE = [
    'html, body { background: transparent !important; min-height: 0 !important; overflow: hidden; margin: 0; }',
    'body { padding: 2px; }',
    '.mconfirm { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.45); display: grid; place-items: center; z-index: 50; padding: 16px; }',
    '.mconfirm-box { background: var(--surface); border: 1px solid var(--line-strong); border-radius: 14px; padding: 18px; max-width: 420px; display: grid; gap: 12px; }'
].join('\n');

const sha256b64 = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('base64');
const readPublic = (name) => fs.readFileSync(path.join(PUBLIC_DIR, name), 'utf8');
// text placed inside <script> / <style>: the closing tag must not appear in it
const inline = (text) => text.replace(/<\/(script|style)/gi, '<\\/$1');

// Returns { html, csp }. Throws when the id, the nonce or the view file is not acceptable.
function buildFrame({ id, nonce, viewFile }) {
    if (!MODULE_ID_RE.test(String(id))) throw new Error('bad module id');
    if (!NONCE_RE.test(String(nonce))) throw new Error('bad nonce');
    const view = fs.readFileSync(viewFile);
    if (view.length > MAX_VIEW_BYTES) throw new Error('the view file is too large');

    const css = inline(readPublic('style.css') + '\n' + FRAME_STYLE);
    const scripts = [inline(readPublic('i18n.js')), inline(readPublic('module-kit.js')), inline(view.toString('utf8'))];
    const csp = [
        "default-src 'none'",
        "script-src " + scripts.map((s) => "'sha256-" + sha256b64(s) + "'").join(' '),
        "style-src 'sha256-" + sha256b64(css) + "'",
        "img-src data:",
        "connect-src 'none'",
        "frame-src 'none'",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'none'",
        "frame-ancestors 'self'"
    ].join('; ');
    const html = '<!doctype html>\n<html lang="en"><head><meta charset="utf-8">' +
        '<meta name="viewport" content="width=device-width, initial-scale=1">' +
        '<meta name="vsa-frame" content="' + id + '|' + nonce + '">' +
        '<style>' + css + '</style></head><body><div id="root" class="module-body"></div>' +
        scripts.map((s) => '<script>' + s + '</script>').join('') + '</body></html>';
    return { html, csp };
}

module.exports = { buildFrame, MODULE_ID_RE, NONCE_RE };
