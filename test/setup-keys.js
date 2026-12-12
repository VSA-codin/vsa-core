/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Loaded by "npm test" (node --test --require ./test/setup-keys.js): tests must never create keys in the real home folder.
const fs = require('fs');
const os = require('os');
const path = require('path');

if (!process.env.VSA_KEY_DIR) {
    process.env.VSA_KEY_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-test-keys-'));
    process.on('exit', () => { try { fs.rmSync(process.env.VSA_KEY_DIR, { recursive: true, force: true }); } catch (err) { /* ignore */ } });
}
