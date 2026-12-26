/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// How many modules config.json may list (the bundled ones you switch on count too). It was 8 when there were eight bundled modules; there are
// more than 25 now. Every running module is a process of its own (a few tens of MB when idle), so the number is a safety stop, not a promise that
// a small machine can run that many: the Observatory in the panel shows what each one uses.
const MAX_MODULES = 40;

module.exports = { MAX_MODULES };
