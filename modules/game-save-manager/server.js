/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Game Save Manager (spec 22.11): snapshots of save-game folders YOU shared with modules (vsa-idle file-root add), through the read-only File Access
// Broker (capability fileRead). Snapshots live in this module's own folder; a snapshot can be sealed with a passphrase you type (never stored).
// Restoring writes the files into this module's own "restore" folder, never into the game folder: the broker is read-only, and nothing here
// overwrites a file of yours. Copy them back yourself after reading the plan. No network code.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { readJson, writeJson } = require('../_shared/store');
const seal = require('../_shared/seal');
const walk = require('../_shared/filewalk');
const S = require('./saves');

const httpError = (status, message) => Object.assign(new Error(message), { status });
const MAX_BODY = 20000;
const ID = /^[a-z0-9-]{6,40}$/;
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

function create({ moduleData = null, fileRead = null, deps = {} } = {}) {
    if (!moduleData) throw new Error('this module needs its data folder (manifest "sandbox": { "data": true }).');
    const now = deps.now || Date.now;
    const file = path.join(moduleData, 'profiles.json');
    const snapDir = path.join(moduleData, 'snapshots'); const restoreDir = path.join(moduleData, 'restore');
    let state = null; let damaged = false;

    function load() {
        if (state) return state;
        const r = readJson(file, null); damaged = r.damaged;
        state = { nextId: 1, profiles: [] };
        const v = isObj(r.value) ? r.value : {};
        if (Number.isInteger(v.nextId) && v.nextId > 0) state.nextId = v.nextId;
        for (const p of Array.isArray(v.profiles) ? v.profiles.slice(0, S.MAX_PROFILES) : []) { try { const c = S.cleanProfile(p, { id: String(p.id), createdAt: Number.isFinite(p.createdAt) ? p.createdAt : now() }, Number.isFinite(p.updatedAt) ? p.updatedAt : now(), null); c.id = String(p.id).slice(0, 12); state.profiles.push(c); } catch (e) { damaged = true; } }
        return state;
    }
    const save = () => writeJson(file, state);
    const wrap = async (fn) => { try { return await fn(); } catch (err) { if (err instanceof S.SaveError) throw httpError(400, err.message); throw err; } };
    const roots = async () => { try { return fileRead ? await fileRead.roots() : []; } catch (e) { return []; } };
    const profileOf = (id) => { const p = state.profiles.find((x) => x.id === String(id)); if (!p) throw httpError(404, 'No such profile.'); return p; };
    const need = () => { if (!fileRead) throw httpError(403, 'This module was not granted "fileRead".'); return fileRead; };
    const fsErr = (e) => { if (e && e.status) throw e; throw httpError(502, 'The folder could not be read: ' + String(e && e.message ? e.message : e).slice(0, 120)); };

    const snapPath = (profileId, id) => { if (!ID.test(id)) throw httpError(400, 'Bad snapshot id.'); return path.join(snapDir, profileId, id); };
    function snapshotsOf(profileId) {
        const dir = path.join(snapDir, profileId); let names = [];
        try { names = fs.readdirSync(dir).filter((n) => ID.test(n)); } catch (e) { return []; }
        const out = [];
        for (const n of names) { try { const m = JSON.parse(fs.readFileSync(path.join(dir, n, 'manifest.json'), 'utf8')); out.push({ id: n, takenAt: m.takenAt, fileCount: m.files.length, totalBytes: m.totalBytes, sealed: m.sealed === true, note: m.note || '' }); } catch (e) { out.push({ id: n, damaged: true }); } }
        return out.sort((a, b) => (b.takenAt || 0) - (a.takenAt || 0));
    }
    function loadSnapshot(profileId, id, pass) {
        const dir = snapPath(profileId, id);
        let manifest; try { manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')); } catch (e) { throw httpError(404, 'No such snapshot (or its manifest is damaged).'); }
        let blob;
        if (manifest.sealed) { if (typeof pass !== 'string' || !pass) throw httpError(400, 'This snapshot is sealed: give the passphrase.'); try { blob = seal.open(fs.readFileSync(path.join(dir, 'data.sealed.json'), 'utf8'), pass); } catch (e) { throw httpError(400, e.message); } }
        else { try { blob = fs.readFileSync(path.join(dir, 'data.bin')); } catch (e) { throw httpError(404, 'The data of this snapshot is missing.'); } }
        return { manifest, blob, dir };
    }
    const rmTree = (dir) => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* leave it */ } };

    const notes = ['Only the folders you shared with modules can be read (vsa-idle file-root add). They are read, never changed.', 'Snapshots and the restore folder are inside this module\'s own data folder. Restoring does NOT write into the game folder: you copy the files back yourself, after reading the plan.', 'A passphrase you type seals a snapshot; it is not stored, and a lost passphrase cannot be recovered. Nothing is synchronised to any cloud.'];

    async function handle({ method, route, body }) {
        const input = isObj(body) ? body : {};
        if (JSON.stringify(input).length > MAX_BODY) throw httpError(413, 'Too much data.');
        load();
        if (route === 'state' && method === 'GET') {
            return { damaged, roots: await roots(), systems: S.SYSTEMS, profiles: state.profiles.map((p) => Object.assign({}, p, { snapshots: snapshotsOf(p.id) })), limits: { profiles: S.MAX_PROFILES, snapshotsPerProfile: S.MAX_SNAPSHOTS_PER_PROFILE, files: S.MAX_FILES, totalMB: S.MAX_TOTAL_BYTES / 1048576, fileMB: S.MAX_FILE_BYTES / 1048576 }, notes };
        }
        if (method !== 'POST') throw httpError(405, 'Use POST.');

        if (route === 'profile') return wrap(async () => {
            const existing = input.id ? profileOf(input.id) : null;
            if (!existing && state.profiles.length >= S.MAX_PROFILES) throw httpError(400, 'At most ' + S.MAX_PROFILES + ' profiles.');
            const c = S.cleanProfile(input, existing, now(), await roots());
            if (existing) { c.id = existing.id; state.profiles[state.profiles.indexOf(existing)] = c; } else { c.id = 'p' + state.nextId++; state.profiles.push(c); }
            save(); return { profile: c };
        });
        if (route === 'profile/delete') {
            const p = profileOf(input.id);
            if (input.confirm !== true) throw httpError(400, 'Deleting a profile also deletes its snapshots. Send "confirm": true.');
            rmTree(path.join(snapDir, p.id)); state.profiles.splice(state.profiles.indexOf(p), 1); save(); return { ok: true };
        }
        if (route === 'preview') return wrap(async () => {
            const p = profileOf(input.id); const f = need();
            let w; try { w = await walk.walk(f, p.root, p.path, { maxFiles: S.MAX_FILES, maxBytes: S.MAX_TOTAL_BYTES }); } catch (e) { fsErr(e); }
            return { files: w.files, dirs: w.dirs, truncated: w.truncated, skipped: w.skipped, totalBytes: w.bytes, note: 'Read only. Nothing was copied.' };
        });
        if (route === 'snapshot') return wrap(async () => {
            const p = profileOf(input.id); const f = need();
            if (input.passphrase !== undefined && input.passphrase !== '') { if (typeof input.passphrase !== 'string' || input.passphrase.length < seal.MIN_PASS) throw httpError(400, 'The passphrase needs at least ' + seal.MIN_PASS + ' characters.'); }
            let w; try { w = await walk.walk(f, p.root, p.path, { maxFiles: S.MAX_FILES, maxBytes: S.MAX_TOTAL_BYTES }); } catch (e) { fsErr(e); }
            if (w.truncated) throw httpError(400, 'The folder is too large for a snapshot (' + w.truncated + ' limit). Choose a smaller folder.');
            const files = [];
            for (const e of w.files) {
                if (e.size !== null && e.size > S.MAX_FILE_BYTES) throw httpError(400, 'A file is larger than ' + S.MAX_FILE_BYTES / 1048576 + ' MB: ' + e.path);
                let data; try { data = await walk.readFile(f, p.root, walk.join(p.path, e.path.slice(p.path ? p.path.length + 1 : 0)), e.size); } catch (err) { fsErr(err); }
                files.push({ path: p.path ? e.path.slice(p.path.length + 1) : e.path, size: data.length, mtimeMs: e.mtimeMs, data });
            }
            const { manifest, blob } = S.pack(files);
            const sealed = typeof input.passphrase === 'string' && input.passphrase !== '';
            const id = 's' + now().toString(36) + crypto.randomBytes(3).toString('hex');
            const final = snapPath(p.id, id); const tmp = final + '.tmp-' + process.pid;
            fs.mkdirSync(tmp, { recursive: true, mode: 0o700 });
            try {
                fs.writeFileSync(path.join(tmp, sealed ? 'data.sealed.json' : 'data.bin'), sealed ? seal.seal(blob, input.passphrase) : blob, { mode: 0o600 });
                fs.writeFileSync(path.join(tmp, 'manifest.json'), JSON.stringify(Object.assign({ v: 1, takenAt: now(), profileId: p.id, root: p.root, path: p.path, sealed, note: plainNote(input.note) }, manifest)), { mode: 0o600 });
                fs.renameSync(tmp, final);
            } catch (e) { rmTree(tmp); throw e; }
            const all = snapshotsOf(p.id); const pruned = [];
            for (const old of all.slice(S.MAX_SNAPSHOTS_PER_PROFILE)) { rmTree(snapPath(p.id, old.id)); pruned.push(old.id); }
            return { snapshot: { id, takenAt: now(), fileCount: files.length, totalBytes: manifest.totalBytes, sealed }, pruned, note: 'Copied ' + files.length + ' file(s). The folder was only read.' };
        });
        if (route === 'verify') return wrap(async () => {
            const p = profileOf(input.id); const s = loadSnapshot(p.id, String(input.snapshot), input.passphrase);
            return Object.assign({ id: input.snapshot }, S.verify(s.manifest, s.blob));
        });
        if (route === 'plan') return wrap(async () => {
            const p = profileOf(input.id); const f = need(); const s = loadSnapshot(p.id, String(input.snapshot), input.passphrase);
            const ok = S.verify(s.manifest, s.blob); if (!ok.ok) throw httpError(400, 'The snapshot does not match its checksums: ' + ok.problems[0]);
            let w; try { w = await walk.walk(f, p.root, p.path, { maxFiles: S.MAX_FILES * 2, maxBytes: Number.MAX_SAFE_INTEGER }); } catch (e) { fsErr(e); }
            const current = w.files.map((e) => ({ path: p.path ? e.path.slice(p.path.length + 1) : e.path, size: e.size, mtimeMs: e.mtimeMs }));
            return Object.assign({ truncated: w.truncated, note: 'A plan only. Nothing was written. A file on disk that is newer than the snapshot is a conflict.' }, S.plan(s.manifest, current, s.manifest.takenAt));
        });
        if (route === 'restore') return wrap(async () => {
            const p = profileOf(input.id); const s = loadSnapshot(p.id, String(input.snapshot), input.passphrase);
            const ok = S.verify(s.manifest, s.blob); if (!ok.ok) throw httpError(400, 'The snapshot does not match its checksums: ' + ok.problems[0]);
            if (input.confirm !== true) throw httpError(400, 'Send "confirm": true. This writes the files into this module\'s own restore folder (not into the game folder).');
            let conflicts = 0;
            if (fileRead) { try { const w = await walk.walk(fileRead, p.root, p.path, { maxFiles: S.MAX_FILES * 2, maxBytes: Number.MAX_SAFE_INTEGER }); conflicts = S.plan(s.manifest, w.files.map((e) => ({ path: p.path ? e.path.slice(p.path.length + 1) : e.path, size: e.size, mtimeMs: e.mtimeMs })), s.manifest.takenAt).conflicts; } catch (e) { /* the plan is a help, not a gate */ } }
            if (conflicts > 0 && input.acknowledgeConflicts !== true) throw httpError(409, conflicts + ' file(s) on disk are newer than this snapshot. Read the plan, then send "acknowledgeConflicts": true to write the snapshot copies to the restore folder.');
            const target = path.join(restoreDir, input.snapshot + '-' + now().toString(36));
            if (fs.existsSync(target)) throw httpError(409, 'That restore folder already exists.');
            const resolvedBase = path.resolve(restoreDir);
            for (const f of s.manifest.files) {
                const dest = path.resolve(target, ...f.path.split('/'));
                if (!dest.startsWith(path.resolve(target) + path.sep) || !path.resolve(target).startsWith(resolvedBase + path.sep)) throw httpError(400, 'A file path leaves the restore folder.');
                fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
                fs.writeFileSync(dest, s.blob.subarray(f.offset, f.offset + f.size), { mode: 0o600, flag: 'wx' });
                if (Number.isFinite(f.mtimeMs)) { try { fs.utimesSync(dest, new Date(), new Date(f.mtimeMs)); } catch (e) { /* the date is a help */ } }
            }
            return { restoredTo: 'restore/' + path.basename(target), files: s.manifest.files.length, conflicts, note: 'Written into this module\'s own folder only. Copy what you want back to the game folder yourself; nothing in the game folder was touched.' };
        });
        if (route === 'snapshot/delete') {
            const p = profileOf(input.id); if (input.confirm !== true) throw httpError(400, 'Send "confirm": true to delete this snapshot.');
            const dir = snapPath(p.id, String(input.snapshot)); if (!fs.existsSync(dir)) throw httpError(404, 'No such snapshot.'); rmTree(dir); return { ok: true };
        }
        if (route === 'manifest') { const p = profileOf(input.id); const s = loadSnapshot(p.id, String(input.snapshot), input.passphrase); return { manifest: s.manifest }; }
        throw httpError(404, 'Unknown route.');
    }
    const plainNote = (v) => String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').slice(0, 120);
    return { handle, stop() {} };
}

module.exports = { create };
