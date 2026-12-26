/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Pure functions for spec 23.4: giving a preset a target, turning it into an account-group document, simulating what it means, and
// reporting where assignments disagree. Nothing here runs a preset or writes configuration: the owner imports the group document with
// `vsa-idle groups import --file FILE` (the program shows the differences first and writes only with --yes).

const GROUP_KIND = Object.freeze({ general: 'main', light: 'secondary', schedule: 'custom', selection: 'custom', farming: 'farming', custom: 'custom' });
const TARGET_RE = /^(?:group:([^\u0000-\u001f]{1,24})|account:([0-9a-f]{16}))$/;
// The program's own defaults (src/config.js DEFAULTS at 0.90.0); the simulation uses them for what a preset leaves unset.
const DEFAULTS = Object.freeze({ batchSize: 32, rotateHours: 6 });
const RESERVED = (name) => name in Object.prototype;

function parseTarget(target) {
    const m = typeof target === 'string' ? TARGET_RE.exec(target) : null;
    if (!m) return null;
    if (m[1] !== undefined) { const name = m[1].trim(); return name && !RESERVED(name) ? { type: 'group', id: name } : null; }
    return { type: 'account', id: m[2] };
}

// preset settings { idle, farm } -> the flat settings of an account group. Keys a group cannot hold are listed in `dropped`.
function toGroupSettings(settings) {
    const out = {}; const dropped = [];
    const idle = settings.idle || {}; const farm = settings.farm || {};
    for (const k of ['mode', 'selectedApps', 'batchSize', 'rotateHours']) if (idle[k] !== undefined) out[k] = idle[k];
    if (idle.activeHours) out.activeHours = idle.activeHours;
    if (idle.activeHours === null) dropped.push('idle.activeHours (null: a group cannot clear the global hours)');
    if (idle.excludeApps !== undefined) dropped.push('idle.excludeApps (global only)');
    if (farm.enabled !== undefined) out.farmEnabled = farm.enabled;
    if (farm.simultaneous !== undefined) dropped.push('farm.simultaneous (global only)');
    if (farm.recheckMinutes !== undefined) dropped.push('farm.recheckMinutes (global only)');
    return { settings: out, dropped };
}

// -> { text, dropped }: a document for `vsa-idle groups import` (format vsa-core-groups, version 1).
function groupDocument(preset, name) {
    const t = parseTarget('group:' + name);
    if (!t) throw new RangeError('a group name is 1 to 24 characters and not a reserved word');
    const { settings, dropped } = toGroupSettings(preset.settings);
    if (!Object.keys(settings).length) throw new RangeError('nothing in this preset can be set on a group');
    const doc = { format: 'vsa-core-groups', formatVersion: 1, groups: { [t.id]: { kind: GROUP_KIND[preset.category] || 'custom', settings } } };
    return { text: JSON.stringify(doc, null, 2) + '\n', dropped };
}

function windowHours(a) {
    if (!a) return 24;
    const m = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
    const d = m(a.to) - m(a.from);
    return (d > 0 ? d : d + 1440) / 60;
}

// Arithmetic on the preset's own numbers. It is NOT a measurement and not a promise about what Steam will do.
function simulate(settings, { games }) {
    if (!Number.isInteger(games) || games < 1 || games > 50000) throw new RangeError('games must be a whole number from 1 to 50000');
    const idle = settings.idle || {};
    const batch = idle.batchSize || DEFAULTS.batchSize;
    const rotate = idle.rotateHours || DEFAULTS.rotateHours;
    let list = games; let basis = 'all games';
    if (idle.mode === 'selected') { list = Math.min(games, (idle.selectedApps || []).length); basis = 'selected games (at most; games the account does not own are skipped)'; }
    else if (idle.excludeApps) { list = Math.max(0, games - idle.excludeApps.length); basis = 'all games minus the excluded ones'; }
    const batches = Math.ceil(list / batch);
    const cycleHours = batches * rotate;
    const active = windowHours(idle.activeHours === undefined ? null : idle.activeHours);
    const playHoursPerGameDay = list === 0 ? 0 : Math.round(Math.min(active, active * Math.min(batch, list) / list) * 100) / 100;
    const advice = [];
    if (list === 0) advice.push('No game would be played.');
    if (cycleHours > 168) advice.push('One full rotation takes more than a week (' + Math.round(cycleHours) + ' h).');
    if (batch === 32 && list >= 32) advice.push('A batch of 32 is the largest allowed; a smaller batch plays fewer games at once (memory use is not measured here).');
    if (active < 6) advice.push('The active window is shorter than 6 hours a day.');
    if (settings.farm && settings.farm.enabled === true && idle.mode === 'selected') advice.push('Farming is on while only selected games are idled; farming plays the games with card drops regardless of this selection.');
    return { basis, games: list, batchSize: batch, rotateHours: rotate, batches, cycleHours, activeHoursPerDay: active, hoursPerGamePerDay: playHoursPerGameDay, advice, note: 'Calculated from the preset and the game count you entered; not measured. Rules: fixed list in this module, nothing learned.' };
}

// assignments: [{ target, presetId }]; presetOf(id) -> preset or undefined. Reports (a) assignments whose preset is gone and (b) an account
// target and a group target that set the same key to different values (the account's own setting wins IF the account is in that group).
function conflicts(assignments, presetOf) {
    const out = [];
    const flat = [];
    for (const a of assignments) {
        const p = presetOf(a.presetId);
        const t = parseTarget(a.target);
        if (!p || !t) { out.push({ kind: 'dangling', target: a.target, detail: 'the preset or the target no longer exists' }); continue; }
        flat.push({ a, t, s: toGroupSettings(p.settings).settings, name: p.name });
    }
    for (const acc of flat.filter((x) => x.t.type === 'account')) {
        for (const grp of flat.filter((x) => x.t.type === 'group')) {
            const keys = Object.keys(acc.s).filter((k) => k in grp.s && JSON.stringify(acc.s[k]) !== JSON.stringify(grp.s[k]));
            if (keys.length) out.push({ kind: 'override-if-member', account: acc.t.id, group: grp.t.id, keys, detail: 'if this account is in group "' + grp.t.id + '", its own preset "' + acc.name + '" wins for: ' + keys.join(', ') });
        }
    }
    return out;
}

module.exports = { parseTarget, toGroupSettings, groupDocument, simulate, conflicts, GROUP_KIND, DEFAULTS };
