/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// The narrow broker behind the read-only capability `resourceRead` (spec 23.5). A module gets a few numbers about the machine and about
// this program; it gets no path, no process list, no environment and no file access. Every value is a number or a short fixed word, and
// a value the platform does not give is null (never a made-up 0). Nothing here is stored or sent.

const fs = require('fs');

const num = (v) => (Number.isFinite(v) && v >= 0 ? v : null);

// cgroup v2 limits of a container, when this runs in one. Reads only the three fixed files; "max" means no limit.
function readCgroup(readFile) {
    const get = (f) => { try { return String(readFile('/sys/fs/cgroup/' + f, 'utf8')).trim().slice(0, 64); } catch (e) { return null; } };
    const mem = get('memory.max'); const cur = get('memory.current'); const cpu = get('cpu.max');
    if (mem === null && cur === null && cpu === null) return { present: false, memoryLimitBytes: null, memoryCurrentBytes: null, cpuLimitCores: null };
    const n = (s) => (s !== null && /^\d{1,18}$/.test(s) ? Number(s) : null);
    let cores = null;
    const m = cpu !== null ? /^(\d{1,12}|max) (\d{1,12})$/.exec(cpu) : null;
    if (m && m[1] !== 'max' && Number(m[2]) > 0) cores = Math.round((Number(m[1]) / Number(m[2])) * 100) / 100;
    return { present: true, memoryLimitBytes: n(mem), memoryCurrentBytes: n(cur), cpuLimitCores: cores };
}

// dir: the data folder (disk figures are for the volume it is on). deps are replaceable in tests.
function createResourceBroker({ dir = null, deps = {} } = {}) {
    const osApi = deps.os || require('os');
    const proc = deps.process || process;
    const statfs = deps.statfs || (fs.statfs ? fs.statfs.bind(fs) : null);
    const readFile = deps.readFileSync || fs.readFileSync;
    const platform = deps.platform || proc.platform;
    const now = deps.now || Date.now;

    const safe = (fn, fallback = null) => { try { const v = fn(); return v === undefined ? fallback : v; } catch (e) { return fallback; } };

    function disk() {
        return new Promise((resolve) => {
            if (!dir || !statfs) { resolve({ totalBytes: null, freeBytes: null }); return; }
            try {
                statfs(dir, (err, s) => {
                    if (err || !s) { resolve({ totalBytes: null, freeBytes: null }); return; }
                    const total = num(s.blocks * s.bsize); const free = num(s.bavail * s.bsize);
                    resolve(total !== null && free !== null && free <= total ? { totalBytes: total, freeBytes: free } : { totalBytes: null, freeBytes: null });
                });
            } catch (e) { resolve({ totalBytes: null, freeBytes: null }); }
        });
    }

    return {
        // The machine, once: nothing in it changes while the program runs. No host name, no user, no addresses, no CPU model string.
        profile: () => ({
            platform: String(platform).slice(0, 16), arch: String(safe(() => osApi.arch(), '')).slice(0, 16) || null,
            cpuCores: safe(() => { const n = osApi.cpus().length; return n > 0 ? n : null; }),
            totalMemoryBytes: num(safe(() => osApi.totalmem())),
            nodeVersion: String(proc.version || '').slice(0, 16) || null,
            container: readCgroup(readFile)
        }),
        // Now: this program (not other processes) and the disk of the data folder.
        snapshot: async () => {
            const mu = safe(() => proc.memoryUsage(), null);
            const cu = safe(() => proc.cpuUsage(), null);
            return {
                at: now(),
                process: {
                    rssBytes: mu ? num(mu.rss) : null, heapUsedBytes: mu ? num(mu.heapUsed) : null,
                    cpuUserMs: cu ? num(Math.round(cu.user / 1000)) : null, cpuSystemMs: cu ? num(Math.round(cu.system / 1000)) : null,
                    uptimeSeconds: num(safe(() => Math.round(proc.uptime())))
                },
                disk: await disk(),
                container: readCgroup(readFile)
            };
        }
    };
}

module.exports = { createResourceBroker, readCgroup };
