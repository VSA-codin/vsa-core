/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// The data-format registry (spec 12.30). The data folder carries a format number (data-format.json). Format 1 is everything written
// up to version 0.63.0. A change to how a state file is laid out gets the next number and a migration here, never an edit in place:
//
//   { id: 'f2-example', from: 1, to: 2, title: 'what changes, for a person to read',
//     removes: [],                      // files this migration deletes (anything not listed here may not disappear)
//     migrate(ctx) { ... } }            // works on a COPY (ctx.dir); ctx.readJson / writeJson / readText / writeText / exists / list / remove
//
// A migration may not open sealed files (the engine cannot unseal them) and may not produce a plain token. package.json carries
// "vsaDataFormat": the same number as CURRENT_FORMAT (a test keeps them equal), so that an update check can see a coming migration
// without running the new code.

const CURRENT_FORMAT = 1;
const MIGRATIONS = Object.freeze([]);

module.exports = { CURRENT_FORMAT, MIGRATIONS };
