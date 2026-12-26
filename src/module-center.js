/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// What the Modules page and `vsa-idle module list` show: every module the program knows (the ones that ship with it and the ones
// you added), whether it is switched on, whether it is running, what the safety check found, and what it may do.
// Switching on or off here only edits "modules" in config.json (a restart applies it); code is never added from the panel.

const fs = require('fs');
const path = require('path');
const bundled = require('./bundled-modules');
const { scanModule, summarize } = require('./module-scan');

const CACHE_MS = 60 * 1000;

function createModuleCenter({ configFile, store, getLoaded, log = { info() {} }, now = () => Date.now() }) {
    const cache = new Map(); // folder -> { at, report }

    function scan(dir, trust) {
        const hit = cache.get(dir);
        if (hit && now() - hit.at < CACHE_MS && hit.trust === trust) return hit.report;
        const report = scanModule(dir, { trust });
        cache.set(dir, { at: now(), report, trust });
        return report;
    }

    const listed = () => {
        const raw = bundled.readRaw(configFile);
        return Array.isArray(raw.modules) ? raw.modules.filter((m) => m && typeof m.path === 'string') : [];
    };
    const entryFor = (folder) => listed().find((m) => bundled.same(m.path, folder)) || null;

    function describe() {
        const loaded = getLoaded();
        const running = new Set(loaded.modules.map((m) => m.id));
        const problems = loaded.problems || [];
        const out = [];

        const push = (info) => {
            const report = info.report;
            const sum = summarize(report);
            const id = report.id || info.key;
            const entry = info.folder ? entryFor(info.folder) : null;
            const enabled = info.source === 'built-in' ? running.has(id) : Boolean(entry);
            const approved = info.source === 'added' ? store.check(id, report) === null : null;
            out.push({
                key: info.key, id, title: report.title || id, version: report.version || '', source: info.source,
                enabled, running: running.has(id),
                restartNeeded: info.source !== 'built-in' && enabled !== running.has(id),
                needs: report.needs, granted: info.source === 'built-in' ? report.needs : (entry && Array.isArray(entry.grant) ? entry.grant : (info.source === 'bundled' && entry ? report.needs : [])),
                network: report.network, verdict: sum.verdict, blocks: sum.blocks, warnings: sum.warnings,
                approved, files: report.files, hash: report.hash ? report.hash.slice(0, 16) : null,
                findings: report.findings.filter((f) => f.level !== 'info' || f.code === 'network-open').slice(0, 14),
                problem: problems.find((p) => p.includes('"' + path.basename(info.folder || id) + '"')) || null
            });
        };

        for (const name of bundled.names()) {
            const folder = bundled.folderOf(name);
            const builtin = bundled.BUILTIN.includes(name);
            push({ key: name, folder, source: builtin ? 'built-in' : 'bundled', report: scan(folder, builtin ? 'builtin' : 'bundled') });
        }
        for (const id of store.installedIds()) {
            const folder = store.installedPath(id);
            push({ key: id, folder, source: 'added', report: scan(folder, 'none') });
        }
        return out;
    }

    function snapshot() {
        const modules = describe();
        return { modules, limit: require('./module-limits').MAX_MODULES, enabledCount: modules.filter((m) => m.source !== 'built-in' && m.enabled).length };
    }

    // enable / disable one module that is listed on the page. Refuses a module with a BLOCK finding or (added modules) without approval.
    function set(key, enabled) {
        const found = describe().find((m) => m.key === key);
        if (!found) throw new Error('No such module.');
        if (found.source === 'built-in') throw new Error('The 2FA page is part of the program. Switch it off with "twofa": { "enabled": false } in config.json.');
        if (enabled) {
            if (found.verdict === 'blocked') throw new Error('The safety check found a problem, so this module cannot be switched on.');
            if (found.source === 'added' && !found.approved) throw new Error('This module is not approved with its current files. On the machine: vsa-idle module approve ' + key);
        }
        if (found.source === 'bundled') bundled.setBundled(configFile, key, enabled);
        else {
            const a = store.approval(key);
            store.setListed(configFile, store.installedPath(key), enabled, enabled ? (a && a.grant ? a.grant : []) : undefined);
        }
        cache.clear();
        log.info('module ' + key + ' switched ' + (enabled ? 'on' : 'off') + ' from the panel (a restart applies it)');
        return snapshot();
    }

    return { describe, snapshot, set, scan };
}

module.exports = { createModuleCenter };
