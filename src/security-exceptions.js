/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Security exceptions registry and feature risk register (spec 12.21). Two JSON files in the program folder:
//   security-exceptions.json  each place where VSA Core knowingly does less than its own rule, or accepts a known advisory
//   feature-risks.json        one card per feature: data, access, network, impact, safeguards, tests, limits
// An exception has an id, a reason, an owner, a component, the versions it applies to, a risk reading in WORDS (level + impact + likelihood;
// never a percentage or a "security score"), compensating limits, a review date, a "review by" date and an expiry. An expired exception, a
// review that is overdue, an unreadable file or a card that names a test file that does not exist all fail "npm run check" and the tests.
// What this is not: a proof that the readings are right. They are the maintainer's, written down so that they can be looked at again.

const fs = require('fs');
const path = require('path');

const EXCEPTIONS = 'security-exceptions.json';
const RISKS = 'feature-risks.json';
const KINDS = ['dependency-advisory', 'design-limit', 'setting', 'platform'];
const LEVELS = ['low', 'medium', 'high'];
const DAY = 86400000;
const MAX_DAYS = { 'dependency-advisory': 120, 'design-limit': 365, setting: 365, platform: 365 };
const SOON_DAYS = 30;
const SCORE_TALK = /\d\s*%|percent|score|\b99\b|guaranteed|unbreakable|100\s*% secure/i;

const date = (s) => (typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) ? Date.parse(s + 'T00:00:00Z') : NaN);
const text = (v, min) => typeof v === 'string' && v.trim().length >= min;
const list = (v) => Array.isArray(v) && v.length > 0 && v.every((x) => text(x, 8));

function readJson(root, name) {
    try { return { value: JSON.parse(fs.readFileSync(path.join(root, name), 'utf8')) }; } catch (err) { return { error: name + ' cannot be read (' + (err.code || 'not valid JSON') + ')' }; }
}

// -> { exceptions: [{...entry, status, daysLeft}], problems: [text] }. status: ok | expiring | review-due | expired
function evaluateExceptions(doc, now = Date.now()) {
    const problems = [];
    const out = [];
    if (!doc || !Array.isArray(doc.exceptions)) return { exceptions: out, problems: ['security-exceptions.json needs an "exceptions" list'] };
    const seen = new Set();
    doc.exceptions.forEach((e, i) => {
        const where = (e && e.id) || 'entry ' + (i + 1);
        const bad = (m) => problems.push(where + ': ' + m);
        if (!e || typeof e !== 'object') { bad('not an object'); return; }
        if (!/^EXC-\d{3}$/.test(String(e.id))) bad('"id" must look like EXC-001');
        if (seen.has(e.id)) bad('duplicate id'); seen.add(e.id);
        if (!KINDS.includes(e.kind)) bad('"kind" must be one of ' + KINDS.join(', '));
        if (!text(e.title, 8)) bad('"title" is required');
        if (!text(e.component, 4)) bad('"component" is required');
        if (!text(e.reason, 40)) bad('"reason" must explain the exception (at least 40 characters)');
        if (!text(e.owner, 2)) bad('"owner" is required');
        if (!e.versions || !text(e.versions.from, 5)) bad('"versions.from" is required');
        if (!e.risk || !LEVELS.includes(e.risk.level) || !text(e.risk.impact, 12) || !text(e.risk.likelihood, 12)) bad('"risk" needs a level (low/medium/high), an impact and a likelihood in words');
        if (SCORE_TALK.test(JSON.stringify(e.risk || {}))) bad('"risk" must not use percentages or "score" language');
        if (!list(e.compensating)) bad('"compensating" needs at least one limit that reduces the risk');
        const reviewed = date(e.reviewed); const reviewBy = date(e.reviewBy); const expires = date(e.expires);
        if (![reviewed, reviewBy, expires].every(Number.isFinite)) { bad('"reviewed", "reviewBy" and "expires" must be dates (YYYY-MM-DD)'); return; }
        if (expires <= reviewed) bad('"expires" must be after "reviewed"');
        if (reviewBy > expires) bad('"reviewBy" must not be after "expires"');
        if (reviewBy < reviewed) bad('"reviewBy" must not be before "reviewed"');
        const max = MAX_DAYS[e.kind] || 365;
        if (expires - reviewed > max * DAY) bad('an exception of kind ' + e.kind + ' may last at most ' + max + ' days');
        const daysLeft = Math.floor((expires - now) / DAY);
        const status = expires < now ? 'expired' : reviewBy < now ? 'review-due' : daysLeft <= SOON_DAYS ? 'expiring' : 'ok';
        out.push(Object.assign({}, e, { status, daysLeft }));
    });
    return { exceptions: out, problems };
}

