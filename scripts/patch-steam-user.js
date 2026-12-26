/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Runs after "npm install" (see package.json "postinstall"). Never fails the install: it says what it did.
try {
    const result = require('../src/steam-user-patch').patchInstalled();
    if (result === 'patched') console.log('vsa-core: fixed steam-user for apps without data (see src/steam-user-patch.js).');
    else if (result !== 'already') console.log('vsa-core WARNING: steam-user was not fixed: ' + result + '. Some accounts may stay on "Nothing to play yet".');
} catch (err) {
    console.log('vsa-core WARNING: steam-user was not fixed: ' + (err && err.message ? err.message : 'error'));
}
