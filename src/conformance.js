/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Security Conformance Kit (spec 12.45): each contract is a statement ("a backup rejects a hostile archive") with the test files that check it.
// Runs offline with invented accounts (the tests use no real data). The result of a contract is RUN HERE (PASS / FAIL for this version, with the
// date, Node and platform), STALE or NOT RUN; the report names the tool version and the environment and says plainly that it is not a certificate.
const fs = require('fs');
const path = require('path');
const evidence = require('./evidence');

const FILE = 'conformance.json';
const key = (c) => 'contract:' + c.id;

function load(root) {
    let doc; try { doc = JSON.parse(fs.readFileSync(path.join(root, FILE), 'utf8')); } catch (err) { return { contracts: [], problems: [FILE + ' cannot be read'] }; }
    const problems = []; const seen = new Set();
    for (const c of Array.isArray(doc.contracts) ? doc.contracts : []) {
        for (const k of ['id', 'title', 'contract', 'notCovered']) if (!c[k]) problems.push((c.id || '?') + ': "' + k + '" is missing');
        if (seen.has(c.id)) problems.push(c.id + ': listed twice'); seen.add(c.id);
        if (!Array.isArray(c.tests) || !c.tests.length) problems.push(c.id + ': no test files');
        else for (const t of c.tests) if (!/^[a-z0-9-]+\.test\.js$/.test(t) || !fs.existsSync(path.join(root, 'test', t))) problems.push(c.id + ': test file "' + String(t).slice(0, 40) + '" does not exist');
    }
    if (!Array.isArray(doc.contracts) || !doc.contracts.length) problems.push('no contracts');
    return { contracts: Array.isArray(doc.contracts) ? doc.contracts : [], problems };
}

function report(root, dir, version, facts = {}) {
    const { contracts, problems } = load(root);
    const results = evidence.readResults(dir);
    return {
        tool: { name: 'vsa-conformance', version }, environment: { node: facts.node || process.version, platform: facts.platform || process.platform + '/' + process.arch }, problems,
        note: 'Not a security certificate. A PASS says the listed tests passed here for this version; it does not say the program is safe.',
        rows: contracts.map((c) => Object.assign({ id: c.id, title: c.title, contract: c.contract, notCovered: c.notCovered, tests: c.tests }, evidence.status({ id: key(c) }, results, null, version)))
    };
}

async function run(root, dir, id, version, opts = {}) {
    const c = load(root).contracts.find((x) => x.id === id);
    if (!c) throw new Error('No such contract: ' + String(id).slice(0, 30));
    const entry = await evidence.runClaim(root, { id: key(c), tests: c.tests }, Object.assign({ version }, opts));
    evidence.saveResult(dir, entry);
    return entry;
}

module.exports = { load, report, run, FILE };
