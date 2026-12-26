/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Games library extras (spec 13.9): favorites, own tags, saved filters, export of AppIDs and names, and copying a game selection from one
// account to another. The meta data is about public app ids only (no account, no login, no Steam data): one file for the whole installation.
//
// Collections (spec 21.10) live in the same file: three plain lists ("to play", "to finish", "to watch"), a short note per game, and the
// existing favorites and tags. "With cards" is not stored: it is a view of the last card-drop reading. Export and import move this data as one
// JSON document that holds app ids, tag names and notes only: no account, login, token or Steam data.
//
// Honest limits:
//  - Filters that need drop data ("with drops", "without drops", "unknown") use the last card-drop reading of the account. When card farming
//    is off or the page was not understood, the answer for those games is "unknown", never "no drops".
//  - "Playing now" is what the idler reports right now; it is not remembered.
//  - A name that Steam has not delivered stays empty; the export then shows only the app id (no name is invented).
//  - Copying a selection keeps only games the target account owns; the rest is reported, not added.

const path = require('path');
const fs = require('fs');
const { writeAtomic } = require('./atomic-write');

const FILE = 'library-meta.json';
const MAX_FAVORITES = 5000;
const MAX_TAGS = 32;
const MAX_APPS_PER_TAG = 5000;
const MAX_FILTERS = 16;
const LIST_NAMES = Object.freeze(['to-play', 'to-finish', 'to-watch']);
const MAX_LIST_APPS = 5000;
const MAX_NOTES = 2000;
const MAX_NOTE_CHARS = 200;
const MAX_IMPORT_BYTES = 512 * 1024;
const COLLECTIONS_FORMAT = 'vsa-core-collections';
const TAG_RE = /^[\p{L}\p{N}][\p{L}\p{N} _.-]{0,23}$/u;
const STATES = Object.freeze(['any', 'selected', 'excluded', 'playing', 'drops', 'no-drops', 'unknown-drops']);
// a tag or filter name that is also a property of every object (constructor, toString, ...) would be found by a plain lookup: refused
const reserved = (name) => name in Object.prototype;
const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const validAppId = (v) => Number.isInteger(v) && v > 0 && v <= 0xffffffff;

function emptyDoc() { return { version: 1, favorites: [], tags: {}, filters: {}, lists: {}, notes: {} }; }
const cleanNote = (v) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_NOTE_CHARS) : '');

function sanitize(raw) {
    const doc = emptyDoc();
    if (!raw || typeof raw !== 'object') return doc;
    doc.favorites = [...new Set((Array.isArray(raw.favorites) ? raw.favorites : []).filter(validAppId))].slice(0, MAX_FAVORITES);
    for (const [tag, ids] of Object.entries(raw.tags && typeof raw.tags === 'object' ? raw.tags : {}).slice(0, MAX_TAGS)) {
        if (!TAG_RE.test(tag) || reserved(tag) || !Array.isArray(ids)) continue;
        doc.tags[tag] = [...new Set(ids.filter(validAppId))].slice(0, MAX_APPS_PER_TAG);
    }
    for (const [name, spec] of Object.entries(raw.filters && typeof raw.filters === 'object' ? raw.filters : {}).slice(0, MAX_FILTERS)) {
        const s = cleanSpec(spec); if (TAG_RE.test(name) && !reserved(name) && s) doc.filters[name] = s;
    }
    for (const name of LIST_NAMES) {
        const v = raw.lists && typeof raw.lists === 'object' && own(raw.lists, name) && Array.isArray(raw.lists[name]) ? raw.lists[name] : [];
        const clean = [...new Set(v.filter(validAppId))].slice(0, MAX_LIST_APPS);
        if (clean.length) doc.lists[name] = clean;
    }
    for (const [k, v] of Object.entries(raw.notes && typeof raw.notes === 'object' ? raw.notes : {}).slice(0, MAX_NOTES)) {
        const id = Number(k); const note = cleanNote(v);
        if (/^[1-9]\d{0,9}$/.test(k) && validAppId(id) && note) doc.notes[String(id)] = note;
    }
    return doc;
}

// A filter: { text?, favorite?: true, tag?, state? }. Returns the cleaned filter or null when it is not valid.
function cleanSpec(spec) {
    if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return null;
    const out = {};
    if (spec.text !== undefined) { if (typeof spec.text !== 'string' || spec.text.length > 64) return null; if (spec.text.trim()) out.text = spec.text.trim(); }
    if (spec.favorite !== undefined) { if (typeof spec.favorite !== 'boolean') return null; if (spec.favorite) out.favorite = true; }
    if (spec.tag !== undefined) { if (typeof spec.tag !== 'string' || !TAG_RE.test(spec.tag) || reserved(spec.tag)) return null; out.tag = spec.tag; }
    if (spec.state !== undefined) { if (!STATES.includes(spec.state)) return null; if (spec.state !== 'any') out.state = spec.state; }
    const extra = Object.keys(spec).filter((k) => !['text', 'favorite', 'tag', 'state'].includes(k));
    return extra.length ? null : out;
}

