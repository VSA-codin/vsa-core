/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Reliability Scorecard (spec 12.59): one result per area (integrity, backup and restore, privacy, compatibility, dependencies, modules,
// updates), never added into one number. A result comes from src/evidence.js: RUN HERE (tests run on this machine for this version),
// or NOT RUN. The maintainer's whole-suite run (release-results.json) is NOT borrowed for an area: it does not say which area passed. Every row carries the date, the
// program version, the Node version and platform, the number of tests, and what a PASS does not show.

const fs = require('fs');
const path = require('path');
const evidence = require('./evidence');

const FILE = 'scorecard.json';

function load(root) {
    let doc; try { doc = JSON.parse(fs.readFileSync(path.join(root, FILE), 'utf8')); } catch (err) { return { categories: [], problems: ['scorecard.json cannot be read'] }; }
    const problems = []; const seen = new Set();
    for (const c of Array.isArray(doc.categories) ? doc.categories : []) {
        for (const k of ['id', 'title', 'scope', 'notCovered']) if (!c[k]) problems.push((c.id || '?') + ': "' + k + '" is missing');
        if (seen.has(c.id)) problems.push(c.id + ': listed twice'); seen.add(c.id);
        if (!Array.isArray(c.tests) || !c.tests.length) problems.push(c.id + ': no test files');
        else for (const t of c.tests) if (!/^[a-z0-9-]+\.test\.js$/.test(t) || !fs.existsSync(path.join(root, 'test', t))) problems.push(c.id + ': test file "' + String(t).slice(0, 40) + '" does not exist');
    }
    if (!Array.isArray(doc.categories) || !doc.categories.length) problems.push('no categories');
    return { categories: Array.isArray(doc.categories) ? doc.categories : [], problems };
}

const key = (c) => 'scorecard:' + c.id;

// -> [{ id, title, scope, notCovered, source, verdict, at, detail }] (no total)
function report(root, dir, version) {
    const { categories, problems } = load(root);
    const results = evidence.readResults(dir);
    return { problems, rows: categories.map((c) => Object.assign({ id: c.id, title: c.title, scope: c.scope, notCovered: c.notCovered }, evidence.status({ id: key(c) }, results, null, version))) };
}

async function run(root, dir, category, version, opts = {}) {
    const cat = load(root).categories.find((c) => c.id === category);
    if (!cat) throw new Error('No such area: ' + String(category).slice(0, 30));
    const entry = await evidence.runClaim(root, { id: key(cat), tests: cat.tests }, Object.assign({ version }, opts));
    evidence.saveResult(dir, entry);
    return entry;
}

module.exports = { load, report, run, FILE };
