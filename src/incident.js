/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Incident Response Center (spec 12.62): guided procedures, read from incident-playbooks.json. Each runs through the same five phases
// (containment, evidence, diagnosis, recovery, review) and names the real command for each step. The program does NOT run the steps for you
// and cannot say who did something; it keeps the order and the reasons in front of you, and the destructive steps come after the evidence steps.
const fs = require('fs');
const path = require('path');

const PHASES = ['containment', 'evidence', 'diagnosis', 'recovery', 'review'];
const FILE = 'incident-playbooks.json';
const DESTRUCTIVE = /^(purge|forget|decommission|logout|module remove|restore|vault recovery restore|vault unseal)\b/;

function load(root) {
    let doc; try { doc = JSON.parse(fs.readFileSync(path.join(root, FILE), 'utf8')); } catch (err) { return { playbooks: [], problems: [FILE + ' cannot be read'] }; }
    const playbooks = Array.isArray(doc.playbooks) ? doc.playbooks : [];
    const problems = []; const ids = new Set();
    for (const p of playbooks) {
        if (ids.has(p.id)) problems.push(p.id + ': listed twice'); ids.add(p.id);
        for (const k of ['id', 'title', 'signs', 'steps']) if (!p[k]) problems.push((p.id || '?') + ': "' + k + '" is missing');
        let at = 0;
        for (const s of p.steps || []) {
            const i = PHASES.indexOf(s.phase);
            if (i < 0) problems.push(p.id + ': unknown phase "' + s.phase + '"'); else if (i < at) problems.push(p.id + ': phase "' + s.phase + '" is out of order'); else at = i;
            for (const k of ['do', 'command', 'why']) if (!s[k]) problems.push(p.id + ': a step has no "' + k + '"');
        }
        const have = new Set((p.steps || []).map((s) => s.phase));
        for (const ph of PHASES) if (!have.has(ph)) problems.push(p.id + ': no step in the phase "' + ph + '"');
        let seenEvidence = false;
        for (const s of p.steps || []) {
            if (s.phase === 'evidence') seenEvidence = true;
            if (DESTRUCTIVE.test(String(s.command)) && !seenEvidence) problems.push(p.id + ': "' + s.command + '" comes before any evidence step');
            if (s.phase === 'containment' && DESTRUCTIVE.test(String(s.command))) problems.push(p.id + ': a containment step must not delete or restore anything');
        }
    }
    if (!playbooks.length) problems.push('no playbooks');
    return { playbooks, problems };
}

module.exports = { load, PHASES, FILE, DESTRUCTIVE };
