/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Minimal logger. Output goes to stdout/stderr only (journald adds timestamps
// when run as a service). Never pass secrets to it.
function createLogger(write = (line) => console.log(line)) {
    const emit = (level) => (message) => write('[' + level + '] ' + message);

    return {
        info: emit('INFO'),
        warn: emit('WARN'),
        error: emit('ERROR')
    };
}

// Keeps the last log lines in memory for the web panel. Lines are already
// masked by the code that logs them; nothing is written to disk.
function createRing(max = 200) {
    const lines = [];

    return {
        push(line) {
            lines.push(String(line));
            if (lines.length > max) lines.splice(0, lines.length - max);
        },
        lines() {
            return lines.slice();
        }
    };
}

module.exports = { createLogger, createRing };
