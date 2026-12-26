/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// steam-user 5.3.0 (the newest version) fails on an app that Steam sends without its data ("buffer" is null, for example an
// app that needs an access token): "Cannot read properties of null (reading 'toString')" in components/apps.js. The error is
// thrown inside a callback, so the request for the apps of the account's licenses never finishes, "ownershipCached" is never
// emitted and the account stays on "Nothing to play yet" (found live: three accounts, always the same ones).
//
// The fix: an app without data is stored without "appinfo" instead of throwing. Nothing else changes. It is applied to the
// installed file after every "npm install" (package.json "postinstall") and checked again when the program starts.

const fs = require('fs');
const path = require('path');

const MARK = '/* vsa-core: app without data */';
const READ = "let appInfoVdf = app.buffer.toString('utf8');";
const READ_FIXED = "let appInfoVdf = app.buffer ? app.buffer.toString('utf8') : ''; " + MARK;
const PARSE = 'appinfo: VDF.parse(appInfoVdf).appinfo';
const PARSE_FIXED = 'appinfo: appInfoVdf ? VDF.parse(appInfoVdf).appinfo : undefined';

function count(text, part) {
    return text.split(part).length - 1;
}

function isPatched(text) {
    return text.includes(MARK) && !text.includes(READ);
}

// Returns { text, changed } or { error }. Refuses anything that does not look exactly like steam-user 5.3.0.
function patchText(text) {
    if (isPatched(text)) return { text, changed: false };
    if (count(text, READ) !== 2 || count(text, PARSE) !== 2) {
        return { error: 'components/apps.js does not look like steam-user 5.3.0 (expected 2 places to fix, found ' + count(text, READ) + ' and ' + count(text, PARSE) + ')' };
    }
    return { text: text.split(READ).join(READ_FIXED).split(PARSE).join(PARSE_FIXED), changed: true };
}

function appsFile() {
    return path.join(path.dirname(require.resolve('steam-user/package.json')), 'components', 'apps.js');
}

// Patches the installed file. Returns 'patched', 'already' or an error text.
function patchInstalled(file = appsFile()) {
    let text;
    try {
        text = fs.readFileSync(file, 'utf8');
    } catch (err) {
        return 'cannot read ' + file + ' (' + (err.code || 'error') + ')';
    }
    const result = patchText(text);
    if (result.error) return result.error;
    if (!result.changed) return 'already';
    fs.writeFileSync(file, result.text);
    return 'patched';
}

function installedIsPatched(file = appsFile()) {
    try {
        return isPatched(fs.readFileSync(file, 'utf8'));
    } catch (err) {
        return false;
    }
}

module.exports = { patchText, isPatched, patchInstalled, installedIsPatched, appsFile };
