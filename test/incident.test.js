/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const inc = require('../src/incident');

const ROOT = path.join(__dirname, '..');
const { playbooks, problems } = inc.load(ROOT);
const bin = fs.readFileSync(path.join(ROOT, 'bin', 'vsa-idle.js'), 'utf8');
const known = new Set([...bin.matchAll(/^\s+'  ([a-z][a-z0-9-]*)[ '\[]/gm)].map((m) => m[1]));

test('the seven incidents of the spec exist, each with all five phases in order', () => {
    assert.deepStrictEqual(problems, []);
    assert.deepStrictEqual(playbooks.map((p) => p.id), ['token-leak', 'panel-takeover', 'malicious-module', 'backup-damage', 'key-loss', 'malicious-update', 'integrity-violation']);
});
test('every command a step names is a real command of the program', () => {
    assert.ok(known.size > 40, 'the help text was not read: ' + known.size);
    for (const p of playbooks) for (const s of p.steps) assert.ok(known.has(String(s.command).split(/\s+/)[0]), p.id + ': unknown command in "' + s.command + '"');
});
test('the checker refuses a playbook that deletes before it saves evidence, or in containment, or out of order', () => {
    const os = require('node:os');
    const mk = (steps) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-inc-')); fs.writeFileSync(path.join(d, inc.FILE), JSON.stringify({ playbooks: [{ id: 'x', title: 't', signs: 's', steps }] })); return inc.load(d).problems; };
    const st = (phase, command) => ({ phase, do: 'd', command, why: 'w' });
    const full = (extra) => [st('containment', 'lockdown'), st('evidence', 'audit export f'), st('diagnosis', 'doctor'), st('recovery', 'doctor'), st('review', 'doctor')];
    assert.deepStrictEqual(mk(full()), []);
    assert.ok(mk([st('containment', 'logout A'), st('evidence', 'audit export f'), st('diagnosis', 'doctor'), st('recovery', 'doctor'), st('review', 'doctor')]).some((p) => /containment step must not delete/.test(p)));
    assert.ok(mk([st('containment', 'lockdown'), st('diagnosis', 'forget A'), st('evidence', 'audit export f'), st('recovery', 'doctor'), st('review', 'doctor')]).length > 0);
    assert.ok(mk([st('containment', 'lockdown'), st('evidence', 'audit export f'), st('diagnosis', 'doctor'), st('review', 'doctor')]).some((p) => /no step in the phase "recovery"/.test(p)));
});
test('the first step of a leak or takeover is containment and the audit log is saved before anything is changed', () => {
    for (const id of ['token-leak', 'panel-takeover', 'malicious-update', 'integrity-violation']) {
        const p = playbooks.find((x) => x.id === id);
        assert.strictEqual(p.steps[0].phase, 'containment'); assert.match(p.steps[0].command, /^lockdown/);
        const firstEvidence = p.steps.findIndex((s) => /^audit export/.test(s.command));
        const firstChange = p.steps.findIndex((s) => /^(web-token|api token revoke|logout|clean-room start|module remove|restore)/.test(s.command));
        assert.ok(firstEvidence >= 0 && firstEvidence < firstChange, id);
    }
});
