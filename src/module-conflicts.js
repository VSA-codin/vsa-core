/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Module Conflict Detector (spec 12.40): looks at the manifests of the modules (bundled and installed) together and reports what can collide.
// It reads module.json only; it does not run anything. What the program cannot see (what a module's code does at run time) is not reported:
// the sandbox and the capability checks are what limit that, not this list.
// Codes: duplicate-id, needs-against-policy, shared-write-path, reads-another-module, competing-sessions, shared-network-budget, port-in-manifest.

const { KNOWN_NEEDS, SECRET_NEEDS } = require('./module-scan');
const GONE = ['tokens', 'guard'];

function detect(manifests, { builtin = () => false } = {}) {
    const out = [];
    const add = (level, code, ids, message) => out.push({ level, code, modules: ids, message });
    const seen = new Map();
    for (const m of manifests) { if (seen.has(m.id)) add('block', 'duplicate-id', [m.id], 'two modules use the id "' + m.id + '"'); seen.set(m.id, m); }
    for (const m of manifests) {
        for (const n of m.needs || []) {
            if (GONE.includes(n)) add('block', 'needs-against-policy', [m.id], 'needs "' + n + '", which Core removed: raw tokens and Guard secrets never leave the program');
            else if (SECRET_NEEDS.includes(n) && !builtin(m.id)) add('block', 'needs-against-policy', [m.id], 'needs "' + n + '", which only the built-in 2FA page may have');
            else if (!KNOWN_NEEDS.includes(n)) add('block', 'needs-against-policy', [m.id], 'needs "' + n + '", which does not exist');
        }
        if (m.port !== undefined || m.listen !== undefined || (m.sandbox && (m.sandbox.port !== undefined || m.sandbox.listen !== undefined))) add('block', 'port-in-manifest', [m.id], 'asks for a port: modules cannot open ports (their only channel is the program\'s message channel)');
    }
    const writes = new Map();
    for (const m of manifests) for (const w of (m.sandbox && Array.isArray(m.sandbox.write) ? m.sandbox.write : [])) {
        const key = String(w).replace(/\/+$/, '');
        if (!writes.has(key)) writes.set(key, []); writes.get(key).push(m.id);
    }
    for (const [p, ids] of writes) if (ids.length > 1) add('block', 'shared-write-path', ids, 'more than one module writes to "' + p + '"');
    for (const m of manifests) for (const r of (m.sandbox && Array.isArray(m.sandbox.read) ? m.sandbox.read : [])) {
        const hit = manifests.find((o) => o.id !== m.id && new RegExp('(^|/)' + o.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(/|$)').test(String(r)));
        if (hit) add('warn', 'reads-another-module', [m.id, hit.id], '"' + m.id + '" may read the files of "' + hit.id + '"');
    }
    const withNeed = (n) => manifests.filter((m) => (m.needs || []).includes(n)).map((m) => m.id);
    const s = withNeed('sessions'); if (s.length > 1) add('warn', 'competing-sessions', s, 'these modules can all ask the program to renew web sessions of the same accounts');
    const net = withNeed('network'); if (net.length > 1) add('info', 'shared-network-budget', net, 'these modules share one network broker: its spacing, cache and pauses after HTTP 429 apply to all of them together');
    const order = { block: 0, warn: 1, info: 2 };
    return out.sort((a, b) => order[a.level] - order[b.level] || a.code.localeCompare(b.code));
}

module.exports = { detect };
