/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Steam login names are credentials-adjacent: anyone who knows one only needs
// the password. Logs (journald, cron files, pasted bug reports) therefore show
// a masked form: "vsampleaccount" -> "vs***t".
function maskLogin(login) {
    const s = String(login || '');
    if (s.length <= 3) return '***';
    return s.slice(0, 2) + '***' + s.slice(-1);
}

module.exports = { maskLogin };
