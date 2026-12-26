/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const { redact } = require('./redact');

// Minimal logger. Output goes to stdout/stderr only (journald adds timestamps when run as a service, and it has its own size limit and
// rotation: nothing is written to a log file by this program). Every line passes the central redactor (src/redact.js) and is cut to one
// line of at most 1000 characters, so a page of HTML, a long URL or a stray token cannot end up in the log. Do not pass secrets to it anyway.
function createLogger(write = (line) => console.log(line), redactor = redact) {
    const emit = (level) => (message) => write('[' + level + '] ' + redactor(message));

    return {
        info: emit('INFO'),
        warn: emit('WARN'),
        error: emit('ERROR')
    };
}

// Keeps the last log lines in memory for the web panel (at most `max`, oldest dropped). Lines are redacted again here, so a line that
// reached the buffer another way is still safe to show or to copy. Nothing is written to disk.
function createRing(max = 200, redactor = redact) {
    const lines = [];

    return {
        push(line) {
            lines.push(redactor(line));
            if (lines.length > max) lines.splice(0, lines.length - max);
        },
        lines() {
            return lines.slice();
        },
        // Drops the lines for which fn(line) is true ("forget account"); returns how many.
        forget(fn) {
            const keep = lines.filter((l) => !fn(l));
            const dropped = lines.length - keep.length;
            lines.length = 0; lines.push(...keep);
            return dropped;
        }
    };
}

module.exports = { createLogger, createRing };
