/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// The people who may sign in to the panel besides the owner (spec 12.10): web-users.json { username, role, hash, accounts, createdAt }.
// The owner is still the user name and password of `vsa-idle web-password`; this file only adds people with a lower role. Hashes only, never a password.

const crypto = require('crypto');
const { checkUsername, checkPassword, hashPassword } = require('./auth');
const { ROLES } = require('./roles');

const MAX_USERS = 20;
const ASSIGNABLE = ROLES.filter((r) => r !== 'owner'); // there is one owner: the person who set the panel password

const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const fingerprint = (u) => (u ? crypto.createHash('sha256').update(u.username + '\n' + u.role + '\n' + u.hash + '\n' + JSON.stringify(u.accounts)).digest('hex').slice(0, 16) : 'none');

function normalize(list) {
    return (Array.isArray(list) ? list : []).filter((u) => u && typeof u.username === 'string' && typeof u.hash === 'string' && ASSIGNABLE.includes(u.role) && Array.isArray(u.accounts)).slice(0, MAX_USERS)
        .map((u) => ({ username: u.username, role: u.role, hash: u.hash, accounts: u.accounts.filter((a) => typeof a === 'string').slice(0, 50), createdAt: typeof u.createdAt === 'string' ? u.createdAt : null }));
}

function find(list, username) {
    return normalize(list).find((u) => same(u.username, username)) || null;
}

// accounts: masked labels, or ['*'] for all. An operator or viewer without any account sees nothing, which is allowed (nothing assigned yet).
function add(list, { username, password, role, accounts = [], ownerName = null, now = () => new Date() }) {
    const name = checkUsername(username);
    if (!ASSIGNABLE.includes(role)) throw new Error('The role must be one of: ' + ASSIGNABLE.join(', ') + ' (the owner is the panel password user).');
    if (ownerName && same(name, ownerName)) throw new Error('That is the owner\'s user name.');
    const users = normalize(list);
    if (users.some((x) => same(x.username, name))) throw new Error('A user "' + name + '" already exists.');
    if (users.length >= MAX_USERS) throw new Error('At most ' + MAX_USERS + ' users.');
    checkPassword(password, name);
    users.push({ username: name, role, hash: hashPassword(password), accounts: cleanAccounts(accounts), createdAt: now().toISOString() });
    return users;
}

function cleanAccounts(accounts) {
    const list = [...new Set((Array.isArray(accounts) ? accounts : []).map((a) => String(a).trim()).filter(Boolean))];
    if (list.length > 50) throw new Error('At most 50 accounts for one user.');
    if (list.includes('*') && list.length > 1) throw new Error('"*" (all accounts) cannot be mixed with names.');
    return list;
}

function update(list, username, patch) {
    const users = normalize(list);
    const u = users.find((x) => same(x.username, username));
    if (!u) throw new Error('No user "' + username + '".');
    if (patch.role !== undefined) { if (!ASSIGNABLE.includes(patch.role)) throw new Error('The role must be one of: ' + ASSIGNABLE.join(', ') + '.'); u.role = patch.role; }
    if (patch.accounts !== undefined) u.accounts = cleanAccounts(patch.accounts);
    if (patch.password !== undefined) { checkPassword(patch.password, u.username); u.hash = hashPassword(patch.password); }
    return users;
}

function remove(list, username) {
    const users = normalize(list);
    const next = users.filter((u) => !same(u.username, username));
    if (next.length === users.length) throw new Error('No user "' + username + '".');
    return next;
}

module.exports = { MAX_USERS, ASSIGNABLE, normalize, find, add, update, remove, fingerprint };
