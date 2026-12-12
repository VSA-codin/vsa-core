/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Steam profile pictures for the web panel (same idea as artwork.js).
//
// The panel page never contacts the internet. This module downloads the small public avatar
// of an account once, keeps it in the data directory and serves it from the panel's own address.
//
// What leaves the machine: a plain GET for "<cdn>/<40 hex characters>_medium.jpg". No cookies, no login,
// no account name, no Referer. The CDN sees your address and the picture hashes of your accounts.
// The hash itself comes from the Steam connection the idler already has (public profile data).
//
// UNVERIFIED AGAINST THE LIVE CDN: the address patterns come from the author's knowledge of Steam's
// image servers and were not fetched while writing this. An account whose picture is not found keeps its
// letter circle.

const fs = require('fs');
const path = require('path');

const SOURCES = [
    (hash) => 'https://avatars.fastly.steamstatic.com/' + hash + '_medium.jpg',
    (hash) => 'https://avatars.akamai.steamstatic.com/' + hash + '_medium.jpg',
    (hash) => 'https://avatars.cloudflare.steamstatic.com/' + hash + '_medium.jpg'
];

const MAX_BYTES = 100 * 1024;
const MIN_BYTES = 200;
const TIMEOUT_MS = 10000;
const MISS_TTL_MS = 6 * 3600 * 1000;
const MAX_CACHED_FILES = 200;
const HASH_RE = /^[0-9a-f]{40}$/;

function isJpeg(buf) {
    return Buffer.isBuffer(buf) && buf.length >= MIN_BYTES && buf.length <= MAX_BYTES
        && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
}

function validHash(hash) {
    return typeof hash === 'string' && HASH_RE.test(hash);
}

// steam-user gives the hash as a Buffer or ByteBuffer (or hex text). Returns 40 lowercase hex characters or null.
// An all-zero hash means "no picture chosen": Steam's default picture hash is used instead.
const DEFAULT_HASH = 'fef49e7fa7e1997310d705b2a6158ff8dc1cdfeb';
function hashFrom(value) {
    let hex = null;
    if (typeof value === 'string') hex = value.toLowerCase();
    else if (value && typeof value === 'object' && typeof value.toString === 'function') {
        try { hex = String(value.toString('hex')).toLowerCase(); } catch (err) { hex = null; }
    }
    if (!validHash(hex)) return null;
    return /^0{40}$/.test(hex) ? DEFAULT_HASH : hex;
}

function createAvatars({ dir, fetchFn = fetch, now = Date.now, sources = SOURCES, log = null }) {
    const misses = new Map();
    const inflight = new Map();

    const file = (hash) => path.join(dir, 'avatar-' + hash + '.jpg');

    function readCached(hash) {
        try {
            const buf = fs.readFileSync(file(hash));
            return isJpeg(buf) ? buf : null;
        } catch (err) {
            return null;
        }
    }

    function save(hash, buf) {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        // A bounded cache: when it is full, no new pictures are stored (they are fetched again next time).
        const count = fs.readdirSync(dir).filter((n) => n.startsWith('avatar-')).length;
        if (count >= MAX_CACHED_FILES) return;
        const tmp = file(hash) + '.' + process.pid + '.tmp';
        try {
            fs.writeFileSync(tmp, buf, { mode: 0o600 });
            fs.renameSync(tmp, file(hash));
        } catch (err) {
            try { fs.unlinkSync(tmp); } catch (e) { /* nothing to clean */ }
            throw err;
        }
    }

    async function download(hash) {
        for (const make of sources) {
            let res;
            try {
                res = await fetchFn(make(hash), {
                    redirect: 'manual',
                    headers: { 'User-Agent': 'vsa-idle', Accept: 'image/jpeg' },
                    signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(TIMEOUT_MS) : undefined
                });
            } catch (err) {
                continue;
            }
            if (res.status !== 200) continue;
            const declared = Number(res.headers && res.headers.get ? res.headers.get('content-length') : NaN);
            if (Number.isFinite(declared) && declared > MAX_BYTES) continue;
            let buf;
            try { buf = Buffer.from(await res.arrayBuffer()); } catch (err) { continue; }
            if (!isJpeg(buf)) continue;
            try { save(hash, buf); } catch (err) {
                if (log) log.warn('avatars: could not write to the cache folder (' + err.code + ')');
            }
            return buf;
        }
        return null;
    }

    // Resolves to a JPEG buffer, or null.
    async function get(hash) {
        if (!validHash(hash)) return null;
        const cached = readCached(hash);
        if (cached) return cached;
        const missedAt = misses.get(hash);
        if (missedAt !== undefined && now() - missedAt < MISS_TTL_MS) return null;
        if (inflight.has(hash)) return inflight.get(hash);
        const job = download(hash).then((buf) => {
            if (!buf) misses.set(hash, now());
            return buf;
        }).finally(() => inflight.delete(hash));
        inflight.set(hash, job);
        return job;
    }

    // "Forget account": the cached picture of one hash
    const has = (hash) => validHash(hash) && fs.existsSync(file(hash));
    const remove = (hash) => { if (!validHash(hash)) return false; try { fs.unlinkSync(file(hash)); return true; } catch (err) { return false; } };

    return { get, dir, has, remove };
}

module.exports = { createAvatars, hashFrom, validHash, isJpeg, SOURCES, DEFAULT_HASH };
