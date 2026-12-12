/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// The Steam group of the project. If you want to support VSA Core, you can let chosen accounts join it.
//
// Nothing here runs on its own: an account joins only when the owner picks it in the panel (or on the command line) and presses
// "Join". The group is not built in; the owner sets it once with "vsa-idle group set <link>" (the link of the Steam group page).
//
// What is stored: only the group (a vanity name or a group ID) in project-group.json. No account, login, cookie or result is
// written to disk. The web session of an account is read from the running idler (in memory) and used for that one request.
// What leaves the machine: one anonymous page read from steamcommunity.com (to turn the group name into its ID), and for each
// chosen account one "join" request to steamcommunity.com, plus one read of its public profile to check that it worked.
// Steam has no "join" answer that says more than "no error": a profile that is private cannot be checked, and is reported so.

const fs = require('fs');
const path = require('path');

const FILE = 'project-group.json';
const JOIN_PAUSE_MS = 4000; // between two accounts
const MAX_ACCOUNTS_PER_CALL = 50;

const VANITY_LINK = /^https:\/\/steamcommunity\.com\/groups\/([A-Za-z0-9_-]{2,64})\/?$/;
const ID_LINK = /^https:\/\/steamcommunity\.com\/gid\/(103582791\d{9})\/?$/;
const GROUP_ID = /^103582791\d{9}$/;

class GroupError extends Error {}

// "https://steamcommunity.com/groups/NAME", "https://steamcommunity.com/gid/ID" or a bare group ID (18 digits, 103582791...).
// Returns { vanity } or { gid }; anything else is refused, so nothing odd is ever put into a request address.
function parseGroup(input) {
    const text = String(input === undefined || input === null ? '' : input).trim();
    if (!text || text.length > 200) throw new GroupError('Give the link of the Steam group page, like https://steamcommunity.com/groups/NAME');
    let m = VANITY_LINK.exec(text);
    if (m) return { vanity: m[1] };
    m = ID_LINK.exec(text);
    if (m) return { gid: m[1] };
    if (GROUP_ID.test(text)) return { gid: text };
    throw new GroupError('Give the link of the Steam group page, like https://steamcommunity.com/groups/NAME');
}

const linkOf = (group) => (group.vanity ? 'https://steamcommunity.com/groups/' + group.vanity : 'https://steamcommunity.com/gid/' + group.gid);

function promisify(method, target, ...args) {
    return new Promise((resolve, reject) => {
        try {
            target[method](...args, (err, value) => (err ? reject(err) : resolve(value)));
        } catch (err) { reject(err); }
    });
}

