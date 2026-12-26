/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Security Evidence Center and State Attestation (spec 12.22, 12.60).
//
// A CLAIM is a sentence about this program ("modules cannot read tokens") together with the code that enforces it, the tests that exercise it
// and what it does NOT cover (evidence-claims.json, checked by a test: every named file must exist). For each claim the Center shows the last
// result it has, kept apart by where it comes from:
//   RUN HERE    you ran `vsa-idle evidence verify` on this machine: the claim's test files were run now, with the time, version, Node and platform
//   RELEASE     the maintainer's build ran the whole suite before packing (release-results.json); it says nothing about this machine
//   NOT RUN     neither exists
// The state report (`evidence report`) collects facts about THIS installation without secrets: version, manifest hash, module list and grants,
// key ids (never keys), network settings, check results, policy results, claims with their status, and the differences found. With a local signing key
// that you create yourself (`evidence key create`, Ed25519; the private key is sealed with the Vault) the report is signed so that a later change to
// the file is visible. A signature proves the file was not edited after signing and which key signed it; it does NOT prove the machine was honest
// when the report was made, and a report is not a security certificate.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { writeAtomic } = require('./atomic-write');

const CLAIMS_FILE = 'evidence-claims.json';
const RESULTS_FILE = 'evidence-results.json';
const RELEASE_FILE = 'release-results.json';
const KEY_FILE = 'attestation-key.json';
const FORBIDDEN = /\b(100 ?%|unbreakable|ban-?proof|completely safe|fully secure|guaranteed safe|certified)\b/i;

function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) { return null; } }

// -> { claims, problems }
function load(root) {
    const data = readJson(path.join(root, CLAIMS_FILE));
    if (!data || !Array.isArray(data.claims)) return { claims: [], problems: [CLAIMS_FILE + ' is missing or not valid'] };
    const problems = []; const seen = new Set();
    for (const c of data.claims) {
        const where = (c && c.id) || '(no id)';
        if (!c || !/^[a-z0-9-]{3,40}$/.test(c.id || '')) { problems.push(where + ': id must be lowercase letters, digits and dashes'); continue; }
        if (seen.has(c.id)) problems.push(c.id + ': duplicate id'); seen.add(c.id);
        if (typeof c.claim !== 'string' || c.claim.length < 20) problems.push(c.id + ': the claim needs a sentence');
        if (FORBIDDEN.test(JSON.stringify(c))) problems.push(c.id + ': wording that promises more than a test can show');
        if (!Array.isArray(c.mechanism) || !c.mechanism.length) problems.push(c.id + ': name the mechanism');
        else for (const m of c.mechanism) { if (!m || typeof m.file !== 'string' || typeof m.what !== 'string' || m.what.length < 15) problems.push(c.id + ': a mechanism needs a file and what it does'); else if (m.file.includes('..') || !fs.existsSync(path.join(root, m.file))) problems.push(c.id + ': mechanism file ' + m.file + ' does not exist'); }
        if (!Array.isArray(c.tests) || !c.tests.length) problems.push(c.id + ': name at least one test file');
        else for (const t of c.tests) if (typeof t !== 'string' || t.includes('..') || t.includes('/') || !fs.existsSync(path.join(root, 'test', t))) problems.push(c.id + ': test file ' + String(t).slice(0, 40) + ' does not exist');
        if (!Array.isArray(c.limits) || !c.limits.length || c.limits.some((l) => typeof l !== 'string' || l.length < 15)) problems.push(c.id + ': state at least one limit');
    }
    return { claims: data.claims, problems };
}

function status(claim, results, release, version) {
    const r = results && results[claim.id];
    if (r && r.version === version) return { source: 'RUN HERE', verdict: r.fail === 0 && r.pass > 0 ? 'PASS' : 'FAIL', at: r.at, detail: r.pass + ' passed, ' + r.fail + ' failed (' + r.files.length + ' test file(s)); Node ' + r.node + ' on ' + r.platform };
    if (r) return { source: 'RUN HERE', verdict: 'STALE', at: r.at, detail: 'last run was for version ' + r.version + ', this is ' + version + ': run it again' };
    if (release && release.version === version) return { source: 'RELEASE', verdict: release.fail === 0 ? 'PASS' : 'FAIL', at: release.madeAt, detail: 'the whole suite (' + release.pass + ' of ' + release.tests + ') passed in the maintainer\'s build of ' + release.version + '; not run on this machine' };
    return { source: 'NOT RUN', verdict: 'NOT RUN', at: null, detail: 'no result for this version' };
}

function readResults(dir) { return readJson(path.join(dir, RESULTS_FILE)) || {}; }
function readRelease(root) { const r = readJson(path.join(root, RELEASE_FILE)); return r && typeof r.version === 'string' ? r : null; }

// Runs the claim's test files with node's own test runner (no shell, and no process started by this file itself). -> the result entry (not yet saved)
async function runClaim(root, claim, { version, timeoutMs = 600000 } = {}) {
    const { run } = require('node:test');
    const files = claim.tests.map((t) => path.join(root, 'test', t));
    const setup = path.join(root, 'test', 'setup-keys.js');
    let pass = 0; let fail = 0;
    // when this runs inside another test run (our own tests do), the children would report to that outer run and not to us
    const outer = process.env.NODE_TEST_CONTEXT; delete process.env.NODE_TEST_CONTEXT;
    const stream = run({ files, concurrency: false, timeout: timeoutMs, execArgv: fs.existsSync(setup) ? ['--require', setup] : [] });
    stream.on('test:pass', (e) => { if (!e.details || e.details.type !== 'suite') pass += 1; });
    stream.on('test:fail', (e) => { if (!e.details || e.details.type !== 'suite') fail += 1; });
    stream.on('data', () => {});
    try { await new Promise((resolve) => { stream.on('end', resolve); stream.on('error', resolve); }); } finally { if (outer !== undefined) process.env.NODE_TEST_CONTEXT = outer; }
    return { id: claim.id, version, at: new Date().toISOString(), node: process.version, platform: process.platform + '/' + process.arch, pass, fail, files: claim.tests };
}

