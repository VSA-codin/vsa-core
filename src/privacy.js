/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// A Steam login name is half of a credential, so logs show a masked form:
// "vsampleaccount" -> "vs***t".
function maskLogin(login) {
    const s = String(login || '');
    if (s.length <= 3) return '***';
    return s.slice(0, 2) + '***' + s.slice(-1);
}

module.exports = { maskLogin };
