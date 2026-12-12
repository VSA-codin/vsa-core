/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Turns text from the outside world (store pages, news posts) into plain, safe text. The panel also sets text with textContent only;
// this is the second line: nothing here ever returns markup that would be run.

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

function plainText(input, max = 600) {
    let s = String(input === null || input === undefined ? '' : input);
    s = s.replace(/<(script|style)[\s\S]*?<\/\1\s*>/gi, ' ')
        .replace(/<!--[\s\S]*?-->/g, ' ')
        .replace(/<[^>]*>/g, ' ')                                   // HTML tags
        .replace(/\{STEAM_CLAN_(IMAGE|LOC_IMAGE)\}\S*/g, ' ')       // images of Steam posts
        .replace(/\[\/?[A-Za-z*][A-Za-z0-9]*(?:=[^\]]*)?\]/g, ' ')  // BBCode such as [b], [url=...], [/p]
        .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, name) => {
            const key = name.toLowerCase();
            if (Object.prototype.hasOwnProperty.call(ENTITIES, key)) return ENTITIES[key];
            const code = key.startsWith('#x') ? parseInt(key.slice(2), 16) : (key.startsWith('#') ? parseInt(key.slice(1), 10) : NaN);
            return Number.isFinite(code) && code > 31 && code < 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : ' ';
        })
        .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, ' ') // control and direction-changing characters
        .replace(/\s+/g, ' ')
        .trim();
    if (s.length > max) s = s.slice(0, max - 1).trimEnd() + '…';
    return s;
}

// A short label typed by the owner: no control characters, trimmed, limited.
function cleanLabel(input, max = 60) {
    return String(input === null || input === undefined ? '' : input).replace(/[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

// An AppID: a positive whole number that fits Steam's range. Accepts a number or digits in a string, nothing else.
function parseAppId(value) {
    const n = typeof value === 'number' ? value : (typeof value === 'string' && /^\d{1,10}$/.test(value.trim()) ? Number(value.trim()) : NaN);
    return Number.isSafeInteger(n) && n > 0 && n <= 2147483647 ? n : null;
}

module.exports = { plainText, cleanLabel, parseAppId };
