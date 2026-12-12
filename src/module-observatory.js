/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Module Observatory (spec 21.6): one read-only view of what the program KNOWS about each module, with the gaps stated.
//
// Known and shown: version, hash, source, running or not, needs and granted capabilities, declared network hosts, the verdict of the static
// check, whether the files are approved, the history of changes to its manifest (kept in module-manifest-history.json), crashes and permission
// withdrawals since this start (from the local event bus), and when the program started.
// NOT measured, and shown as "not measured" instead of a number: CPU and memory of a module process, restarts before this start, connections
// the module actually made, the time of the last consent. The static check is an aid for reading the files; it is not a proof of safety.

const path = require('path');
const fs = require('fs');
const { writeAtomic } = require('./atomic-write');

const FILE = 'module-manifest-history.json';
const MAX_MODULES = 60;
const MAX_CHANGES = 20;
const NOT_MEASURED = Object.freeze(['cpu', 'memory', 'restartsBeforeThisStart', 'connectionsActuallyMade', 'lastConsentTime']);
const ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 16).map((x) => x.slice(0, 32)) : []);
const hosts = (n) => (n && Array.isArray(n.hosts) ? n.hosts.filter((x) => typeof x === 'string').slice(0, 16).map((x) => x.slice(0, 80)) : []);

// the facts that count as a change of the manifest
const factsOf = (m) => ({ version: String(m.version || '').slice(0, 24), hash: m.hash ? String(m.hash).slice(0, 16) : null, needs: list(m.needs), granted: list(m.granted), hosts: hosts(m.network) });
const sameFacts = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function createObservatory({ dir = null, now = Date.now, startedAt = now() } = {}) {
    const file = dir ? path.join(dir, FILE) : null;
    let history = null; let damaged = false;
    const runtime = new Map();            // id -> { crashes, lastCrashAt, revoked: [{ capability, at }] }
    const rt = (id) => { if (!runtime.has(id)) runtime.set(id, { crashes: 0, lastCrashAt: null, revoked: [] }); return runtime.get(id); };

    function load() {
        if (history) return history;
        history = Object.create(null);
        if (!file) return history;
        let raw; try { raw = fs.readFileSync(file, 'utf8'); } catch (e) { return history; }
        try {
            const v = JSON.parse(raw);
            const mods = v && typeof v.modules === 'object' && v.modules ? v.modules : {};
            for (const id of Object.keys(mods).slice(0, MAX_MODULES)) {
                if (!ID_RE.test(id) || !Array.isArray(mods[id])) { damaged = true; continue; }
                history[id] = mods[id].slice(-MAX_CHANGES).filter((e) => e && Number.isFinite(e.t) && e.facts && typeof e.facts === 'object').map((e) => ({ t: e.t, facts: { version: String(e.facts.version || '').slice(0, 24), hash: typeof e.facts.hash === 'string' ? e.facts.hash.slice(0, 16) : null, needs: list(e.facts.needs), granted: list(e.facts.granted), hosts: list(e.facts.hosts) }, what: Array.isArray(e.what) ? e.what.filter((x) => typeof x === 'string').slice(0, 6).map((x) => x.slice(0, 20)) : [] }));
            }
        } catch (e) { damaged = true; }
        return history;
    }
    const save = () => { if (file) writeAtomic(file, JSON.stringify({ version: 1, modules: history }) + '\n'); };

    // modules: the rows of module-center describe(). Appends an entry for a module that is new or whose facts changed since the last entry.
    function record(modules) {
        const h = load(); let changed = false;
        for (const m of modules.slice(0, MAX_MODULES)) {
            if (typeof m.id !== 'string' || !ID_RE.test(m.id)) continue;
            const facts = factsOf(m);
            const list2 = h[m.id] || (h[m.id] = []);
            const last = list2.length ? list2[list2.length - 1] : null;
            if (last && sameFacts(last.facts, facts)) continue;
            const what = !last ? ['first-seen'] : Object.keys(facts).filter((k) => JSON.stringify(last.facts[k]) !== JSON.stringify(facts[k]));
            list2.push({ t: now(), facts, what });
            if (list2.length > MAX_CHANGES) list2.splice(0, list2.length - MAX_CHANGES);
            changed = true;
        }
        if (changed) save();
        return changed;
    }

    // event bus -> counters (module.crashed, module.permission.revoked); events of any other type are ignored
    function onEvent(e) {
        if (!e || !e.data || typeof e.data.moduleId !== 'string' || !ID_RE.test(e.data.moduleId)) return;
        if (e.type === 'module.crashed') { const r = rt(e.data.moduleId); r.crashes++; r.lastCrashAt = now(); }
        else if (e.type === 'module.permission.revoked' && typeof e.data.capability === 'string') { const r = rt(e.data.moduleId); r.revoked.push({ capability: e.data.capability.slice(0, 32), at: now() }); if (r.revoked.length > 10) r.revoked.shift(); }
    }

    // metrics: Map id -> { rssBytes, cpuSeconds, processes } | null (sampled by the module host; Linux only)
    function view(modules, metrics = new Map()) {
        const h = load();
        return {
            startedAt, notMeasured: metrics.size ? NOT_MEASURED.filter((k) => k !== 'cpu' && k !== 'memory') : NOT_MEASURED, damaged,
            note: 'The static check reads the files; it is not a proof that a module is safe. "Not measured" means the program does not collect it, not that it is zero.',
            modules: modules.map((m) => {
                const r = typeof m.id === 'string' && runtime.has(m.id) ? runtime.get(m.id) : { crashes: 0, lastCrashAt: null, revoked: [] };
                const changes = (ID_RE.test(String(m.id)) && h[m.id]) || [];
                return {
                    id: m.id, title: m.title, version: m.version, source: m.source, enabled: m.enabled, running: m.running, restartNeeded: m.restartNeeded,
                    hash: m.hash || null, approved: m.approved, verdict: m.verdict, blocks: m.blocks, warnings: m.warnings,
                    needs: list(m.needs), granted: list(m.granted), declaredHosts: hosts(m.network),
                    isolation: m.source === 'built-in' ? 'in the main process (part of the program)' : 'own process under the Node permission model' + ' (the system sandbox shows in the log at start)',
                    sinceStart: { crashes: r.crashes, lastCrashAt: r.lastCrashAt, permissionsWithdrawn: r.revoked },
                    cpu: metrics.get(m.id) ? { seconds: metrics.get(m.id).cpuSeconds, basis: 'CPU time of the process since it started' } : null,
                    memory: metrics.get(m.id) ? { rssBytes: metrics.get(m.id).rssBytes, processes: metrics.get(m.id).processes, limitMb: 256, basis: 'resident memory now; the process is capped by a 256 MB heap limit' } : null,
                    manifestHistory: changes.slice(-MAX_CHANGES).map((e) => ({ t: e.t, what: e.what, version: e.facts.version })).reverse()
                };
            })
        };
    }

    return { record, onEvent, view };
}

function attachToEventBus(obs, bus) { return bus.subscribe(['module.crashed', 'module.permission.revoked'], (e) => obs.onEvent(e)); }

module.exports = { createObservatory, attachToEventBus, FILE, NOT_MEASURED };
