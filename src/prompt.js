/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const readline = require('readline');

function promptLine(question) {
    return new Promise((resolve) => {
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
        rl.question(question, (answer) => {
            rl.close();
            resolve(answer.trim());
        });
    });
}

// Reads a line without echoing it (passwords). Needs a real terminal.
function promptHidden(question) {
    return new Promise((resolve, reject) => {
        const stdin = process.stdin;

        if (!stdin.isTTY) {
            reject(new Error('A terminal is required to type a password.'));
            return;
        }

        process.stdout.write(question);
        stdin.setRawMode(true);
        stdin.resume();
        stdin.setEncoding('utf8');

        let value = '';

        const cleanup = () => {
            stdin.removeListener('data', onData);
            stdin.setRawMode(false);
            stdin.pause();
        };

        const onData = (chunk) => {
            for (const ch of chunk) {
                if (ch === '\u0003') { // Ctrl+C
                    cleanup();
                    process.stdout.write('\n');
                    process.exit(130);
                }
                if (ch === '\r' || ch === '\n') {
                    cleanup();
                    process.stdout.write('\n');
                    resolve(value);
                    return;
                }
                if (ch === '\u007f' || ch === '\b') {
                    value = value.slice(0, -1);
                    continue;
                }
                if (ch >= ' ') value += ch;
            }
        };

        stdin.on('data', onData);
    });
}

module.exports = { promptLine, promptHidden };
