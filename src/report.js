/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Anonymized reports (spec 4.12). Both are built here, on this machine, from data that already passed the redactor, and neither is ever sent
// anywhere by the program: the owner reads the preview and copies the text by hand.
//
// Certainty of a diagnostic entry (a plain mapping, stated in the report itself):
//   detected       the check ran and saw this (an ok or a fail from the check itself)
//   suspected      the check is a warning: something looks wrong but it is not proof
//   cannot check   the check did not run (for example the network checks with --offline)
// There is no line that says "everything is secure": a clean report only says that these checks found nothing.

const { redact } = require('./redact');

const certaintyOf = (r) => {
    if (/skipped|not checked|cannot check|not available/i.test(String(r.detail)) && r.status !== 'fail') return 'cannot check';
    return r.status === 'warn' ? 'suspected' : 'detected';
};

const NOTE = [
    'Anonymized by VSA Core on this machine. Logins, profile names it has seen, tokens, cookies, keys, Steam IDs, IP addresses, home folders and URL paths',
    'are replaced; a secret in an unusual shape could still get through, so read it before you share it. Nothing was sent anywhere.'
];

function header(title, meta) {
    const m = meta || {};
    return [
        '== ' + title + ' ==',
        'VSA Core ' + (m.version || '?') + ', Node ' + (m.nodeVersion || '?') + ', ' + (m.platform || '?') + (m.uptimeSeconds !== undefined ? ', up ' + Math.floor(m.uptimeSeconds / 60) + ' min' : '') + (m.accounts !== undefined ? ', ' + m.accounts + ' account(s)' : ''),
        ...NOTE,
        ''
    ];
}

// results: the list from src/doctor.js runChecks()
function doctorReport(results, meta) {
    const tag = { ok: 'OK  ', warn: 'WARN', fail: 'FAIL' };
    const body = results.map((r) => '[' + tag[r.status] + '] (' + certaintyOf(r) + ') ' + redact(r.name + ': ' + r.detail, { maxLine: 600 }));
    const failed = results.filter((r) => r.status === 'fail').length;
    const warned = results.filter((r) => r.status === 'warn').length;
    const cannot = results.filter((r) => certaintyOf(r) === 'cannot check').length;
    const summary = (failed ? failed + ' problem(s) detected. ' : 'No problem detected by these checks. ') + (warned ? warned + ' suspected issue(s). ' : '') + (cannot ? cannot + ' check(s) could not run. ' : '') + 'This is not a guarantee that the installation is secure.';
    return header('VSA Core diagnostic report', meta).concat(body, ['', summary]).join('\n');
}

// lines: the last log lines (the ring buffer of the panel)
function panelReport(lines, meta) {
    const shown = (Array.isArray(lines) ? lines : []).slice(-200).map((l) => redact(l, { maxLine: 600 }));
    return header('VSA Core report (recent log)', meta).concat(shown.length ? shown : ['(no log lines yet)']).join('\n');
}

module.exports = { doctorReport, panelReport, certaintyOf };
