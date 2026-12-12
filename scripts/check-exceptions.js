/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Release gate (spec 12.21): fails when a security exception is expired or its review is overdue, when the registry or the risk cards are
// malformed, or when audit-allowlist.json and security-exceptions.json disagree. "npm run check" runs it.
const fs = require('fs');
const path = require('path');
const se = require('../src/security-exceptions');

const root = path.join(__dirname, '..');
const result = se.load(root);
let allow = null;
try { allow = JSON.parse(fs.readFileSync(path.join(root, 'audit-allowlist.json'), 'utf8')); } catch (err) { result.problems.push('audit-allowlist.json cannot be read'); }
if (allow) result.problems.push(...se.crossCheckAudit(result.exceptions, allow));
const block = se.blockers(result);
for (const e of result.exceptions) if (e.status === 'expiring') console.log('note: ' + e.id + ' expires in ' + e.daysLeft + ' day(s) (' + e.expires + '): ' + e.title);
if (block.length) { console.error('Security exceptions: BLOCKED\n  - ' + block.join('\n  - ')); process.exit(1); }
console.log('security exceptions: ' + result.exceptions.length + ' registered, none expired; ' + result.features.length + ' feature risk cards');
