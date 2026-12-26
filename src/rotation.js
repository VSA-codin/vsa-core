/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Pure helpers for choosing which games to "play" next. No I/O here.

// Which games take part in the rotation.
//  mode "all" (default): every owned real game (PICS app type "game") that is not
//    excluded. Tools, DLC, soundtracks, demos and apps with unknown type are left
//    out. Sorted by app ID so batches are stable.
//  mode "selected": only the games you chose, in the order you chose them,
//    and only those this account owns. You picked them, so no type filter.
function selectGames(ownedAppids, picsApps, excluded = [], selection = {}) {
    const skip = new Set(excluded);

    if (selection.mode === 'selected') {
        const owned = new Set(ownedAppids);
        const seen = new Set();
        return (selection.selectedApps || []).filter((appid) => {
            if (seen.has(appid) || skip.has(appid) || !owned.has(appid)) return false;
            seen.add(appid);
            return true;
        });
    }

    return ownedAppids
        .filter((appid) => {
            if (skip.has(appid)) return false;
            const type = picsApps &&
                picsApps[appid] &&
                picsApps[appid].appinfo &&
                picsApps[appid].appinfo.common &&
                picsApps[appid].appinfo.common.type;
            return typeof type === 'string' && type.toLowerCase() === 'game';
        })
        .sort((a, b) => a - b);
}

function makeBatches(appids, size) {
    const batches = [];
    for (let i = 0; i < appids.length; i += size) {
        batches.push(appids.slice(i, i + size));
    }
    return batches;
}

// Decides which batch should be playing.
//  - advance=true  : the rotation timer fired, move to the next batch.
//  - advance=false : (re)start. Keep the saved batch unless its time is up, so
//                    restarts and reconnects do not skip batches.
// Returns { batchIndex, rotatedAt, changed } or null when there is nothing to play.
function chooseBatch({ batches, state, now, intervalMs, advance = false }) {
    if (batches.length === 0) return null;

    const saved = state &&
        Number.isInteger(state.batchIndex) &&
        state.batchIndex >= 0 &&
        state.batchIndex < batches.length &&
        Number.isFinite(state.rotatedAt)
        ? state
        : null;

    if (!saved) {
        return { batchIndex: 0, rotatedAt: now, changed: true };
    }

    if (advance || now - saved.rotatedAt >= intervalMs) {
        return { batchIndex: (saved.batchIndex + 1) % batches.length, rotatedAt: now, changed: true };
    }

    return { batchIndex: saved.batchIndex, rotatedAt: saved.rotatedAt, changed: false };
}

module.exports = { selectGames, makeBatches, chooseBatch };
