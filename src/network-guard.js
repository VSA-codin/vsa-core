/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Which addresses the Network Broker (src/network-broker.js) may connect to. Only public, globally routable unicast addresses pass:
// everything that points at this machine, at a private network, at a cloud metadata service, or that merely WRAPS another address
// (IPv4-mapped IPv6, NAT64, 6to4, Teredo) is refused, so a DNS answer cannot steer a request into the inside.
// Pure functions, no I/O: the tests feed them the whole list of hostile examples.

const net = require('net');

// [network, prefix length] for IPv4, refused
const BLOCKED_V4 = Object.freeze([
    ['0.0.0.0', 8],        // "this" network
    ['10.0.0.0', 8],       // RFC 1918
    ['100.64.0.0', 10],    // carrier-grade NAT
    ['127.0.0.0', 8],      // loopback
    ['169.254.0.0', 16],   // link-local, incl. the cloud metadata address 169.254.169.254
    ['172.16.0.0', 12],    // RFC 1918
    ['192.0.0.0', 24],     // IETF protocol assignments
    ['192.0.2.0', 24],     // documentation
    ['192.88.99.0', 24],   // 6to4 relay (deprecated)
    ['192.168.0.0', 16],   // RFC 1918
    ['198.18.0.0', 15],    // benchmarking
    ['198.51.100.0', 24],  // documentation
    ['203.0.113.0', 24],   // documentation
    ['224.0.0.0', 4],      // multicast
    ['240.0.0.0', 4]       // reserved, incl. 255.255.255.255
]);

function parseV4(text) {
    if (typeof text !== 'string' || !/^\d{1,3}(\.\d{1,3}){3}$/.test(text)) return null;
    const parts = text.split('.').map(Number);
    if (parts.some((n) => n > 255)) return null;
    // no leading zeros ("010.0.0.1" is read differently by different programs)
    if (text.split('.').some((p) => p.length > 1 && p[0] === '0')) return null;
    return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}

function inV4(value, base, bits) {
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return ((value & mask) >>> 0) === ((parseV4(base) & mask) >>> 0);
}

// -> eight 16-bit groups, or null
function parseV6(text) {
    if (typeof text !== 'string' || text.includes('%') || !net.isIPv6(text)) return null;
    let s = text.toLowerCase();
    const tail = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(s);
    if (tail) {
        const v4 = parseV4(tail[1]);
        if (v4 === null) return null;
        s = s.slice(0, tail.index) + ((v4 >>> 16) & 0xffff).toString(16) + ':' + (v4 & 0xffff).toString(16);
    }
    const halves = s.split('::');
    if (halves.length > 2) return null;
    const head = halves[0] ? halves[0].split(':') : [];
    const rest = halves.length === 2 ? (halves[1] ? halves[1].split(':') : []) : [];
    const missing = 8 - head.length - rest.length;
    if (halves.length === 1 ? head.length !== 8 : missing < 1) return null;
    const groups = halves.length === 1 ? head : head.concat(new Array(missing).fill('0'), rest);
    const out = groups.map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
    return out.length === 8 && out.every((n) => Number.isInteger(n)) ? out : null;
}

function isPublicV4(text) {
    const value = parseV4(text);
    if (value === null) return false;
    return !BLOCKED_V4.some(([base, bits]) => inV4(value, base, bits));
}

function isPublicV6(text) {
    const g = parseV6(text);
    if (!g) return false;
    // only global unicast 2000::/3 can be public; everything else (::, ::1, ::ffff:a.b.c.d, ULA fc00::/7, link-local fe80::/10, multicast ff00::/8, ...) is out
    if ((g[0] & 0xe000) !== 0x2000) return false;
    const is = (a, bits) => {
        let left = bits;
        for (let i = 0; i < 8 && left > 0; i++, left -= 16) {
            const take = Math.min(16, left);
            const mask = (0xffff << (16 - take)) & 0xffff;
            if ((g[i] & mask) !== (a[i] & mask)) return false;
        }
        return true;
    };
    const blocked = [
        [[0x2001, 0x0db8, 0, 0, 0, 0, 0, 0], 32],   // documentation
        [[0x2001, 0, 0, 0, 0, 0, 0, 0], 32],        // Teredo
        [[0x2001, 0x0002, 0, 0, 0, 0, 0, 0], 48],   // benchmarking
        [[0x2001, 0x0010, 0, 0, 0, 0, 0, 0], 28],   // ORCHID
        [[0x2002, 0, 0, 0, 0, 0, 0, 0], 16],        // 6to4 (wraps an IPv4 address)
        [[0x3fff, 0, 0, 0, 0, 0, 0, 0], 20]         // documentation
    ];
    return !blocked.some(([a, bits]) => is(a, bits));
}

// An address text -> true only for a public, globally routable unicast address.
function isPublicAddress(text) {
    if (typeof text !== 'string') return false;
    if (net.isIPv4(text)) return isPublicV4(text);
    if (net.isIPv6(text)) return isPublicV6(text);
    return false;
}

// Resolves a host name with ALL its answers checked: one private address among the public ones refuses the whole name (a name that
// can answer "private" at all is not trusted). lookupAll(host) -> Promise<[{ address, family }]>. Returns the addresses to connect to.
async function resolvePublic(host, lookupAll) {
    if (typeof host !== 'string' || !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(host) || net.isIP(host)) {
        throw Object.assign(new Error('not a host name'), { code: 'HOST_NOT_ALLOWED', status: 400 });
    }
    let answers;
    try { answers = await lookupAll(host); } catch (err) { throw Object.assign(new Error('the host name could not be resolved'), { code: 'DNS', status: 502 }); }
    if (!Array.isArray(answers) || !answers.length || answers.length > 32) throw Object.assign(new Error('the host name has no usable address'), { code: 'DNS', status: 502 });
    const out = [];
    for (const a of answers) {
        if (!a || !isPublicAddress(a.address)) throw Object.assign(new Error('the host name points at a non-public address; the request was not sent'), { code: 'ADDRESS_NOT_ALLOWED', status: 403 });
        out.push(String(a.address));
    }
    return out;
}

module.exports = { isPublicAddress, isPublicV4, isPublicV6, parseV4, parseV6, resolvePublic, BLOCKED_V4 };
