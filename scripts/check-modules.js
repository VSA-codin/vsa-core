/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Syntax check of every JavaScript file of the bundled modules, and a look at every module.json (valid JSON, an id that matches the folder).
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..', 'modules');
let bad = 0; let files = 0;
function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) walk(full);
        else if (e.name.endsWith('.js')) {
            files++;
            const r = spawnSync(process.execPath, ['--check', full], { encoding: 'utf8' });
            if (r.status !== 0) { bad++; console.error(r.stderr); }
        }
    }
}
walk(root);
for (const e of fs.readdirSync(root, { withFileTypes: true })) {
    if (!e.isDirectory() || e.name === '_shared') continue;
    const manifest = path.join(root, e.name, 'module.json');
    if (!fs.existsSync(manifest)) continue;
    try {
        const m = JSON.parse(fs.readFileSync(manifest, 'utf8'));
        if (m.id !== e.name) { bad++; console.error(manifest + ': id "' + m.id + '" does not match the folder name'); }
    } catch (err) { bad++; console.error(manifest + ': ' + err.message); }
}
if (bad) { console.error(bad + ' problem(s) in the modules.'); process.exit(1); }
console.log('modules: ' + files + ' files OK');
