/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Steam Integration Registry (spec 12.37): reads steam-integrations.json and checks it.
const fs = require('fs');
const path = require('path');

const VERIFICATION = ['verified-live', 'partly-verified-live', 'not-verified-live', 'not-checked-here'];
const NEEDED = ['id', 'kind', 'host', 'endpoint', 'method', 'reads', 'purpose', 'dataClass', 'frequency', 'limits', 'parser', 'verification', 'verificationNote'];

function load(root) {
    const file = path.join(root, 'steam-integrations.json');
    let doc;
    try { doc = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) { return { integrations: [], problems: ['steam-integrations.json cannot be read'] }; }
    return { integrations: Array.isArray(doc.integrations) ? doc.integrations : [], problems: validate(doc) };
}

function validate(doc) {
    const p = [];
    const list = doc && Array.isArray(doc.integrations) ? doc.integrations : null;
    if (!list || !list.length) return ['no integrations listed'];
    const ids = new Set();
    for (const e of list) {
        const id = e && e.id ? String(e.id) : '?';
        for (const k of NEEDED) if (e[k] === undefined || e[k] === null || e[k] === '') p.push(id + ': "' + k + '" is missing');
        if (ids.has(id)) p.push(id + ': listed twice'); ids.add(id);
        if (!VERIFICATION.includes(e.verification)) p.push(id + ': unknown verification status');
        if (!Array.isArray(e.reads) || !e.reads.length) p.push(id + ': "reads" must list the fields read');
        if (e.kind === 'http' && (!Number.isInteger(e.timeoutMs) || e.timeoutMs <= 0)) p.push(id + ': an http integration needs a timeoutMs');
        if (e.kind === 'http' && !e.unknownShape) p.push(id + ': say what happens to an answer of an unknown shape');
        if (e.verification === 'verified-live' && !/live/i.test(String(e.verificationNote))) p.push(id + ': "verified-live" needs a note saying what was seen');
    }
    return p;
}

function hosts(integrations) {
    return [...new Set(integrations.flatMap((e) => String(e.host).split(/[,\s]+/).filter((h) => /\.[a-z]{2,}$/i.test(h))))].sort();
}

module.exports = { load, validate, hosts, VERIFICATION };
