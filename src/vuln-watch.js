/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Vulnerability Watch (spec 12.44): compares the components of package-lock.json with an advisory file in OSV format that YOU put on this
// machine (`vsa-idle vuln import FILE`). The program downloads nothing and runs no fix. Offline always works: it uses the last imported file and
// says how old it is. Without a file the result is NOT RUN, never "no vulnerabilities".
// Matching uses the "affected" ranges of the advisory (SEMVER / ECOSYSTEM events: introduced, fixed, last_affected) and the explicit "versions"
// list. A package version this matcher cannot read is reported as UNKNOWN, not as safe. An advisory the file lacks is not found: a clean result
// only means "nothing in THIS file matches", and the date of the file is part of the answer.

const fs = require('fs');
const path = require('path');
const { writeAtomic } = require('./atomic-write');

const FILE = 'vulnerability-db.json';
const MAX_BYTES = 40 * 1024 * 1024;
const STALE_DAYS = 14;

function parseVer(v) {
    const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/.exec(String(v));
    return m ? { n: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] || null } : null;
}
function cmp(a, b) {
    for (let i = 0; i < 3; i++) if (a.n[i] !== b.n[i]) return a.n[i] < b.n[i] ? -1 : 1;
    if (a.pre === b.pre) return 0;
    if (a.pre === null) return 1; if (b.pre === null) return -1;
    return a.pre < b.pre ? -1 : 1;
}

// events: [{introduced}|{fixed}|{last_affected}] -> is `version` inside an affected interval?
function inRange(version, events) {
    const v = parseVer(version); if (!v) return null;
    const evs = events.map((e) => { const k = Object.keys(e)[0]; const val = e[k]; return { k, v: val === '0' ? { n: [0, 0, 0], pre: null } : parseVer(val) }; });
    if (evs.some((e) => !e.v)) return null;
    evs.sort((a, b) => cmp(a.v, b.v));
    let affected = false;
    for (const e of evs) {
        if (e.k === 'introduced') { if (cmp(v, e.v) >= 0) affected = true; }
        else if (e.k === 'fixed') { if (cmp(v, e.v) >= 0) affected = false; }
        else if (e.k === 'last_affected') { if (cmp(v, e.v) > 0) affected = false; }
    }
    return affected;
}

function validate(db) {
    const p = [];
    if (!db || typeof db !== 'object' || !Array.isArray(db.advisories)) return ['the file needs an "advisories" list'];
    if (!db.generatedAt || !Number.isFinite(Date.parse(db.generatedAt))) p.push('"generatedAt" (an ISO date) is needed: it is how the age of the data is shown');
    db.advisories.slice(0, 200000).forEach((a, i) => { if (!a || typeof a.id !== 'string' || !Array.isArray(a.affected)) p.push('advisory #' + i + ' has no id or no "affected" list'); });
    return p.slice(0, 5);
}

function importFile(dir, file, now = () => new Date()) {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > MAX_BYTES) throw new Error('the advisory file is missing, not a file, or larger than ' + MAX_BYTES + ' bytes');
    let db; try { db = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) { throw new Error('the advisory file is not valid JSON'); }
    const problems = validate(db);
    if (problems.length) throw new Error(problems.join('; '));
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeAtomic(path.join(dir, FILE), JSON.stringify({ importedAt: now().toISOString(), generatedAt: db.generatedAt, source: typeof db.source === 'string' ? db.source.slice(0, 200) : null, advisories: db.advisories }) + '\n');
    return { advisories: db.advisories.length, generatedAt: db.generatedAt };
}

function readDb(dir) {
    try { const db = JSON.parse(fs.readFileSync(path.join(dir, FILE), 'utf8')); return validate(db).length ? null : db; } catch (err) { return null; }
}

// components: from supply-chain.readLock. -> { ran, db: {generatedAt, ageDays, stale, count}, findings, unknown, checked }
function check(components, db, now = () => new Date()) {
    if (!db) return { ran: false, reason: 'no advisory file was imported (vsa-idle vuln import FILE); nothing was checked', findings: [], unknown: [], checked: 0 };
    const gen = Date.parse(db.generatedAt);
    const ageDays = Number.isFinite(gen) ? Math.floor((now().getTime() - gen) / 86400000) : null;
    const byPkg = new Map();
    for (const a of db.advisories) for (const aff of a.affected || []) {
        const pk = aff.package; if (!pk || (pk.ecosystem && !/^npm$/i.test(pk.ecosystem)) || typeof pk.name !== 'string') continue;
        if (!byPkg.has(pk.name)) byPkg.set(pk.name, []);
        byPkg.get(pk.name).push({ a, aff });
    }
    const findings = []; const unknown = []; let checked = 0;
    for (const c of components) {
        if (c.workspace) continue;
        checked++;
        for (const { a, aff } of byPkg.get(c.name) || []) {
            let hit = Array.isArray(aff.versions) && aff.versions.includes(c.version);
            let known = true;
            for (const r of aff.ranges || []) { const res = inRange(c.version, r.events || []); if (res === null) known = false; else if (res) hit = true; }
            if (hit) {
                const fixed = (aff.ranges || []).flatMap((r) => (r.events || []).filter((e) => e.fixed).map((e) => e.fixed));
                findings.push({ id: a.id, aliases: Array.isArray(a.aliases) ? a.aliases.slice(0, 5) : [], component: c.name, version: c.version, summary: String(a.summary || '').slice(0, 160), fixedIn: fixed, severity: a.database_specific && a.database_specific.severity ? String(a.database_specific.severity).slice(0, 20) : null, status: 'affected' });
            } else if (!known) unknown.push({ id: a.id, component: c.name, version: c.version, reason: 'the version or the range could not be read' });
        }
    }
    return { ran: true, db: { generatedAt: db.generatedAt, ageDays, stale: ageDays === null || ageDays > STALE_DAYS, count: db.advisories.length }, findings, unknown, checked };
}

module.exports = { check, importFile, readDb, validate, inRange, parseVer, cmp, FILE, STALE_DAYS };