// root: the program folder. -> problems (text)
function evaluateRisks(doc, root) {
    const problems = [];
    if (!doc || !Array.isArray(doc.features) || !doc.features.length) return ['feature-risks.json needs a "features" list'];
    const seen = new Set();
    for (const f of doc.features) {
        const where = (f && f.id) || '?';
        const bad = (m) => problems.push(where + ': ' + m);
        if (!f || !/^[a-z0-9][a-z0-9-]{0,40}$/.test(String(f.id))) { bad('bad id'); continue; }
        if (seen.has(f.id)) bad('duplicate id'); seen.add(f.id);
        if (!text(f.name, 3)) bad('"name" is required');
        for (const k of ['data', 'access', 'network', 'safeguards', 'tests', 'limits']) if (!list(f[k]) && !(k === 'tests' && Array.isArray(f.tests) && f.tests.length)) bad('"' + k + '" needs at least one entry');
        if (!text(f.impact, 20)) bad('"impact" must say what a misuse could do');
        if (SCORE_TALK.test(JSON.stringify(f))) bad('no percentages or "score" language');
        for (const t of f.tests || []) if (!/^[A-Za-z0-9._-]+\.test\.js$/.test(String(t)) || !fs.existsSync(path.join(root, 'test', String(t)))) bad('test file ' + t + ' does not exist');
        if (!f.limits || !f.limits.length) bad('a card must name its limits');
    }
    return problems;
}

function load(root, now = Date.now()) {
    const a = readJson(root, EXCEPTIONS); const b = readJson(root, RISKS);
    const problems = [];
    let exceptions = [];
    if (a.error) problems.push(a.error); else { const r = evaluateExceptions(a.value, now); exceptions = r.exceptions; problems.push(...r.problems); }
    let features = [];
    if (b.error) problems.push(b.error); else { problems.push(...evaluateRisks(b.value, root)); features = Array.isArray(b.value.features) ? b.value.features : []; }
    return { exceptions, features, problems };
}

// Every accepted audit advisory must have an exception with the same expiry (and the other way round for advisories).
function crossCheckAudit(exceptions, allowlist) {
    const problems = [];
    const byId = new Map(exceptions.filter((e) => e.source).map((e) => [String(e.source).toUpperCase(), e]));
    for (const a of (allowlist && allowlist.allow) || []) {
        const e = byId.get(String(a.id).toUpperCase());
        if (!e) problems.push(String(a.id).toUpperCase() + ' is accepted in audit-allowlist.json but has no entry in security-exceptions.json');
        else if (e.expires !== a.expires) problems.push(e.id + ': expires ' + e.expires + ' but audit-allowlist.json says ' + a.expires);
    }
    for (const [id, e] of byId) if (!((allowlist && allowlist.allow) || []).some((a) => String(a.id).toUpperCase() === id)) problems.push(e.id + ' names ' + id + ' which is not in audit-allowlist.json (the gate would block it)');
    return problems;
}

// Fails (non-empty list) when anything blocks a release: a problem, an expired exception or an overdue review.
function blockers(result) {
    const list = result.problems.slice();
    for (const e of result.exceptions) {
        if (e.status === 'expired') list.push(e.id + ' expired on ' + e.expires + ': review it again or fix the cause');
        else if (e.status === 'review-due') list.push(e.id + ' review was due on ' + e.reviewBy);
    }
    return list;
}

module.exports = { load, evaluateExceptions, evaluateRisks, crossCheckAudit, blockers, EXCEPTIONS, RISKS, SOON_DAYS };
