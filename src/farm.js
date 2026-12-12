/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Pure planning for card farming. No I/O here.
//
// Rule used (an assumption, not verified against Steam): every game that still
// has card drops left is played, up to `simultaneous` at once (Steam's limit is
// 32). Games with more recorded hours go first, because they are the ones that
// have already passed Steam's playtime requirement for drops. The caller
// re-reads the badge page regularly, so finished games drop out of the list.

function planFarm(badges, { owned = null, excluded = [], simultaneous = 32 } = {}) {
    const skip = new Set(excluded);
    const ownedSet = owned ? new Set(owned) : null;

    return badges
        .filter((b) => b && Number.isInteger(b.appid) && b.appid > 0)
        .filter((b) => Number.isInteger(b.dropsRemaining) && b.dropsRemaining > 0)
        .filter((b) => !skip.has(b.appid))
        .filter((b) => !ownedSet || ownedSet.has(b.appid))
        .sort((a, b) => (b.hours || 0) - (a.hours || 0) || a.appid - b.appid)
        .slice(0, simultaneous)
        .map((b) => b.appid);
}

function totalDrops(badges, excluded = []) {
    const skip = new Set(excluded);
    return badges
        .filter((b) => b && b.dropsRemaining > 0 && !skip.has(b.appid))
        .reduce((sum, b) => sum + b.dropsRemaining, 0);
}

module.exports = { planFarm, totalDrops };
