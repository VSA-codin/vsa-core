/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// The folders the OWNER lets modules read through the File Access Broker (spec 24.4). Kept in <data folder>/file-roots.json as { name: folder }.
// Rules: an absolute folder that exists; never the program's data folder or the key folder, and never a folder that contains either, so a save-game
// root cannot become a way to the Vault, the tokens or the keys. Changes apply after a restart. A module cannot add or change a root.

const fs = require('fs');
const path = require('path');

const FILE = 'file-roots.json';
const NAME = /^[a-z][a-z0-9-]{1,31}$/;
const MAX_ROOTS = 12;

const inside = (parent, child) => child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);

function read(dir) {
    try {
        const v = JSON.parse(fs.readFileSync(path.join(dir, FILE), 'utf8'));
        const out = {};
        if (v && typeof v === 'object' && !Array.isArray(v)) for (const [k, f] of Object.entries(v)) if (NAME.test(k) && typeof f === 'string') out[k] = f;
        return out;
    } catch (err) { return {}; }
}

function write(dir, roots) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = path.join(dir, FILE); const tmp = file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(roots, null, 2) + '\n', { mode: 0o600 });
    fs.renameSync(tmp, file);
}

// protectedDirs: the data folder, the key folder. Returns the real folder that was stored.
function check(name, folder, protectedDirs = []) {
    if (!NAME.test(String(name))) throw new Error('The name must be 2-32 characters: a letter first, then lowercase letters, digits or "-".');
    if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw new Error('The folder must be an absolute path.');
    let real;
    try { real = fs.realpathSync(folder); if (!fs.statSync(real).isDirectory()) throw new Error('x'); } catch (err) { throw new Error('That folder does not exist.'); }
    if (real === path.parse(real).root) throw new Error('A whole drive is not allowed: choose the folder of one game or tool.');
    for (const p of protectedDirs) {
        let rp; try { rp = fs.realpathSync(p); } catch (err) { rp = path.resolve(p); }
        if (inside(rp, real) || inside(real, rp)) throw new Error('That folder holds or is inside the program\'s own data or keys; it cannot be shared with a module.');
    }
    return real;
}

function add(dir, name, folder, protectedDirs) {
    const roots = read(dir);
    if (!roots[name] && Object.keys(roots).length >= MAX_ROOTS) throw new Error('At most ' + MAX_ROOTS + ' folders.');
    roots[name] = check(name, folder, protectedDirs.concat([dir]));
    write(dir, roots);
    return roots[name];
}

function remove(dir, name) {
    const roots = read(dir);
    if (!roots[name]) return false;
    delete roots[name]; write(dir, roots); return true;
}

// -> a File Access Broker over the roots that still exist (a missing folder is skipped, not fatal), or null when there is none.
function open(dir, { audit = () => {}, protectedDirs = [] } = {}) {
    const roots = read(dir); const ok = {};
    for (const [name, folder] of Object.entries(roots)) { try { ok[name] = check(name, folder, protectedDirs.concat([dir])); } catch (err) { /* gone or no longer allowed */ } }
    if (!Object.keys(ok).length) return null;
    return require('./file-broker').createFileBroker({ roots: ok, audit, perMinute: 1200, maxBytes: 4 * 1024 * 1024 });
}

module.exports = { FILE, MAX_ROOTS, read, add, remove, check, open };
