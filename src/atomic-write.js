/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Durable atomic write (spec 12.28): the new content goes to a temporary file in the same folder, is flushed to the disk (fsync), the file
// is renamed over the old one, and the folder is flushed too. After a power cut or a crash the file is either the whole old content or the
// whole new one; never half of each. Readers never see the temporary name (it ends with ".tmp-PID", which backups skip).
// A rename cannot be made durable on Windows through Node, so the folder flush is skipped there (the file flush still happens).

const fs = require('fs');
const path = require('path');

function syncDir(dir) {
    if (process.platform === 'win32') return;
    try { const fd = fs.openSync(dir, 'r'); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } } catch (err) { /* best effort */ }
}

// text: string or Buffer. Returns nothing; throws on a failed write (the old file is untouched, the temporary file is removed).
function writeAtomic(file, text, { mode = 0o600 } = {}) {
    const dir = path.dirname(file);
    const tmp = file + '.tmp-' + process.pid;
    let fd = null;
    try {
        fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC, mode);
        fs.writeFileSync(fd, text);
        fs.fsyncSync(fd);
        fs.closeSync(fd); fd = null;
        try { fs.chmodSync(tmp, mode); } catch (err) { /* best effort */ }
        fs.renameSync(tmp, file);
    } catch (err) {
        if (fd !== null) { try { fs.closeSync(fd); } catch (e) { /* ignore */ } }
        try { fs.rmSync(tmp, { force: true }); } catch (e) { /* ignore */ }
        throw err;
    }
    syncDir(dir);
}

module.exports = { writeAtomic, syncDir };
