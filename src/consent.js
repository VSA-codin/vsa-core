/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Module consent receipts (spec 12.3): for every approval of a module version, one local record of exactly what was approved, by whom and when.
//
// A receipt names the module, its version and the hash of the exact files, the capabilities it asks for and the ones granted, the hosts it declared,
// what its manifest says about its author and its data, the version of this program, the safety check's verdict and the local user who approved.
// Receipts form a chain (each holds the hash of the one before), so a changed or removed receipt in the middle is detected by `verify`.
//
// What this is NOT: proof of who approved (the name is the operating system user that ran the command), proof against someone who can rewrite
// the whole file (they can rebuild the chain; cutting receipts off the END cannot be detected either), or a judgment of the module's code.
// A hash or a receipt never says a module is safe.

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const FILE = 'module-consents.jsonl';
const MAX_BYTES = 2 * 1024 * 1024;
const ZERO = '0'.repeat(64);

const text = (v, n) => (typeof v === 'string' ? v.slice(0, n) : null);
const list = (v, n, m) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, m).map((x) => x.slice(0, n)) : []);

function canonical(value) {
    if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
    if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map((k) => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
    return JSON.stringify(value === undefined ? null : value);
}
const digest = (body) => crypto.createHash('sha256').update(canonical(body)).digest('hex');

function createConsentLog({ dir, coreVersion = null, now = () => new Date(), user = () => { try { return os.userInfo().username; } catch (err) { return null; } } }) {
    const file = path.join(dir, FILE);

    function readAll() {
        let raw;
        try { raw = fs.readFileSync(file, 'utf8'); } catch (err) { return { entries: [], damaged: false }; }
        const entries = [];
        let damaged = false;
        for (const line of raw.split('\n')) {
            if (!line.trim()) continue;
            try { const e = JSON.parse(line); if (e && typeof e === 'object') entries.push(e); else damaged = true; } catch (err) { damaged = true; }
        }
        return { entries, damaged };
    }

    // The part of module.json that a receipt keeps (declared by the module, not checked by the program).
    function declared(manifest) {
        const m = manifest && typeof manifest === 'object' ? manifest : {};
        const p = m.privacy && typeof m.privacy === 'object' ? m.privacy : null;
        return {
            author: text(m.author, 80),
            license: text(m.license, 40),
            homepage: text(m.homepage, 200),
            privacy: p ? { reads: list(p.reads, 60, 12), sends: list(p.sends, 60, 12), stores: list(p.stores, 60, 12), policy: text(p.policy, 300) } : null
        };
    }

    // kind: 'add' | 'approve' | 'regrant'. source: where the files came from (a folder path shown as given by the owner, or null).
    function record({ id, report, manifest = null, granted = [], kind = 'approve', source = null, via = 'cli' }) {
        if (!report || !report.hash) throw new Error('A receipt needs the scan report of the exact files.');
        const { entries } = readAll();
        const last = entries.length ? entries[entries.length - 1] : null;
        const body = {
            v: 1, seq: last && Number.isInteger(last.seq) ? last.seq + 1 : 1, at: now().toISOString(), kind,
            module: { id, title: text(report.title, 40), version: text(report.version, 20), hash: report.hash, files: report.files || 0 },
            source: text(source, 300),
            signature: null, // no signature or attestation exists for added modules: nothing is claimed
            capabilities: { asked: list(report.needs, 30, 10), granted: list(granted, 30, 10) },
            network: { hosts: list(report.network, 80, 8) },
            declared: declared(manifest),
            safetyCheck: { verdict: text(report.verdict, 20), scanner: Number.isInteger(report.scanner) ? report.scanner : null, note: 'a pattern check, not a proof' },
            core: coreVersion, approvedBy: { osUser: text(user(), 60), via },
            prev: last && typeof last.hash === 'string' ? last.hash : ZERO
        };
        const entry = Object.assign({}, body, { hash: digest(body) });
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        const size = (() => { try { return fs.statSync(file).size; } catch (err) { return 0; } })();
        if (size > MAX_BYTES) throw new Error('The consent log is larger than ' + MAX_BYTES + ' bytes; archive module-consents.jsonl and start a new one.');
        fs.appendFileSync(file, JSON.stringify(entry) + '\n', { mode: 0o600 });
        return entry;
    }

    // { ok, count, problems[] }: checks every hash and every link. Says nothing about entries cut off at the end.
    function verify() {
        const { entries, damaged } = readAll();
        const problems = [];
        if (damaged) problems.push('a line of the file is not valid JSON');
        let prev = ZERO;
        entries.forEach((e, i) => {
            const { hash, ...body } = e;
            if (typeof hash !== 'string' || digest(body) !== hash) problems.push('entry ' + (i + 1) + ' was changed (its hash does not match)');
            if (e.prev !== prev) problems.push('entry ' + (i + 1) + ' does not follow the one before it (an entry was removed, added or reordered)');
            if (e.seq !== i + 1) problems.push('entry ' + (i + 1) + ' has number ' + e.seq);
            prev = typeof hash === 'string' ? hash : prev;
        });
        return { ok: problems.length === 0, count: entries.length, problems: problems.slice(0, 20) };
    }

    function list_(id = null) { return readAll().entries.filter((e) => !id || (e.module && e.module.id === id)); }
    const latest = (id) => { const all = list_(id); return all.length ? all[all.length - 1] : null; };

    // What differs between the last receipt and the module as it is now (the reasons a new approval is needed).
    function changes(id, report, granted = []) {
        const last = latest(id);
        if (!last) return ['no receipt exists'];
        const out = [];
        if (last.module.hash !== report.hash) out.push('the files changed');
        const had = new Set(last.capabilities.granted);
        const wider = list(granted, 30, 10).filter((g) => !had.has(g));
        if (wider.length) out.push('wider permissions: ' + wider.join(', '));
        const hosts = new Set(last.network.hosts);
        const newHosts = list(report.network, 80, 8).filter((h) => !hosts.has(h));
        if (newHosts.length) out.push('new hosts: ' + newHosts.join(', '));
        return out;
    }

    return { record, verify, list: list_, latest, changes, file };
}

module.exports = { createConsentLog, canonical, FILE };
