/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Personal Knowledge Base (spec 22.18): private notes about games, accounts and your own observations. No capability, no network code, nothing is
// synchronised anywhere. The whole store can be sealed with a passphrase (scrypt + AES-256-GCM); the passphrase is never written down, and it stays
// in the memory of this module's process only while the store is unlocked.

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { readJson, writeJson } = require('../_shared/store');
const seal = require('../_shared/seal');
const N = require('./notes');

const httpError = (status, message) => Object.assign(new Error(message), { status });
const MAX_BODY = 120000;
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

function create({ moduleData = null, deps = {} } = {}) {
    if (!moduleData) throw new Error('this module needs its data folder (manifest "sandbox": { "data": true }).');
    const now = deps.now || Date.now;
    const plainFile = path.join(moduleData, 'kb.json'); const sealedFile = path.join(moduleData, 'kb.sealed.json'); const settingsFile = path.join(moduleData, 'settings.json');
    let notes = null; let pass = null; let damaged = false; let nextId = 1;
    let settings = { retentionDays: null }; { const r = readJson(settingsFile, {}); if (isObj(r.value) && Number.isInteger(r.value.retentionDays) && r.value.retentionDays >= 30 && r.value.retentionDays <= 3650) settings.retentionDays = r.value.retentionDays; }
    const isSealed = () => fs.existsSync(sealedFile);

    function parse(v) {
        const out = []; let n = 1;
        for (const e of isObj(v) && Array.isArray(v.notes) ? v.notes.slice(0, N.MAX_NOTES) : []) { try { const c = N.cleanNote(e, { id: String(e.id), createdAt: Number.isFinite(e.createdAt) ? e.createdAt : now(), private: true }, Number.isFinite(e.updatedAt) ? e.updatedAt : now()); c.id = String(e.id).slice(0, 12); out.push(c); } catch (err) { damaged = true; } }
        if (isObj(v) && Number.isInteger(v.nextId) && v.nextId > 0) n = v.nextId;
        nextId = n; return out;
    }
    function load() {
        if (notes) return;
        if (isSealed()) return; // locked: nothing is read until the passphrase is given
        const r = readJson(plainFile, null); damaged = r.damaged; notes = parse(r.value);
    }
    function persist() {
        const payload = { version: 1, nextId, notes };
        if (isSealed() || pass !== null) { if (pass === null) throw httpError(409, 'The store is locked.'); const tmp = sealedFile + '.tmp-' + process.pid; fs.writeFileSync(tmp, seal.seal(JSON.stringify(payload), pass), { mode: 0o600 }); fs.renameSync(tmp, sealedFile); }
        else writeJson(plainFile, payload);
    }
    const locked = () => isSealed() && pass === null;
    const wrap = (fn) => { try { return fn(); } catch (err) { if (err instanceof N.NoteError) throw httpError(400, err.message); throw err; } };
    const need = () => { load(); if (locked()) throw httpError(423, 'The store is locked: give the passphrase to unlock it.'); if (!notes) throw httpError(423, 'The store is locked.'); return notes; };
    const find = (id) => { const n = need().find((x) => x.id === String(id)); if (!n) throw httpError(404, 'No such note.'); return n; };
    const view = (n) => Object.assign({}, n, { progress: N.progress(n) });
    const info = ['Notes stay on this machine and are never synchronised. Text that looks like a secret (a token, key, password or cookie) is refused.', 'Notes are private by default: an export leaves private notes out unless you ask for them.', 'A passphrase is not stored and cannot be recovered. Without it a sealed store cannot be opened.'];

    async function handle({ method, route, body }) {
        const input = isObj(body) ? body : {};
        if (JSON.stringify(input).length > MAX_BODY) throw httpError(413, 'Too much data.');
        load();
        if (route === 'state' && method === 'GET') return { sealed: isSealed(), locked: locked(), damaged, count: notes ? notes.length : null, settings, limits: { notes: N.MAX_NOTES }, notes: info };
        if (method !== 'POST') throw httpError(405, 'Use POST.');

        if (route === 'unlock') {
            if (!isSealed()) throw httpError(400, 'The store is not sealed.');
            let text; try { text = seal.open(fs.readFileSync(sealedFile, 'utf8'), String(input.passphrase || '')).toString('utf8'); } catch (e) { throw httpError(400, e.message); }
            pass = String(input.passphrase); try { notes = parse(JSON.parse(text)); } catch (e) { pass = null; throw httpError(500, 'The store opened but its content is damaged.'); }
            return { ok: true, count: notes.length };
        }
        if (route === 'lock') { if (!isSealed()) throw httpError(400, 'The store is not sealed.'); pass = null; notes = null; return { ok: true }; }
        if (route === 'seal/enable') {
            need(); if (isSealed()) throw httpError(400, 'The store is already sealed.');
            if (typeof input.passphrase !== 'string' || input.passphrase.length < seal.MIN_PASS) throw httpError(400, 'The passphrase needs at least ' + seal.MIN_PASS + ' characters.');
            pass = input.passphrase; persist(); try { fs.rmSync(plainFile, { force: true }); } catch (e) { /* the sealed copy is the one in use */ }
            return { ok: true, note: 'Sealed. The plain file was removed. Keep the passphrase: it cannot be recovered.' };
        }
        if (route === 'seal/disable') {
            need(); if (!isSealed()) throw httpError(400, 'The store is not sealed.');
            if (input.passphrase !== pass) throw httpError(400, 'Wrong passphrase.');
            writeJson(plainFile, { version: 1, nextId, notes }); fs.rmSync(sealedFile, { force: true }); pass = null;
            return { ok: true, note: 'The store is stored as plain text again.' };
        }
        if (route === 'list') {
            const list = need(); const q = input.query === undefined ? '' : String(input.query).slice(0, 200);
            const r = N.search(list, q, { appid: input.appid === undefined || input.appid === null ? null : Number(input.appid), tag: input.tag || null });
            return { total: r.length, notes: r.slice(0, 200).map(view) };
        }
        if (route === 'save') return wrap(() => {
            const list = need(); const existing = input.note && input.note.id ? find(input.note.id) : null;
            if (!existing && list.length >= N.MAX_NOTES) throw httpError(400, 'At most ' + N.MAX_NOTES + ' notes.');
            const c = N.cleanNote(input.note || {}, existing, now());
            if (existing) { c.id = existing.id; list[list.indexOf(existing)] = c; } else { c.id = 'n' + nextId++; list.push(c); }
            persist(); return { note: view(c) };
        });
        if (route === 'toggle') return wrap(() => { const n = find(input.id); const i = Number(input.item); if (!Number.isInteger(i) || i < 0 || i >= n.items.length) throw httpError(400, 'No such item.'); n.items[i].done = !n.items[i].done; n.updatedAt = now(); persist(); return { note: view(n) }; });
        if (route === 'delete') { const list = need(); const n = find(input.id); list.splice(list.indexOf(n), 1); persist(); return { ok: true }; }
        if (route === 'export') {
            const list = need(); const includePrivate = input.includePrivate === true;
            if (input.format === 'markdown') return { format: 'markdown', text: N.exportMarkdown(list, { includePrivate }), count: list.filter((n) => includePrivate || !n.private).length };
            return { format: 'json', text: N.exportJson(list, { includePrivate, meta: { exportedAt: new Date(now()).toISOString() } }), count: list.filter((n) => includePrivate || !n.private).length };
        }
        if (route === 'retention') {
            const list = need();
            if (input.days !== undefined) { if (!Number.isInteger(input.days) || input.days < 30 || input.days > 3650) throw httpError(400, 'Retention must be 30 to 3650 days.'); settings.retentionDays = input.days; writeJson(settingsFile, settings); }
            const gone = settings.retentionDays ? N.expired(list, settings.retentionDays, now()) : [];
            if (input.apply === true) {
                if (input.confirm !== true) throw httpError(400, 'Send "confirm": true to remove these notes.');
                for (const g of gone) list.splice(list.indexOf(g), 1); if (gone.length) persist();
                return { removed: gone.length, settings };
            }
            return { settings, wouldRemove: gone.map((g) => ({ id: g.id, title: g.title, updatedAt: g.updatedAt })), note: 'A preview. Nothing is removed until you apply it with confirmation. Checklists with open items are kept.' };
        }
        throw httpError(404, 'Unknown route.');
    }
    function stop() { pass = null; }
    return { handle, stop };
}

module.exports = { create };
