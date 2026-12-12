/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Per-account settings: a few global settings can be overridden for one login.
// effective() is pure so it can be checked without Steam.

// config: validated global config. override: { persona, farmEnabled, rotateHours, batchSize, mode, selectedApps } (all optional).
// Returns the config one Idler should use. The games to play (mode, selectedApps) can be overridden per account; excludeApps stays global.
// extraExcluded: app IDs that must not be played for this account (finished goals).
function effective(config, override, extraExcluded) {
    const o = override || {};
    const extra = Array.isArray(extraExcluded) ? extraExcluded : [];
    return Object.assign({}, config, {
        persona: o.persona === undefined ? config.persona : o.persona,
        idle: Object.assign({}, config.idle, {
            rotateHours: o.rotateHours === undefined ? config.idle.rotateHours : o.rotateHours,
            batchSize: o.batchSize === undefined ? config.idle.batchSize : o.batchSize,
            mode: o.mode === undefined ? config.idle.mode : o.mode,
            selectedApps: o.selectedApps === undefined ? config.idle.selectedApps : o.selectedApps,
            excludeApps: extra.length ? [...new Set([...config.idle.excludeApps, ...extra])] : config.idle.excludeApps,
            activeHours: o.activeHours === undefined ? (config.idle.activeHours || null) : o.activeHours
        }),
        farm: Object.assign({}, config.farm, {
            enabled: o.farmEnabled === undefined ? config.farm.enabled : o.farmEnabled,
            // per account: games never farmed here, and a priority list that replaces the global one
            excluded: Array.isArray(o.farmExclude) ? o.farmExclude : [],
            priority: Array.isArray(o.farmPriority) ? o.farmPriority : (config.farm.priority || [])
        })
    });
}

// What changed between two effective configs, so only the needed Idler call is made
// (each of applyFarm / applySettings replans the rotation).
function withoutHours(idle) {
    return Object.assign({}, idle, { activeHours: undefined });
}

function changes(prev, next) {
    return {
        persona: prev.persona !== next.persona,
        farm: JSON.stringify(prev.farm) !== JSON.stringify(next.farm),
        // active hours are applied by the once-a-minute check, they must not restart the rotation
        idle: JSON.stringify(withoutHours(prev.idle)) !== JSON.stringify(withoutHours(next.idle))
    };
}

module.exports = { effective, changes };
