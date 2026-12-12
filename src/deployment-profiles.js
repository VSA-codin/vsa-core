/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Deployment Profiles (spec 12.56): load, check against the real host, and compare with the current config. Nothing here changes a setting.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { validate, DEFAULTS } = require('./config');

const FILE = 'deployment-profiles.json';
const PLATFORMS = ['win32', 'darwin', 'linux'];
const RESOURCE = ['conservative', 'balanced', 'performance'];

function load(root) {
    let doc; try { doc = JSON.parse(fs.readFileSync(path.join(root, FILE), 'utf8')); } catch (err) { return { profiles: [], problems: [FILE + ' cannot be read'] }; }
    const problems = []; const ids = new Set();
    const profiles = Array.isArray(doc.profiles) ? doc.profiles : [];
    for (const p of profiles) {
        for (const k of ['id', 'title', 'for', 'requires', 'settings', 'resourceProfile', 'unavailable', 'tests']) if (p[k] === undefined) problems.push((p.id || '?') + ': "' + k + '" is missing');
        if (ids.has(p.id)) problems.push(p.id + ': listed twice'); ids.add(p.id);
        if (!RESOURCE.includes(p.resourceProfile)) problems.push(p.id + ': unknown resource profile');
        if (p.requires && (!Array.isArray(p.requires.platforms) || !p.requires.platforms.every((x) => PLATFORMS.includes(x)))) problems.push(p.id + ': platforms must come from ' + PLATFORMS.join(', '));
        if (!Array.isArray(p.unavailable) || !p.unavailable.length) problems.push(p.id + ': say what is not available');
    }
    if (!profiles.length) problems.push('no profiles');
    return { profiles, problems };
}

// "web.port": 8788 -> { web: { port: 8788 } }
function toPatch(settings) {
    const out = {};
    for (const [k, v] of Object.entries(settings || {})) { let o = out; const parts = k.split('.'); parts.slice(0, -1).forEach((x) => { o[x] = o[x] || {}; o = o[x]; }); o[parts[parts.length - 1]] = v; }
    return out;
}
const getPath = (o, k) => k.split('.').reduce((a, x) => (a && typeof a === 'object' ? a[x] : undefined), o);

// Does the profile's patch, applied to a config, still pass the config validator? -> null or the error text
function patchProblem(profile, base) {
    const merged = JSON.parse(JSON.stringify(base || DEFAULTS));
    const patch = toPatch(profile.settings);
    const deep = (t, s) => { for (const [k, v] of Object.entries(s)) { if (v && typeof v === 'object' && !Array.isArray(v)) { t[k] = t[k] && typeof t[k] === 'object' ? t[k] : {}; deep(t[k], v); } else t[k] = v; } };
    deep(merged, patch);
    try { validate(merged); return null; } catch (err) { return err.message; }
}

// Facts about this host. io is injectable for tests.
function hostFacts(io = {}) {
    const platform = io.platform || process.platform;
    const hh = require('./host-hardening');
    let container = null;
    if (io.container !== undefined) container = io.container;
    else if (platform === 'linux') { try { container = hh.containerKind({ cgroupText: fs.readFileSync('/proc/self/cgroup', 'utf8'), env: process.env, exists: (p) => fs.existsSync(p) }); } catch (err) { container = null; } }
    let sandbox = io.sandbox;
    if (sandbox === undefined) { try { sandbox = require('./sandbox-provider').getProvider().status.level; } catch (err) { sandbox = 'unknown'; } }
    return { platform, container, sandbox, memoryMB: io.memoryMB !== undefined ? io.memoryMB : Math.round(os.totalmem() / 1048576), cpus: io.cpus !== undefined ? io.cpus : os.cpus().length, root: io.root !== undefined ? io.root : (typeof process.getuid === 'function' ? process.getuid() === 0 : null), ownDataDir: io.ownDataDir !== undefined ? io.ownDataDir : Boolean(process.env.VSA_IDLE_DIR), node: io.node || process.version };
}

// -> { rows: [{ name, status: 'ok'|'no'|'unknown', detail }], unavailable, fits }
function check(profile, facts) {
    const r = profile.requires || {}; const rows = [];
    const add = (name, status, detail) => rows.push({ name, status, detail });
    add('operating system', r.platforms.includes(facts.platform) ? 'ok' : 'no', 'this host: ' + facts.platform + '; the profile is for: ' + r.platforms.join(', '));
    if (r.container === true) add('runs in a container', facts.container ? 'ok' : (facts.platform === 'linux' ? 'no' : 'unknown'), facts.container ? 'container kind: ' + facts.container : 'no container found' + (facts.platform === 'linux' ? '' : ' (cannot be told on this system)'));
    if (r.container === false) add('runs on the host (not in a container)', facts.container ? 'no' : 'ok', facts.container ? 'inside a ' + facts.container : 'no container found');
    if (r.notRoot) add('runs without root rights', facts.root === null ? 'unknown' : facts.root ? 'no' : 'ok', facts.root === null ? 'not detectable here' : facts.root ? 'running as root' : 'running as a normal user');
    if (r.maxMemoryMB) add('small machine (memory up to ' + r.maxMemoryMB + ' MB)', facts.memoryMB <= r.maxMemoryMB ? 'ok' : 'no', facts.memoryMB + ' MB here; the profile also works on bigger machines but is meant for small ones');
    if (r.ownDataDir) add('its own data folder (VSA_IDLE_DIR is set)', facts.ownDataDir ? 'ok' : 'no', facts.ownDataDir ? 'set' : 'not set: you would share the default data folder');
    rows.push({ name: 'system sandbox for outside modules', status: facts.sandbox === 'supported' ? 'ok' : 'no', detail: 'level on this host: ' + facts.sandbox + (facts.sandbox === 'supported' ? '' : '; outside modules stay off') });
    return { rows, unavailable: profile.unavailable, fits: rows.filter((x) => x.name !== 'system sandbox for outside modules').every((x) => x.status === 'ok') };
}

// Settings of the profile that differ from the config. -> [{ key, now, wanted }]
function diff(profile, config) {
    return Object.entries(profile.settings).map(([key, wanted]) => ({ key, now: getPath(config, key), wanted })).filter((d) => JSON.stringify(d.now) !== JSON.stringify(d.wanted));
}

module.exports = { load, check, diff, hostFacts, toPatch, patchProblem, FILE };
