/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Clean Room state (spec 12.31): after the program was restored on a new machine, or after a break-in, nothing that came from the old
// installation is trusted until a person has looked at it. While the state is on, the service does not start any module that the owner
// installed or listed in the config (only the modules shipped inside the program are started). The state ends only with
// "vsa-idle clean-room release" on this machine. The flag is a private file; a damaged file counts as ON (never as "released").

const fs = require('fs');
const path = require('path');

const FILE = 'clean-room.json';
const clean = (v, n) => String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);

function createCleanRoom({ dir, now = Date.now }) {
    const file = path.join(dir, FILE);
    function read() {
        let text;
        try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return e.code === 'ENOENT' ? null : { damaged: true, since: null, steps: {} }; }
        try { const j = JSON.parse(text); return j && j.v === 1 ? j : { damaged: true, since: null, steps: {} }; } catch (e) { return { damaged: true, since: null, steps: {} }; }
    }
    const active = () => read() !== null;
    function start({ reason = '', steps = {} } = {}) {
        require('./atomic-write').writeAtomic(file, JSON.stringify({ v: 1, since: new Date(now()).toISOString(), reason: clean(reason, 200), steps }, null, 1) + '\n');
    }
    function release() { try { fs.rmSync(file, { force: true }); return true; } catch (e) { return false; } }
    return { read, active, start, release, file };
}

// The module list a clean room allows: only modules whose folder is one of the shipped ones. -> { keep, skipped }
function onlyShipped(list, shippedFolders, same) {
    const keep = [];
    const skipped = [];
    for (const m of list) {
        if (m && typeof m.path === 'string' && shippedFolders.some((f) => same(m.path, f))) keep.push(m);
        else skipped.push(m && typeof m.path === 'string' ? path.basename(m.path) : '?');
    }
    return { keep, skipped };
}

module.exports = { createCleanRoom, onlyShipped, FILE };
