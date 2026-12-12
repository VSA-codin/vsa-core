/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// CSV for panel modules: a reader (RFC 4180 style: quotes, doubled quotes, CRLF or LF) and a cell writer that defuses spreadsheet formulas.
// The reader refuses text that is too large; it returns rows of strings and never evaluates anything.

function parseCsv(text, { maxBytes = 400000, maxRows = 6000 } = {}) {
    if (typeof text !== 'string') throw new Error('import: text is expected.');
    if (Buffer.byteLength(text, 'utf8') > maxBytes) throw new Error('import: at most ' + maxBytes + ' bytes.');
    const rows = []; let row = []; let cell = ''; let q = false;
    const src = text.replace(/^﻿/, '');
    for (let i = 0; i < src.length; i++) {
        const ch = src[i];
        if (q) { if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
        if (ch === '"' && cell === '') q = true;
        else if (ch === ',') { row.push(cell); cell = ''; }
        else if (ch === '\n' || ch === '\r') { if (ch === '\r' && src[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some((c) => c !== '')) rows.push(row); row = []; if (rows.length > maxRows) throw new Error('import: at most ' + maxRows + ' rows.'); }
        else cell += ch;
    }
    if (q) throw new Error('import: a quote was never closed.');
    row.push(cell); if (row.some((c) => c !== '')) rows.push(row);
    if (rows.length > maxRows) throw new Error('import: at most ' + maxRows + ' rows.');
    return rows;
}

function csvCell(v) {
    let s = v === null || v === undefined ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

module.exports = { parseCsv, csvCell };
