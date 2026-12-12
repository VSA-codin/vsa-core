/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Personal Knowledge Base (spec 22.18): your own notes about games, accounts and observations. Notes, checklists, links, tags, local search, export,
// retention. Everything stays on this machine. Text that looks like a secret (a token, a key, a password, a cookie) is refused, so a secret is never
// stored or indexed here. Notes are private by default and a report/export leaves private notes out unless you ask for them.

const { plainText, cleanLabel, parseAppId } = require('../_shared/text');
const { looksSecret } = require('../_shared/seal');

const MAX_NOTES = 2000;
const MAX_BODY = 8000;
const MAX_ITEMS = 60;
const MAX_LINKS = 10;
const MAX_TAGS = 12;
const DAY = 86400000;
const KINDS = Object.freeze(['note', 'checklist']);

class NoteError extends Error {}
const fail = (m) => { throw new NoteError(m); };

function cleanTag(t) { const s = cleanLabel(t, 30).toLowerCase().replace(/[^\p{L}\p{N}_ -]/gu, '').trim(); if (!s) fail('A tag cannot be empty.'); return s; }
function cleanUrl(u) {
    let url; try { url = new URL(String(u)); } catch (e) { fail('A link must be a full web address starting with http or https.'); }
    if (!['https:', 'http:'].includes(url.protocol)) fail('Only http and https links are kept.');
    if (url.username || url.password) fail('A link with a name and password in it is not kept.');
    if (url.href.length > 300) fail('A link is limited to 300 characters.');
    if (looksSecret(url.search + url.hash)) fail('This link looks like it carries a secret (a token or key) and is not kept.');
    return url.href;
}
function refuseSecret(text, where) { if (looksSecret(text)) fail(where + ' looks like it contains a secret (a token, key, password or cookie). Secrets are not kept here.'); }

function cleanNote(input, existing, now) {
    const kind = input.kind === undefined ? (existing ? existing.kind : 'note') : input.kind; if (!KINDS.includes(kind)) fail('kind must be note or checklist.');
    const title = plainText(cleanLabel(input.title === undefined ? (existing ? existing.title : '') : input.title, 120), 120); if (!title) fail('A note needs a title.');
    refuseSecret(title, 'The title');
    const body = input.body === undefined ? (existing ? existing.body : '') : plainText(String(input.body), MAX_BODY); refuseSecret(body, 'The text');
    let appid = existing ? existing.appid : null;
    if (input.appid !== undefined) { if (input.appid === null || input.appid === '') appid = null; else { appid = parseAppId(input.appid); if (appid === null) fail('appid must be a positive whole number.'); } }
    const itemsIn = input.items === undefined ? (existing ? existing.items : []) : input.items;
    if (!Array.isArray(itemsIn) || itemsIn.length > MAX_ITEMS) fail('A checklist holds at most ' + MAX_ITEMS + ' items.');
    const items = itemsIn.map((i) => { if (!i || typeof i !== 'object') fail('A checklist item must be an object.'); const text = plainText(cleanLabel(i.text, 200), 200); if (!text) fail('A checklist item cannot be empty.'); refuseSecret(text, 'A checklist item'); return { text, done: i.done === true }; });
    const linksIn = input.links === undefined ? (existing ? existing.links : []) : input.links;
    if (!Array.isArray(linksIn) || linksIn.length > MAX_LINKS) fail('At most ' + MAX_LINKS + ' links.');
    const links = linksIn.map((l) => { const o = typeof l === 'string' ? { url: l } : l; if (!o || typeof o !== 'object') fail('A link must be text or an object.'); const label = plainText(cleanLabel(o.label || '', 80), 80); refuseSecret(label, 'A link label'); return { url: cleanUrl(o.url), label }; });
    const tagsIn = input.tags === undefined ? (existing ? existing.tags : []) : input.tags;
    if (!Array.isArray(tagsIn) || tagsIn.length > MAX_TAGS) fail('At most ' + MAX_TAGS + ' tags.');
    const tags = [...new Set(tagsIn.map(cleanTag))];
    const priv = input.private === undefined ? (existing ? existing.private : true) : input.private === true;
    return { id: existing ? existing.id : null, kind, title, body, appid, items, links, tags, private: priv, createdAt: existing ? existing.createdAt : now, updatedAt: now };
}

function progress(note) { if (note.kind !== 'checklist' || !note.items.length) return null; const done = note.items.filter((i) => i.done).length; return { done, total: note.items.length }; }

// Local search: every word must be found (case ignored) in the title, text, tags, checklist items or link labels; "tag:x" and "app:123" narrow it.
function search(notes, query, { appid = null, tag = null, includePrivate = true } = {}) {
    const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
    const tagTerms = words.filter((w) => w.startsWith('tag:')).map((w) => w.slice(4)); const appTerms = words.filter((w) => /^app:\d+$/.test(w)).map((w) => Number(w.slice(4))); const plain = words.filter((w) => !w.startsWith('tag:') && !/^app:\d+$/.test(w));
    return notes.filter((n) => {
        if (!includePrivate && n.private) return false;
        if (appid !== null && n.appid !== appid) return false; if (tag && !n.tags.includes(String(tag).toLowerCase())) return false;
        if (tagTerms.some((t) => !n.tags.includes(t))) return false; if (appTerms.some((a) => n.appid !== a)) return false;
        const hay = [n.title, n.body, n.tags.join(' '), n.items.map((i) => i.text).join(' '), n.links.map((l) => l.label).join(' ')].join('\n').toLowerCase();
        return plain.every((w) => hay.includes(w));
    }).sort((a, b) => b.updatedAt - a.updatedAt);
}

// Retention: notes not changed for `days` days (checklists with open items are kept). A preview first; nothing is removed here.
function expired(notes, days, now) { const cutoff = now - days * DAY; return notes.filter((n) => n.updatedAt < cutoff && !(n.kind === 'checklist' && n.items.some((i) => !i.done))); }

function exportJson(notes, { includePrivate, meta }) {
    const list = notes.filter((n) => includePrivate || !n.private);
    return JSON.stringify(Object.assign({ format: 'vsa-core-knowledge-base', note: includePrivate ? 'Includes private notes.' : 'Private notes are left out (the default).' }, meta, { notes: list.map((n) => ({ kind: n.kind, title: n.title, appid: n.appid, body: n.body, items: n.items, links: n.links, tags: n.tags, private: n.private, updatedAt: n.updatedAt })), leftOut: notes.length - list.length }), null, 2) + '\n';
}
function exportMarkdown(notes, { includePrivate }) {
    const list = notes.filter((n) => includePrivate || !n.private); const esc = (s) => String(s).replace(/[\\`*_{}\[\]<>#|]/g, '\\$&');
    const parts = list.map((n) => ['## ' + esc(n.title) + (n.appid ? ' (AppID ' + n.appid + ')' : ''), n.body ? esc(n.body) : '', ...n.items.map((i) => '- [' + (i.done ? 'x' : ' ') + '] ' + esc(i.text)), ...n.links.map((l) => '- ' + esc(l.label || l.url) + ': ' + l.url), n.tags.length ? 'Tags: ' + n.tags.map(esc).join(', ') : ''].filter(Boolean).join('\n'));
    return parts.join('\n\n') + '\n';
}

module.exports = { NoteError, MAX_NOTES, KINDS, DAY, cleanNote, progress, search, expired, exportJson, exportMarkdown, cleanUrl };