function saveResult(dir, entry) {
    const all = readResults(dir); all[entry.id] = entry;
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeAtomic(path.join(dir, RESULTS_FILE), JSON.stringify(all, null, 2) + '\n');
}

// ---- signing ----
const fingerprint = (publicPem) => crypto.createHash('sha256').update(publicPem).digest('hex').slice(0, 16);

function canonical(v) {
    if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
    if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
    return JSON.stringify(v === undefined ? null : v);
}

// vault: { seal(domain, aad, text), open(domain, aad, sealed) } (the program's Vault). Refuses to overwrite an existing key.
function createKey(dir, vault) {
    const file = path.join(dir, KEY_FILE);
    if (fs.existsSync(file)) throw new Error('A signing key already exists (' + KEY_FILE + '). It is not replaced silently; delete it first if you really want a new one.');
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const pub = publicKey.export({ type: 'spki', format: 'pem' }); const priv = privateKey.export({ type: 'pkcs8', format: 'pem' });
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeAtomic(file, JSON.stringify({ v: 1, alg: 'ed25519', publicKey: pub, fingerprint: fingerprint(pub), privateKey: vault.seal('sessions', 'sessions|' + KEY_FILE + '#private', priv) }, null, 2) + '\n');
    return { fingerprint: fingerprint(pub) };
}

function keyInfo(dir) { const k = readJson(path.join(dir, KEY_FILE)); return k && k.publicKey ? { fingerprint: k.fingerprint, publicKey: k.publicKey } : null; }

function sign(dir, vault, report) {
    const k = readJson(path.join(dir, KEY_FILE));
    if (!k || !k.privateKey) throw new Error('No signing key yet. Create one: vsa-idle evidence key create');
    const priv = crypto.createPrivateKey(vault.open('sessions', 'sessions|' + KEY_FILE + '#private', k.privateKey));
    const value = crypto.sign(null, Buffer.from(canonical(report)), priv).toString('base64');
    return { report, signature: { alg: 'ed25519', fingerprint: k.fingerprint, publicKey: k.publicKey, value } };
}

// -> { state: 'valid'|'invalid'|'unsigned', fingerprint }
function verifyReport(doc) {
    if (!doc || typeof doc !== 'object' || !doc.report) return { state: 'invalid', reason: 'not a report file' };
    if (!doc.signature) return { state: 'unsigned' };
    try {
        const pub = crypto.createPublicKey(doc.signature.publicKey);
        const ok = crypto.verify(null, Buffer.from(canonical(doc.report)), pub, Buffer.from(String(doc.signature.value), 'base64'));
        const fp = fingerprint(doc.signature.publicKey);
        if (fp !== doc.signature.fingerprint) return { state: 'invalid', reason: 'the key fingerprint does not match the key in the file' };
        return ok ? { state: 'valid', fingerprint: fp } : { state: 'invalid', reason: 'the content was changed after it was signed' };
    } catch (err) { return { state: 'invalid', reason: 'the signature cannot be read' }; }
}

// facts: { version, manifestSha256, integrity, node, platform, modules [{path, grant}], keyRows [{domain, kid, ok}], network {...}, checks [{name,status}], policy [{id,mode,status}], accounts (count) }
function buildReport(facts, claims, results, release, now = () => new Date()) {
    const rows = claims.map((c) => ({ id: c.id, claim: c.claim, ...status(c, results, release, facts.version), limits: c.limits }));
    const differences = [];
    for (const c of facts.checks || []) if (c.status !== 'ok') differences.push({ kind: 'check', name: c.name, status: c.status });
    for (const p of facts.policy || []) if (p.status === 'violation') differences.push({ kind: 'policy', name: p.id, status: p.mode });
    for (const r of rows) if (r.verdict === 'FAIL' || r.verdict === 'STALE') differences.push({ kind: 'claim', name: r.id, status: r.verdict });
    if (facts.integrity && facts.integrity !== 'ok') differences.push({ kind: 'integrity', name: 'program files', status: facts.integrity });
    return {
        schema: 1, madeAt: now().toISOString(), program: 'vsa-core', version: facts.version, manifestSha256: facts.manifestSha256 || null, integrity: facts.integrity || 'not checked',
        environment: { node: facts.node, platform: facts.platform }, accounts: facts.accounts, modules: facts.modules || [], keys: facts.keyRows || [], network: facts.network || {},
        checks: facts.checks || [], policy: facts.policy || [], claims: rows, differences,
        notice: 'This report describes what was found on one machine at one time. It is not a security certificate: it cannot show that the machine was not already compromised, and it contains no secrets.'
    };
}

module.exports = { load, status, readResults, readRelease, runClaim, saveResult, createKey, keyInfo, sign, verifyReport, buildReport, canonical, CLAIMS_FILE, RESULTS_FILE, RELEASE_FILE, KEY_FILE };
