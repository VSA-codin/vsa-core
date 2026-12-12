/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Game Storage Manager (spec 22.14): sizes of the library folders you shared with modules (capability fileRead, read only) and the free space of the
// volume of the program's data folder (capability resourceRead; the free space of another disk is not known and is not guessed). It keeps a local history
// of scans. It has no function that deletes, moves or changes a file.

const path = require('path');
const { readJson, writeJson, createJsonl } = require('../_shared/store');
const walk = require('../_shared/filewalk');
const S = require('./storage');

const httpError = (status, message) => Object.assign(new Error(message), { status });
const MAX_BODY = 5000;
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

function create({ moduleData = null, fileRead = null, resourceRead = null, deps = {} } = {}) {
    if (!moduleData) throw new Error('this module needs its data folder (manifest "sandbox": { "data": true }).');
    const now = deps.now || Date.now;
    const file = path.join(moduleData, 'settings.json');
    const history = createJsonl(path.join(moduleData, 'scans.jsonl'), { maxBytes: 2 * 1024 * 1024, retentionMs: 2 * 365 * S.DAY, now });
    let settings = { staleDays: 180, minCandidateMB: 50 };
    const r0 = readJson(file, {}); if (isObj(r0.value)) { try { settings = S.cleanSettings(r0.value, settings); } catch (e) { /* defaults */ } }
    let last = new Map(); // key -> latest summary (this run)
    const key = (root, rel) => root + '/' + rel;
    const notes = ['Read only: this module has no function that deletes, moves or changes a file. The list of "not modified for a long time" files is a proposal to look at.', 'Free space is shown only for the volume of the program\'s data folder. The free space of the disk of a library folder is not known here.', 'Files whose names look like keys, tokens or vault files are counted, never named.'];

    async function handle({ method, route, body }) {
        const input = isObj(body) ? body : {};
        if (JSON.stringify(input).length > MAX_BODY) throw httpError(413, 'Too much data.');
        if (route === 'state' && method === 'GET') {
            let roots = []; try { roots = fileRead ? await fileRead.roots() : []; } catch (e) { roots = []; }
            let disk = null; try { const snap = resourceRead ? await resourceRead.snapshot() : null; disk = snap && snap.disk ? { totalBytes: snap.disk.totalBytes, freeBytes: snap.disk.freeBytes, volume: 'the volume of the program\'s data folder' } : null; } catch (e) { disk = null; }
            return { roots, settings, disk, scans: [...last.entries()].map(([k, v]) => ({ key: k, summary: v })), notes };
        }
        if (method !== 'POST') throw httpError(405, 'Use POST.');
        if (route === 'settings') { try { settings = S.cleanSettings(input.settings, settings); } catch (e) { throw httpError(400, e.message); } writeJson(file, settings); return { settings }; }
        if (route === 'scan') {
            if (!fileRead) throw httpError(403, 'This module was not granted "fileRead".');
            const root = String(input.root || ''); const rel = walk.safeRel(String(input.path || ''));
            if (rel === null) throw httpError(400, 'The path must be inside the shared folder: no "..", no drive letters, no backslashes.');
            let roots = []; try { roots = await fileRead.roots(); } catch (e) { roots = []; }
            if (!roots.includes(root)) throw httpError(400, '"' + root.slice(0, 32) + '" is not a folder shared with modules. Shared: ' + (roots.join(', ') || 'none') + '.');
            let w; try { w = await walk.walk(fileRead, root, rel, { maxDepth: 8, maxFiles: 20000, maxBytes: Number.MAX_SAFE_INTEGER, maxDirs: 3000 }); } catch (e) { throw (e && e.status ? e : httpError(502, 'The folder could not be read: ' + String(e && e.message).slice(0, 120))); }
            const files = w.files.map((f) => Object.assign({}, f, { path: rel ? f.path.slice(rel.length + 1) : f.path }));
            const summary = S.summarize(files, { now: now(), staleDays: settings.staleDays, minCandidateBytes: settings.minCandidateMB * 1048576, complete: !w.truncated });
            summary.truncated = w.truncated; summary.dirs = w.dirs; summary.skippedNames = w.skipped; summary.scannedAt = now();
            const k = key(root, rel);
            const prev = history.readAll().records.filter((r) => r.key === k && r.complete).pop() || null;
            const growth = S.growth(prev ? { complete: prev.complete, children: prev.children, totalBytes: prev.totalBytes } : null, summary);
            history.append({ t: now(), key: k, complete: summary.complete, totalBytes: summary.totalBytes, files: summary.files, children: summary.children.slice(0, 40).map((c) => ({ name: c.name, bytes: c.bytes })) });
            last.set(k, summary);
            return { key: k, summary, growth, previousAt: prev ? prev.t : null };
        }
        if (route === 'history') {
            const { records, skipped } = history.readAll();
            return { entries: records.filter((r) => !input.key || r.key === input.key).slice(-200).map((r) => ({ t: r.t, key: r.key, complete: r.complete, totalBytes: r.totalBytes, files: r.files })), skipped, note: 'Totals of past scans. A scan cut short by a limit is marked incomplete and is not compared with others.' };
        }
        if (route === 'report') {
            const k = String(input.key || ''); const s = last.get(k); if (!s) throw httpError(404, 'Scan this folder first.');
            const text = JSON.stringify({ app: 'VSA Core Game Storage Manager', scannedAt: new Date(s.scannedAt).toISOString(), folder: k, complete: s.complete, totalBytes: s.totalBytes, totalIsAtLeast: s.totalIsAtLeast, files: s.files, children: s.children, extensions: s.extensions, largest: s.largest, candidates: s.candidates, hiddenSecrets: { files: s.hiddenSecrets.files, bytes: s.hiddenSecrets.bytes }, note: 'Read only. Nothing was deleted or changed. Local paths of your computer are not included: only paths inside the scanned folder.' }, null, 2) + '\n';
            return { format: 'json', text };
        }
        throw httpError(404, 'Unknown route.');
    }
    return { handle, stop() {} };
}

module.exports = { create };
