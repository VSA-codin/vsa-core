/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Writes integrity-manifest.json (SHA-256 of every file that runs) next to package.json. Run it when a version is packed: "npm run manifest".
const fs = require('fs');
const path = require('path');
const { buildManifest, MANIFEST } = require('../src/integrity');

const root = path.join(__dirname, '..');
const manifest = buildManifest(root);
fs.writeFileSync(path.join(root, MANIFEST), JSON.stringify(manifest, null, 1) + '\n');
console.log('integrity manifest: ' + manifest.count + ' files, version ' + manifest.version);