// idlers: the running Idler objects (webSessionInfo(), renewWebSession(), label, personaName).
// deps (tests): createCommunity, pause.
function createProjectGroup({ dir, idlers, log = { info() {}, warn() {} }, deps = {} }) {
    const file = path.join(dir, FILE);
    const pause = deps.pause || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    const createCommunity = deps.createCommunity || (() => new (require('steamcommunity'))());
    let busy = false;
    let lastResults = null; // in memory only: [{ id, status, message }]

    function read() {
        try {
            const data = JSON.parse(fs.readFileSync(file, 'utf8'));
            return parseGroup(data && data.group);
        } catch (err) {
            return null; // missing or damaged: the group is simply not set
        }
    }

    function set(input) {
        const group = parseGroup(input);
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        fs.writeFileSync(file, JSON.stringify({ version: 1, group: linkOf(group) }) + '\n', { mode: 0o600 });
        return snapshot();
    }

    function clear() {
        try { fs.unlinkSync(file); return true; } catch (err) { if (err.code === 'ENOENT') return false; throw err; }
    }

    function snapshot() {
        const group = read();
        return {
            configured: !!group,
            url: group ? linkOf(group) : null,
            busy,
            results: lastResults
        };
    }

    // Steam answers "HTTP error 429" when it limits requests from one address (a server in a data centre gets this often).
    // That is Steam's limit, not a fault of the account or of the link, so the message says to wait.
    const friendly = (err) => {
        const text = String((err && err.message) || err || 'failed');
        return /\b429\b/.test(text) ? 'Steam is limiting requests from this server right now (HTTP 429). Wait a few minutes and try again.' : text.slice(0, 160);
    };

    // The group name -> its ID. The anonymous read is tried first; if Steam refuses it, the same read is made once with the web
    // session of the first chosen account (Steam limits signed-in requests less). The answer is kept in memory only.
    const known = new Map();
    async function resolveId(group, sessionIdler) {
        if (group.gid) return group.gid;
        if (known.has(group.vanity)) return known.get(group.vanity);
        const idOf = (found) => (found && found.steamID && typeof found.steamID.getSteamID64 === 'function' ? found.steamID.getSteamID64() : null);
        let id = null;
        let failure = null;
        try { id = idOf(await promisify('getSteamGroup', createCommunity(), group.vanity)); } catch (err) { failure = err; }
        if (!GROUP_ID.test(String(id)) && failure && sessionIdler) {
            const info = sessionIdler.webSessionInfo();
            if (info.steamId && Array.isArray(info.cookies) && info.cookies.length > 0) {
                try {
                    const community = createCommunity();
                    community.setCookies(info.cookies);
                    id = idOf(await promisify('getSteamGroup', community, group.vanity));
                    failure = null;
                } catch (err) { failure = err; }
            }
        }
        if (failure) throw new GroupError(friendly(failure));
        if (!GROUP_ID.test(String(id))) throw new GroupError('Steam did not give an ID for this group. Check the link with: vsa-idle group show');
        known.set(group.vanity, String(id));
        return String(id);
    }

    // One account. Returns { status, message }: "joined" (seen in its public profile), "requested" (Steam gave no error, but the
    // profile cannot be read, so it is not confirmed), "failed", or "no-session" (the account has no web session right now).
    async function joinOne(idler, gid) {
        const info = idler.webSessionInfo();
        if (!info.steamId || !Array.isArray(info.cookies) || info.cookies.length === 0) {
            idler.renewWebSession();
            return { status: 'no-session', message: 'No web session right now (the account asks Steam for one). Try again in a minute.' };
        }
        const community = createCommunity();
        community.setCookies(info.cookies);
        if (!(await promisify('loggedIn', community))) {
            idler.renewWebSession();
            return { status: 'no-session', message: 'Steam did not accept the web session (the account renews it). Try again in a minute.' };
        }
        await promisify('joinGroup', community, gid);
        let user = null;
        try { user = await promisify('getSteamUser', createCommunity(), info.steamId); } catch (err) { user = null; }
        if (user && Array.isArray(user.groups)) {
            const member = user.groups.some((g) => g && g.steamID && String(g.steamID.getSteamID64 ? g.steamID.getSteamID64() : g.steamID) === gid);
            return member
                ? { status: 'joined', message: 'The account is in the group.' }
                : { status: 'requested', message: 'Steam accepted the request, but the account is not listed in the group yet. Look again later.' };
        }
        return { status: 'requested', message: 'Steam accepted the request. The profile is private, so this cannot be confirmed from here.' };
    }

    // picks: [{ id, label }]. id is the account's number in the panel; label must still match it (the list may have changed).
    // The accounts go one after another with a pause; the answer is one result per pick.
    async function join(picks) {
        if (busy) throw new GroupError('A join is already running. Wait until it is done.');
        const group = read();
        if (!group) throw new GroupError('The project group is not set yet. Set it with: vsa-idle group set <link>');
        if (!Array.isArray(picks) || picks.length === 0) throw new GroupError('Pick at least one account.');
        if (picks.length > MAX_ACCOUNTS_PER_CALL) throw new GroupError('Too many accounts at once.');
        busy = true;
        const results = [];
        try {
            const first = picks.map((pick) => (pick && Number.isInteger(pick.id) && idlers[pick.id] && idlers[pick.id].label === pick.label ? idlers[pick.id] : null)).find(Boolean) || null;
            const gid = await resolveId(group, first);
            for (let i = 0; i < picks.length; i++) {
                const pick = picks[i] || {};
                const idler = Number.isInteger(pick.id) ? idlers[pick.id] : null;
                if (!idler || idler.label !== pick.label) {
                    results.push({ id: pick.id, status: 'failed', message: 'This account is not in the list any more.' });
                    continue;
                }
                if (i > 0) await pause(JOIN_PAUSE_MS);
                try {
                    const out = await joinOne(idler, gid);
                    results.push(Object.assign({ id: pick.id }, out));
                    log.info('Project group: ' + idler.label + ': ' + out.status + '.');
                } catch (err) {
                    results.push({ id: pick.id, status: 'failed', message: friendly(err) });
                    log.warn('Project group: ' + idler.label + ': ' + friendly(err).slice(0, 120));
                }
            }
        } finally {
            busy = false;
        }
        lastResults = results;
        return results;
    }

    return { snapshot, set, clear, join, parse: parseGroup };
}

module.exports = { createProjectGroup, parseGroup, linkOf, GroupError, FILE, JOIN_PAUSE_MS };