function createLibraryMeta({ dir = null } = {}) {
    const file = dir ? path.join(dir, FILE) : null;
    let doc = emptyDoc(); let dirty = false;
    if (file) { try { doc = sanitize(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch (err) { doc = emptyDoc(); } }
    const touch = () => { dirty = true; };
    const ids = (list) => { if (!Array.isArray(list) || list.length === 0 || list.length > 1000 || !list.every(validAppId)) throw new RangeError('give 1 to 1000 positive app ids'); return [...new Set(list)]; };
    const tagName = (t) => { if (typeof t !== 'string' || !TAG_RE.test(t) || reserved(t)) throw new RangeError('a tag is 1 to 24 letters, digits, spaces, dots, dashes or underscores'); return t; };

    return {
        get() { return JSON.parse(JSON.stringify(doc)); },
        setFavorite(appIds, on) {
            const list = ids(appIds); const set = new Set(doc.favorites);
            for (const id of list) { if (on) set.add(id); else set.delete(id); }
            if (set.size > MAX_FAVORITES) throw new RangeError('at most ' + MAX_FAVORITES + ' favorites');
            doc.favorites = [...set]; touch(); return doc.favorites.length;
        },
        addTag(appIds, tag) {
            const list = ids(appIds); const t = tagName(tag);
            if (!doc.tags[t] && Object.keys(doc.tags).length >= MAX_TAGS) throw new RangeError('at most ' + MAX_TAGS + ' tags');
            const set = new Set(doc.tags[t] || []); for (const id of list) set.add(id);
            if (set.size > MAX_APPS_PER_TAG) throw new RangeError('at most ' + MAX_APPS_PER_TAG + ' games per tag');
            doc.tags[t] = [...set]; touch(); return doc.tags[t].length;
        },
        removeTag(appIds, tag) {
            const t = tagName(tag); if (!doc.tags[t]) return 0;
            const drop = new Set(ids(appIds)); const before = doc.tags[t].length;
            doc.tags[t] = doc.tags[t].filter((id) => !drop.has(id));
            if (!doc.tags[t].length) delete doc.tags[t];
            touch(); return before - (doc.tags[t] ? doc.tags[t].length : 0);
        },
        deleteTag(tag) { const t = tagName(tag); const had = Boolean(doc.tags[t]); delete doc.tags[t]; for (const [n, s] of Object.entries(doc.filters)) if (s.tag === t) delete doc.filters[n]; if (had) touch(); return had; },
        tagsOf(appId) { return Object.keys(doc.tags).filter((t) => doc.tags[t].includes(appId)).sort(); },
        saveFilter(name, spec) {
            const n = tagName(name); const s = cleanSpec(spec);
            if (!s) throw new RangeError('the filter is not valid');
            if (s.tag && !doc.tags[s.tag]) throw new RangeError('the tag "' + s.tag + '" does not exist');
            if (!doc.filters[n] && Object.keys(doc.filters).length >= MAX_FILTERS) throw new RangeError('at most ' + MAX_FILTERS + ' saved filters');
            doc.filters[n] = s; touch(); return s;
        },
        deleteFilter(name) { const n = tagName(name); const had = Boolean(doc.filters[n]); delete doc.filters[n]; if (had) touch(); return had; },
        forgetApps(appIds) { // e.g. a game that is gone from every library
            const drop = new Set(ids(appIds));
            doc.favorites = doc.favorites.filter((id) => !drop.has(id));
            for (const t of Object.keys(doc.tags)) { doc.tags[t] = doc.tags[t].filter((id) => !drop.has(id)); if (!doc.tags[t].length) delete doc.tags[t]; }
            for (const n of Object.keys(doc.lists)) { doc.lists[n] = doc.lists[n].filter((id) => !drop.has(id)); if (!doc.lists[n].length) delete doc.lists[n]; }
            for (const id of drop) delete doc.notes[String(id)];
            touch();
        },
        // ---- collections (spec 21.10) ----
        listAdd(name, appIds) {
            if (!LIST_NAMES.includes(name)) throw new RangeError('the list is one of: ' + LIST_NAMES.join(', '));
            const set = new Set(doc.lists[name] || []); for (const id of ids(appIds)) set.add(id);
            if (set.size > MAX_LIST_APPS) throw new RangeError('at most ' + MAX_LIST_APPS + ' games per list');
            doc.lists[name] = [...set]; touch(); return set.size;
        },
        listRemove(name, appIds) {
            if (!LIST_NAMES.includes(name)) throw new RangeError('the list is one of: ' + LIST_NAMES.join(', '));
            const drop = new Set(ids(appIds)); const before = (doc.lists[name] || []).length;
            doc.lists[name] = (doc.lists[name] || []).filter((id) => !drop.has(id));
            if (!doc.lists[name].length) delete doc.lists[name];
            touch(); return before - (doc.lists[name] ? doc.lists[name].length : 0);
        },
        setNote(appId, text) {
            if (!validAppId(appId)) throw new RangeError('give a positive app id');
            const note = cleanNote(text);
            if (!note) { const had = own(doc.notes, String(appId)); delete doc.notes[String(appId)]; if (had) touch(); return false; }
            if (!own(doc.notes, String(appId)) && Object.keys(doc.notes).length >= MAX_NOTES) throw new RangeError('at most ' + MAX_NOTES + ' notes');
            doc.notes[String(appId)] = note; touch(); return true;
        },
        // The collections the owner sees: favorites, the three lists, tags and (when a card-drop reading exists) "with cards", with counts only.
        // owned: Set of app ids the account owns, or null (counts are then of everything saved).
        collections(ctx = {}) {
            const keep = (list) => (ctx.owned ? list.filter((id) => ctx.owned.has(id)) : list);
            const out = [{ id: 'favorites', kind: 'favorites', count: keep(doc.favorites).length }];
            for (const n of LIST_NAMES) out.push({ id: n, kind: 'list', count: keep(doc.lists[n] || []).length });
            if (ctx.drops instanceof Map) out.push({ id: 'with-cards', kind: 'view', count: [...ctx.drops.values()].filter((d) => Number.isInteger(d) && d > 0).length, basis: 'last card-drop reading' });
            else out.push({ id: 'with-cards', kind: 'view', count: null, basis: 'no card-drop reading yet (shown as unknown, not as zero)' });
            for (const t of Object.keys(doc.tags).sort()) out.push({ id: 'tag:' + t, kind: 'tag', count: keep(doc.tags[t]).length });
            return out;
        },
        appsOf(id, ctx = {}) {
            if (id === 'favorites') return doc.favorites.slice();
            if (LIST_NAMES.includes(id)) return (doc.lists[id] || []).slice();
            if (typeof id === 'string' && id.startsWith('tag:') && own(doc.tags, id.slice(4))) return doc.tags[id.slice(4)].slice();
            if (id === 'with-cards' && ctx.drops instanceof Map) return [...ctx.drops].filter(([, d]) => Number.isInteger(d) && d > 0).map(([a]) => a);
            return null;
        },
        exportCollections() {
            const tags = {}; for (const t of Object.keys(doc.tags)) tags[t] = doc.tags[t].slice();
            return { type: 'application/json', body: JSON.stringify({ format: COLLECTIONS_FORMAT, version: 1, favorites: doc.favorites, lists: doc.lists, tags, notes: doc.notes }, null, 2) + '\n' };
        },
        // text: a document made by exportCollections. apply=false only reports. mode: merge (default) adds to what exists, replace swaps it.
        importCollections(text, { apply = false, mode = 'merge' } = {}) {
            if (typeof text !== 'string' || text.length === 0 || Buffer.byteLength(text) > MAX_IMPORT_BYTES) throw new RangeError('the document is empty or larger than ' + (MAX_IMPORT_BYTES / 1024) + ' KB');
            if (mode !== 'merge' && mode !== 'replace') throw new RangeError('mode is merge or replace');
            let raw; try { raw = JSON.parse(text); } catch (err) { throw new RangeError('this is not valid JSON'); }
            if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.format !== COLLECTIONS_FORMAT) throw new RangeError('this is not a ' + COLLECTIONS_FORMAT + ' document');
            if (raw.version !== 1) throw new RangeError('version ' + String(raw.version).slice(0, 8) + ' is not supported');
            const extra = Object.keys(raw).filter((k) => !['format', 'version', 'favorites', 'lists', 'tags', 'notes'].includes(k));
            if (extra.length) throw new RangeError('unknown field "' + String(extra[0]).slice(0, 30) + '"');
            const incoming = sanitize({ favorites: raw.favorites, lists: raw.lists, tags: raw.tags, notes: raw.notes });
            const next = mode === 'replace' ? emptyDoc() : JSON.parse(JSON.stringify(doc));
            next.filters = doc.filters;
            let added = 0;
            const mergeList = (a, b, max) => { const set = new Set(a); const before = set.size; for (const id of b) set.add(id); added += set.size - before; return [...set].slice(0, max); };
            next.favorites = mergeList(next.favorites, incoming.favorites, MAX_FAVORITES);
            for (const n of Object.keys(incoming.lists)) next.lists[n] = mergeList(next.lists[n] || [], incoming.lists[n], MAX_LIST_APPS);
            let skippedTags = 0;
            for (const t of Object.keys(incoming.tags)) { if (!next.tags[t] && Object.keys(next.tags).length >= MAX_TAGS) { skippedTags++; continue; } next.tags[t] = mergeList(next.tags[t] || [], incoming.tags[t], MAX_APPS_PER_TAG); }
            let notes = 0; for (const [k, v] of Object.entries(incoming.notes)) { if (!own(next.notes, k) && Object.keys(next.notes).length >= MAX_NOTES) break; if (next.notes[k] !== v) notes++; next.notes[k] = v; }
            const report = { mode, applied: apply === true, gamesAdded: added, notesSetOrChanged: notes, tagsSkipped: skippedTags, favorites: next.favorites.length, tags: Object.keys(next.tags).length, notes: Object.keys(next.notes).length };
            if (apply === true) { doc = sanitize(next); touch(); }
            return report;
        },
        save() { if (!dirty || !file) return; writeAtomic(file, JSON.stringify(doc) + '\n', { mode: 0o600 }); dirty = false; }
    };
}

// games: [{appid, name}]. ctx: { favorites:Set, tags:{tag:Set|Array}, selected:Set, excluded:Set, playing:Set, drops: Map(appid -> number | null) | null }.
// A game is kept when it passes every part of the filter. Drop states: "drops" needs a known number above 0, "no-drops" a known 0,
// "unknown-drops" no reading (null/missing) - and without any reading (drops === null) nothing passes "drops" or "no-drops".
function applyFilter(games, spec, ctx) {
    const s = cleanSpec(spec) || {};
    const fav = new Set(ctx.favorites || []); const sel = new Set(ctx.selected || []); const exc = new Set(ctx.excluded || []); const play = new Set(ctx.playing || []);
    const tagSet = s.tag ? new Set((ctx.tags && own(ctx.tags, s.tag) && Array.isArray(ctx.tags[s.tag]) ? ctx.tags[s.tag] : [])) : null;
    const text = s.text ? s.text.toLowerCase() : null;
    return (games || []).filter((g) => {
        if (!g || !validAppId(g.appid)) return false;
        if (text && !(String(g.appid) === text || (g.name && g.name.toLowerCase().includes(text)))) return false;
        if (s.favorite && !fav.has(g.appid)) return false;
        if (tagSet && !tagSet.has(g.appid)) return false;
        const d = ctx.drops && ctx.drops.has(g.appid) ? ctx.drops.get(g.appid) : null;
        switch (s.state) {
            case 'selected': return sel.has(g.appid);
            case 'excluded': return exc.has(g.appid);
            case 'playing': return play.has(g.appid);
            case 'drops': return Number.isInteger(d) && d > 0;
            case 'no-drops': return Number.isInteger(d) && d === 0;
            case 'unknown-drops': return !Number.isInteger(d);
            default: return true;
        }
    });
}

// CSV cells that start with = + - @ or a tab are prefixed so a spreadsheet does not run them as a formula.
const csvCell = (v) => { let s = String(v === null || v === undefined ? '' : v).replace(/[\r\n]+/g, ' '); if (/^[=+\-@\t]/.test(s)) s = "'" + s; return /[",]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };

// -> { type, body } for format json | csv | txt. Names are optional; an empty name stays empty.
function exportGames(games, format) {
    const list = (games || []).filter((g) => g && validAppId(g.appid)).slice(0, 20000).map((g) => ({ appid: g.appid, name: typeof g.name === 'string' ? g.name.replace(/[\u0000-\u001f]/g, ' ').slice(0, 128) : '' }));
    if (format === 'json') return { type: 'application/json', body: JSON.stringify({ format: 'vsa-core-games', version: 1, games: list }, null, 2) + '\n' };
    if (format === 'csv') return { type: 'text/csv; charset=utf-8', body: 'appid,name\n' + list.map((g) => g.appid + ',' + csvCell(g.name)).join('\n') + (list.length ? '\n' : '') };
    if (format === 'txt') return { type: 'text/plain; charset=utf-8', body: list.map((g) => g.appid).join('\n') + (list.length ? '\n' : '') };
    throw new RangeError('format must be json, csv or txt');
}

// from: the selectedApps of the source; owned: app ids the target owns. -> { apps, copied, skipped }
function copySelection(from, owned) {
    const own = new Set(owned || []); const apps = []; const skipped = [];
    for (const id of [...new Set(from || [])]) { if (!validAppId(id)) continue; if (own.has(id)) apps.push(id); else skipped.push(id); }
    return { apps, copied: apps.length, skipped };
}

module.exports = { LIST_NAMES, COLLECTIONS_FORMAT, MAX_NOTES, createLibraryMeta, applyFilter, exportGames, copySelection, cleanSpec, FILE, STATES, MAX_FAVORITES, MAX_FILTERS };
