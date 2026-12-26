#!/usr/bin/env node
/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Release gate for "npm audit": a high or critical advisory stops the release, unless it is listed in audit-allowlist.json
// with a reason, the person who reviewed it, and an expiry date. An expired entry stops the release again, so a finding
// cannot be waved through forever. Moderate and low findings are printed, not blocking.
//
//   node scripts/audit-gate.js                  runs "npm audit --omit=dev --json" and judges it
//   node scripts/audit-gate.js --file audit.json    judges a saved report (also what the tests do)
//   node scripts/audit-gate.js --warn-only      prints the verdict but always exits 0 (the deploy script uses this)
//
// Exit codes: 0 pass, 1 blocked, 2 the report or the allowlist could not be read (never a silent pass).

const fs = require('fs');
const path = require('path');

const BLOCKING = new Set(['high', 'critical']);
const ALLOWLIST_FILE = path.join(__dirname, '..', 'audit-allowlist.json');
const MAX_ALLOW_DAYS = 120;

// Collects every advisory object of an "npm audit --json" report (the objects inside the "via" lists).
function advisoriesOf(report) {
    if (!report || typeof report !== 'object' || !report.vulnerabilities || typeof report.vulnerabilities !== 'object') {
        throw new Error('This is not an npm audit report (no "vulnerabilities").');
    }
    const found = new Map();
    for (const [name, vuln] of Object.entries(report.vulnerabilities)) {
        for (const via of Array.isArray(vuln.via) ? vuln.via : []) {
            if (via && typeof via === 'object' && typeof via.url === 'string') {
                const id = (via.url.match(/(GHSA-[a-z0-9-]+)/i) || [])[1] || via.url;
                found.set(id.toUpperCase(), { id: id.toUpperCase(), package: via.name || name, severity: String(via.severity || 'unknown').toLowerCase(), title: String(via.title || '') });
            }
        }
    }
    return [...found.values()];
}

function checkAllowlist(list, now) {
    if (!list || !Array.isArray(list.allow)) throw new Error('audit-allowlist.json needs an "allow" list.');
    return list.allow.map((entry, i) => {
        const where = 'audit-allowlist.json entry ' + (i + 1);
        if (!entry || typeof entry.id !== 'string' || !/^GHSA-[a-z0-9-]+$/i.test(entry.id)) throw new Error(where + ': "id" must be a GHSA id.');
        if (typeof entry.reason !== 'string' || entry.reason.trim().length < 40) throw new Error(where + ': "reason" must explain why this is not reachable (at least 40 characters).');
        if (typeof entry.reviewedBy !== 'string' || !entry.reviewedBy.trim()) throw new Error(where + ': "reviewedBy" is required.');
        const reviewed = Date.parse(entry.reviewed);
        const expires = Date.parse(entry.expires);
        if (!Number.isFinite(reviewed) || !Number.isFinite(expires)) throw new Error(where + ': "reviewed" and "expires" must be dates (YYYY-MM-DD).');
        if (expires - reviewed > MAX_ALLOW_DAYS * 86400000) throw new Error(where + ': an approval may last at most ' + MAX_ALLOW_DAYS + ' days.');
        return { id: entry.id.toUpperCase(), expired: expires < now, expires: entry.expires, reason: entry.reason.trim() };
    });
}

// Returns { blocked: [...], accepted: [...], expired: [...], info: [...], ok }.
function evaluate(report, allowlist, now = Date.now()) {
    const allow = new Map(checkAllowlist(allowlist, now).map((a) => [a.id, a]));
    const out = { blocked: [], accepted: [], expired: [], info: [], unused: [] };
    const seen = new Set();
    for (const adv of advisoriesOf(report)) {
        seen.add(adv.id);
        if (!BLOCKING.has(adv.severity)) { out.info.push(adv); continue; }
        const entry = allow.get(adv.id);
        if (!entry) out.blocked.push(adv);
        else if (entry.expired) out.expired.push(Object.assign({ expires: entry.expires }, adv));
        else out.accepted.push(Object.assign({ expires: entry.expires, reason: entry.reason }, adv));
    }
    out.unused = [...allow.keys()].filter((id) => !seen.has(id)); // an approval for something that is gone: remove it
    out.ok = out.blocked.length === 0 && out.expired.length === 0;
    return out;
}

function describe(result) {
    const line = (a) => '  ' + a.id + '  ' + a.severity + '  ' + a.package + ': ' + a.title;
    const parts = [];
    if (result.blocked.length) parts.push('BLOCKED, high-risk advisories with no reviewed approval:\n' + result.blocked.map(line).join('\n'));
    if (result.expired.length) parts.push('BLOCKED, approval expired (review again and renew, or fix the dependency):\n' + result.expired.map((a) => line(a) + '  (expired ' + a.expires + ')').join('\n'));
    if (result.accepted.length) parts.push('accepted after review (not blocking):\n' + result.accepted.map((a) => line(a) + '  (until ' + a.expires + ')').join('\n'));
    if (result.info.length) parts.push('moderate or low (not blocking):\n' + result.info.map(line).join('\n'));
    if (result.unused.length) parts.push('approvals that no longer match anything (remove them): ' + result.unused.join(', '));
    parts.push(result.ok ? 'Audit gate: PASS' : 'Audit gate: FAIL');
    return parts.join('\n\n');
}

function main(argv) {
    const warnOnly = argv.includes('--warn-only');
    const fileAt = argv.indexOf('--file');
    let report;
    let allowlist;
    try {
        allowlist = JSON.parse(fs.readFileSync(ALLOWLIST_FILE, 'utf8'));
        if (fileAt >= 0) {
            report = JSON.parse(fs.readFileSync(argv[fileAt + 1], 'utf8'));
        } else {
            // npm audit exits non-zero when it finds something; the JSON on stdout is what counts.
            const { spawnSync } = require('child_process');
            const run = spawnSync('npm', ['audit', '--omit=dev', '--json'], { encoding: 'utf8', shell: process.platform === 'win32', maxBuffer: 32 * 1024 * 1024 });
            if (run.error) throw run.error;
            report = JSON.parse(run.stdout);
            if (report.error) throw new Error('npm audit failed: ' + (report.error.summary || report.error.code || 'unknown'));
        }
    } catch (err) {
        console.error('Audit gate: could not run (' + err.message + '). Not treated as a pass.');
        return warnOnly ? 0 : 2;
    }
    let result;
    try { result = evaluate(report, allowlist); } catch (err) {
        console.error('Audit gate: ' + err.message);
        return warnOnly ? 0 : 2;
    }
    console.log(describe(result));
    return result.ok || warnOnly ? 0 : 1;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { evaluate, advisoriesOf, checkAllowlist, describe, MAX_ALLOW_DAYS };
