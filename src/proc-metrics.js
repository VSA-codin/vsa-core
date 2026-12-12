/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Memory and CPU time of a module's process, read from /proc (Linux only; elsewhere the answer is null and the panel says "not measured").
// It sums the process and everything started under it (a module in the system sandbox runs below the sandbox helper). It reads numbers only: no command line,
// no environment, no file list of the process. The figures are a sample, not a promise: resident memory counts shared pages in each process.

const fs = require('fs');

const CLOCK_TICKS = 100; // Linux USER_HZ; fixed at 100 on every platform Node runs on
const MAX_PROCS = 64;

// readFile(path) -> string, readDir(path) -> [names]; both injectable so the parsing can be tested without /proc.
function sample(pid, { readFile = (p) => fs.readFileSync(p, 'utf8'), readDir = (p) => fs.readdirSync(p), platform = process.platform } = {}) {
    if (platform !== 'linux' || !Number.isInteger(pid) || pid < 2) return null;
    const seen = new Set(); const queue = [pid];
    let rssKb = 0; let ticks = 0;
    while (queue.length && seen.size < MAX_PROCS) {
        const p = queue.shift();
        if (seen.has(p)) continue;
        let stat; let status;
        try { stat = readFile('/proc/' + p + '/stat'); status = readFile('/proc/' + p + '/status'); } catch (err) { continue; } // it ended while we looked
        // /proc/PID/stat: "pid (name) state ppid ..." and the name may contain spaces and brackets: read after the LAST ")"
        const rest = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
        const ut = Number(rest[11]); const st = Number(rest[12]);
        if (!Number.isFinite(ut) || !Number.isFinite(st)) continue;
        ticks += ut + st;
        const m = /^VmRSS:\s+(\d+)\s+kB/m.exec(status);
        if (m) rssKb += Number(m[1]);
        seen.add(p);
        try { for (const tid of readDir('/proc/' + p + '/task')) { if (!/^\d+$/.test(tid)) continue; let kids = ''; try { kids = readFile('/proc/' + p + '/task/' + tid + '/children'); } catch (err) { /* no such file here */ } for (const k of kids.split(/\s+/)) if (/^\d+$/.test(k)) queue.push(Number(k)); } } catch (err) { /* no tasks to read */ }
    }
    if (!seen.size) return null;
    return { rssBytes: rssKb * 1024, cpuSeconds: Math.round(ticks / CLOCK_TICKS * 100) / 100, processes: seen.size };
}

module.exports = { sample, CLOCK_TICKS, MAX_PROCS };
