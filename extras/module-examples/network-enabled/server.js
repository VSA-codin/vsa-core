'use strict';

// Level 4, Network-enabled Example: ONE named endpoint of the Network Broker ("store.details") for the ONE host declared in module.json.
// The module never writes an address, a header or a port: it names the endpoint and gives the parameters the catalog allows. Core builds the
// request, resolves and checks the address it connects to (no private or local address), limits the answer size, the time and the rate, and
// pauses after "429 Too Many Requests". Those limits are Core's, so they also hold if this module is buggy. Only a module that ships with
// Core can hold the network permission (a module added from a folder cannot), so this example is for maintainers and the kit (--maintainer).

const { router, httpError } = require('./sdk-lite');

const APPID_MAX = 2147483647;

function create({ options = {}, log = null, network = null } = {}) {
    let last = null; // the newest answer, kept in memory only

    async function state() {
        return { message: 'Hello from network-enabled', networkGranted: Boolean(network), pausedUntil: network && network.blockedUntil ? network.blockedUntil('store.details') || null : null, last };
    }

    async function refresh(body) {
        if (!network) throw httpError(503, 'The network capability was not granted.');
        const appid = body.appid;
        if (!Number.isInteger(appid) || appid < 1 || appid > APPID_MAX) throw httpError(400, 'appid must be a whole number from 1 to ' + APPID_MAX + '.');
        let r;
        try { r = await network.request('store.details', { appids: appid }); }
        catch (err) { throw httpError(Number.isInteger(err && err.status) && err.status >= 400 && err.status < 600 ? err.status : 502, String(err && err.message ? err.message : 'request failed').slice(0, 200)); }
        let data = null;
        try { data = JSON.parse(String(r.body || '')); } catch (err) { throw httpError(502, 'The answer was not JSON.'); }
        const entry = data && data[String(appid)] && data[String(appid)].success && data[String(appid)].data ? data[String(appid)].data : null;
        // keep only what is shown, as text of a bounded size; nothing from the answer is ever used as an address or a command
        last = entry ? { appid, name: String(entry.name || '').slice(0, 120), type: String(entry.type || '').slice(0, 20), isFree: entry.is_free === true } : { appid, name: null, type: null, isFree: null };
        return { ok: true, last };
    }

    return { handle: router({ GET: { state }, POST: { refresh } }), stop() {} };
}

module.exports = { create };
