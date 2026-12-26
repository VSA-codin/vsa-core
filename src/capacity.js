/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Resource and request report (spec 12.61): the measurements this machine actually gives (memory, load, disk, this process), the limits of each
// resource profile, and the pause thresholds those limits imply on THIS machine. It does not predict how many accounts the machine can run: that depends
// on Steam, the network and the games, and no measurement here covers it. Every number is either measured now or a configured limit, and says which.

const { PROFILES } = require('./resource-governor');

function report({ sys, profile = 'balanced', accounts = null, procRss = process.memoryUsage().rss, now = new Date() }) {
    const p = PROFILES[profile];
    if (!p) throw new Error('unknown profile "' + profile + '"');
    const mem = sys && sys.memory ? sys.memory : null;
    const load = sys && Array.isArray(sys.load) ? sys.load : null;
    const cpus = sys && Number.isInteger(sys.cpus) ? sys.cpus : null;
    const rows = [];
    const row = (what, value, kind, note = '') => rows.push({ what, value, kind, note });
    row('profile', profile, 'configured');
    row('memory used now', mem && mem.usedPercent !== null ? mem.usedPercent + ' %' : 'unknown', 'measured now');
    row('memory pause / resume at', p.memPause + ' % / ' + p.memResume + ' %', 'configured limit', mem && mem.usedPercent !== null ? (mem.usedPercent >= p.memPause ? 'already above the pause level: starts would wait' : 'below the pause level') : '');
    row('load average (1/5/15 min) now', load ? load.join(' / ') : 'unknown', 'measured now');
    row('load pause / resume at (1 min)', p.loadPause + ' / ' + p.loadResume, 'configured limit', cpus ? 'a load of ' + cpus + ' means every one of this machine\'s ' + cpus + ' core(s) is busy' : '');
    row('disk free', sys && sys.disk ? sys.disk.freePercent + ' % (' + Math.round(sys.disk.freeBytes / 1048576) + ' MB)' : 'unknown', 'measured now');
    row('this process (resident memory)', Math.round(procRss / 1048576) + ' MB', 'measured now', accounts ? 'with ' + accounts + ' account(s) known; this is the whole process, not a per-account figure' : '');
    row('accounts started one after another, gap', (p.startGapMs / 1000) + ' s', 'configured limit');
    row('modules starting at once', String(p.maxModulesStartingAtOnce), 'configured limit');
    row('module internet requests per minute (all modules, broker)', String(p.brokerPerMinute), 'configured limit', 'plus the broker\'s own per-endpoint gaps, caches and a 15 minute pause after a "too many requests" answer');
    // Warnings come from the measured readings and the configured limits only; none of them predicts how many accounts will fit.
    const warnings = [];
    if (mem && mem.usedPercent !== null && mem.usedPercent >= p.memPause) warnings.push('memory use is already at or above this profile\'s pause level (' + p.memPause + ' %): new work is held');
    if (load && cpus && load[0] >= p.loadPause) warnings.push('the 1-minute load average is at or above this profile\'s pause level (' + p.loadPause + ')');
    if (sys && sys.disk && sys.disk.freePercent < 10) warnings.push('less than 10 % of the disk is free');
    if (mem && Number.isFinite(mem.totalBytes) && mem.totalBytes < 1.2 * 1073741824 && profile === 'performance') warnings.push('this machine has less than 1.2 GB of memory: the Performance profile starts accounts faster than the machine may cope with; Conservative is the safer choice here');
    if (cpus === 1 && profile === 'performance') warnings.push('this machine has one CPU core: the Performance profile is likely too eager');
    return { at: now.toISOString(), warnings, rows, note: 'No number of accounts is promised. "measured now" is one reading, not a trend (the resource-history module keeps history). A host that is at its limits shows it here before accounts suffer.' };
}

module.exports = { report };
