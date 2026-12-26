/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Writes release-results.json from the TAP summary of a finished `npm test` run: node scripts/record-release-results.js FILE
// The file says what the maintainer's build saw before packing. It is shown by `vsa-idle evidence` as RELEASE and says nothing about the machine it is installed on.

const fs = require('fs');
const path = require('path');

const file = process.argv[2];
if (!file) { console.error('Usage: node scripts/record-release-results.js TAP_OUTPUT_FILE'); process.exit(2); }
const text = fs.readFileSync(file, 'utf8');
const get = (name) => { const m = new RegExp('^# ' + name + ' (\\d+)', 'm').exec(text); return m ? Number(m[1]) : null; };
const out = { version: require('../package.json').version, madeAt: new Date().toISOString(), node: process.version, platform: process.platform + '/' + process.arch, tests: get('tests'), pass: get('pass'), fail: get('fail') };
if ([out.tests, out.pass, out.fail].some((n) => n === null)) { console.error('The file has no "# tests / # pass / # fail" summary: the run did not finish.'); process.exit(1); }
fs.writeFileSync(path.join(__dirname, '..', 'release-results.json'), JSON.stringify(out, null, 2) + '\n');
console.log('release-results.json: ' + out.pass + ' of ' + out.tests + ' passed (' + out.fail + ' failed) for ' + out.version);
