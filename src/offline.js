/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Strict Offline (spec 12.35 / 12.63): when it is on, this program starts NO connection to anything outside the machine, for itself, for its modules and for its integrations.
//
// What keeps working: the panel and the local API, the command line, statistics, the Vault, backups to a local folder, diagnostics, Forget account, receipts.
// What does not (and says so): everything that needs Steam (sign-in, idling, farming, badges, avatars, artwork, 2FA set-up), Telegram, the free-games check,
// the Network Broker and Rep4Rep. In this mode `run` does not start any account.
//
// HOW: install() replaces the functions through which a Node program opens a connection (sockets, fetch, name lookups, UDP) with ones that refuse a non-local target.
// Local targets (loopback, a socket file or pipe) still work, so the panel and the module channel are not affected. Module processes get the same guard at their start
// (src/module-child.js, through the VSA_STRICT_OFFLINE variable); a module from outside has no network in the system sandbox anyway.
//
// WHAT THIS IS NOT: it is a guard inside Node processes. It does not stop a native addon, a program started outside this one, or another process of the machine; the
// real network barrier is a firewall (or `unshare -n`, a container without network). A restart is needed to turn it off; it cannot be removed while the program runs.

const net = require('net');
const dns = require('dns');
const dgram = require('dgram');

const LOCAL_NAMES = new Set(['localhost', 'localhost.localdomain', 'ip6-localhost', '127.0.0.1', '::1', '0.0.0.0', '::', '[::1]']);
const state = { installed: false, blocked: 0, last: null };

// true for a loopback address or name (127.x.x.x, ::1, localhost) and for "no host" (which means this machine)
function isLocalHost(host) {
    if (host === undefined || host === null || host === '') return true;
    const h = String(host).toLowerCase().replace(/\.$/, '');
    if (LOCAL_NAMES.has(h)) return true;
    if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
    if (/^::ffff:127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
    return false;
}

function blockError(target) {
    state.blocked++;
    state.last = { at: new Date().toISOString(), target: String(target).slice(0, 80) };
    return Object.assign(new Error('Strict Offline is on: a connection to ' + String(target).slice(0, 80) + ' was refused.'), { code: 'ESTRICTOFFLINE' });
}

// net.Socket#connect arguments: (options) | (port[, host]) | (path)
function targetOf(callArgs) {
    let args = callArgs;
    // net.connect() passes the already normalised form [options, callback] as the one argument
    if (Array.isArray(args[0])) args = args[0];
    const a = args[0];
    if (a && typeof a === 'object') return a.path ? { path: a.path } : { host: a.host };
    if (typeof a === 'number' || (typeof a === 'string' && /^\d+$/.test(a))) return { host: typeof args[1] === 'string' ? args[1] : undefined };
    return { path: a };
}

function install() {
    if (state.installed) return false;
    state.installed = true;

    const connect = net.Socket.prototype.connect;
    net.Socket.prototype.connect = function (...args) {
        const t = targetOf(args);
        if (!t.path && !isLocalHost(t.host)) {
            const error = blockError(t.host);
            process.nextTick(() => this.destroy(error));
            return this;
        }
        return connect.apply(this, args);
    };

    const refuseLookup = (name, ...rest) => {
        const callback = rest.find((x) => typeof x === 'function');
        const error = blockError(name);
        if (callback) { process.nextTick(callback, error); return undefined; }
        throw error;
    };
    const lookup = dns.lookup;
    dns.lookup = function (name, ...rest) { return isLocalHost(name) ? lookup.call(dns, name, ...rest) : refuseLookup(name, ...rest); };
    for (const fn of ['resolve', 'resolve4', 'resolve6', 'resolveAny', 'resolveCname', 'resolveMx', 'resolveNs', 'resolveTxt', 'resolveSrv', 'reverse']) {
        if (typeof dns[fn] === 'function') dns[fn] = (name, ...rest) => refuseLookup(name, ...rest);
    }
    if (dns.promises) {
        const plookup = dns.promises.lookup;
        dns.promises.lookup = async (name, ...rest) => { if (isLocalHost(name)) return plookup.call(dns.promises, name, ...rest); throw blockError(name); };
        for (const fn of ['resolve', 'resolve4', 'resolve6', 'resolveAny', 'resolveCname', 'resolveMx', 'resolveNs', 'resolveTxt', 'resolveSrv', 'reverse']) {
            if (typeof dns.promises[fn] === 'function') dns.promises[fn] = async (name) => { throw blockError(name); };
        }
    }

    if (typeof globalThis.fetch === 'function') {
        const realFetch = globalThis.fetch;
        globalThis.fetch = function (input, init) {
            let host = null;
            try { host = new URL(typeof input === 'string' ? input : (input && input.url) || String(input)).hostname; } catch (err) { /* not a URL: refuse below */ }
            if (host === null || !isLocalHost(host)) return Promise.reject(blockError(host || 'an unknown address'));
            return realFetch.call(globalThis, input, init);
        };
    }

    for (const name of ['send', 'connect']) {
        const original = dgram.Socket.prototype[name];
        dgram.Socket.prototype[name] = function (...args) {
            // send(msg, [offset, length,] port, address[, cb]) and connect(port, address[, cb]): the address is the last text argument that is not a number.
            // A connected socket sends without an address; its connect() was checked.
            const address = [...args].reverse().find((x) => typeof x === 'string' && !/^\d+$/.test(x));
            if (name === 'connect' && address === undefined) { if (!isLocalHost(undefined)) throw blockError('an unknown address'); }
            else if (address !== undefined && !isLocalHost(address)) throw blockError(address);
            return original.apply(this, args);
        };
    }
    return true;
}

// Is Strict Offline wanted? config.strictOffline, the --offline option of `run`, or VSA_STRICT_OFFLINE=1 (which a module process receives from the main one).
const wanted = (config, args = [], env = process.env) => Boolean((config && config.strictOffline === true) || args.includes('--offline') || env.VSA_STRICT_OFFLINE === '1');

module.exports = { install, wanted, isLocalHost, status: () => ({ installed: state.installed, blocked: state.blocked, last: state.last }) };
