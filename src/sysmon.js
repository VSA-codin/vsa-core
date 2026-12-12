/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Reads the load of the machine the program runs on: free disk space, memory, uptime. Local reads only (os, fs);
// nothing is sent anywhere. Used by the panel and for one warning message when the disk is almost full.

const fs = require('fs');
const os = require('os');

const LOW_DISK_PERCENT = 10;
const LOW_DISK_BYTES = 1024 * 1024 * 1024;

// folder: where the data lives (its disk is the one that matters). Returns plain numbers; disk is null when unreadable.
function readSystem(folder, deps = {}) {
    const osApi = deps.os || os;
    const fsApi = deps.fs || fs;
    let disk = null;
    try {
        const st = fsApi.statfsSync(folder);
        const total = Number(st.blocks) * Number(st.bsize);
        const free = Number(st.bavail) * Number(st.bsize);
        if (Number.isFinite(total) && total > 0 && Number.isFinite(free)) disk = { totalBytes: total, freeBytes: free, freePercent: Math.round((free / total) * 1000) / 10 };
    } catch (err) { /* old Node or unreadable: no disk numbers */ }

    const totalMem = osApi.totalmem();
    const freeMem = osApi.freemem();
    return {
        disk,
        memory: { totalBytes: totalMem, freeBytes: freeMem, usedPercent: totalMem > 0 ? Math.round(((totalMem - freeMem) / totalMem) * 1000) / 10 : null },
        uptimeSeconds: Math.round(osApi.uptime()),
        load: osApi.loadavg().map((n) => Math.round(n * 100) / 100),
        cpus: osApi.cpus().length
    };
}

function diskIsLow(sys) {
    return Boolean(sys && sys.disk && (sys.disk.freePercent < LOW_DISK_PERCENT || sys.disk.freeBytes < LOW_DISK_BYTES));
}

module.exports = { readSystem, diskIsLow, LOW_DISK_PERCENT, LOW_DISK_BYTES };
