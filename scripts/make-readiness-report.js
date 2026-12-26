/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
// Writes docs/PUBLIC-READINESS-REPORT.md and docs/RELEASE-CHECKLIST.md from src/release-gate.js. A test compares both files with this output.
const fs = require('fs');
const path = require('path');
const gate = require('../src/release-gate');
const ROOT = path.join(__dirname, '..');
function render() { const ev = gate.evaluate(ROOT, { today: '2000-01-01', waivers: {}, attestations: {} }); return { report: gate.renderReport(ev), checklist: gate.renderChecklist(ev) }; }
if (require.main === module) {
    const r = render();
    fs.writeFileSync(path.join(ROOT, 'docs', 'PUBLIC-READINESS-REPORT.md'), r.report);
    fs.writeFileSync(path.join(ROOT, 'docs', 'RELEASE-CHECKLIST.md'), r.checklist);
    console.log('Wrote docs/PUBLIC-READINESS-REPORT.md and docs/RELEASE-CHECKLIST.md');
}
module.exports = { render };
