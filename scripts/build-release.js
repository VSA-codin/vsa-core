/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';
// Builds the release zip the same way every time and writes its provenance next to it:
//   node scripts/build-release.js OUT.zip [--log "note"]
// Run `node scripts/make-manifest.js` first (the manifest is part of the zip). With --log the release is added to release-log.json.
const fs = require('fs');
const path = require('path');
const rl = require('../src/release-log');

const root = path.join(__dirname, '..');
const out = process.argv[2];
if (!out || out.startsWith('--')) { console.error('Usage: node scripts/build-release.js OUT.zip [--log "note"]'); process.exit(2); }
const li = process.argv.indexOf('--log');
const built = rl.buildZip(root);
const prov = rl.provenance(root, built.zip, { name: path.basename(out) });
fs.writeFileSync(out, built.zip);
fs.writeFileSync(out.replace(/\.zip$/, '') + '.provenance.json', JSON.stringify(prov, null, 2) + '\n');
console.log(path.basename(out) + ': ' + built.files + ' files, sha256 ' + prov.artifact.sha256);
if (li >= 0) { const e = rl.appendEntry(root, { version: prov.source.version, artifactSha256: prov.artifact.sha256, manifestSha256: prov.source.manifestSha256, note: process.argv[li + 1] || '' }); console.log('release-log.json: added ' + e.version + ' (' + e.hash.slice(0, 12) + ')'); }
