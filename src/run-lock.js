/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// One running service per data folder, and a restore that cannot run under a running service.
// The lock is a small file "<data folder>/.service.lock" holding the process id. A lock whose process no longer exists
// (a crash, a power cut, a restarted container) is stale and is replaced. This is a guard against mistakes, not a security
// boundary: someone who can write to the folder can delete the file.

const fs = require('fs');
const path = require('path');

const NAME = '.service.lock';

function alive(pid) {
    if (!Number.isInteger(pid) || pid <= 0) return false;
    try { process.kill(pid, 0); return true; } catch (err) { return err && err.code === 'EPERM'; }
}

function read(file) {
    try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        return Number.isInteger(parsed.pid) ? parsed : null;
    } catch (err) { return null; }
}

// Returns { pid } when a different live process holds the lock in `dir`, otherwise null.
function holder(dir, self = process.pid) {
    const found = read(path.join(dir, NAME));
    return found && found.pid !== self && alive(found.pid) ? { pid: found.pid } : null;
}

// Takes the lock or throws. Returns { release }.
function acquire(dir, self = process.pid) {
    const file = path.join(dir, NAME);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, 0o600);
            try { fs.writeFileSync(fd, JSON.stringify({ pid: self, at: new Date().toISOString() }) + '\n'); } finally { fs.closeSync(fd); }
            let released = false;
            return { release() { if (released) return; released = true; const mine = read(file); if (mine && mine.pid === self) { try { fs.unlinkSync(file); } catch (err) { /* gone */ } } } };
        } catch (err) {
            if (!err || err.code !== 'EEXIST') throw err;
            const other = holder(dir, self);
            if (other) throw Object.assign(new Error('Another vsa-idle (process ' + other.pid + ') is already running with this data folder.'), { code: 'ELOCKED', pid: other.pid });
            try { fs.unlinkSync(file); } catch (e) { /* retried below */ }
        }
    }
    throw Object.assign(new Error('Could not take the lock file ' + file + '.'), { code: 'ELOCKED' });
}

module.exports = { acquire, holder, NAME };
