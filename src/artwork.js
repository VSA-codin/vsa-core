/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Game artwork for the web panel.
//
// The panel page never contacts the internet. This module (running in the
// vsa-idle process) downloads a game's public store header image once, keeps it
// in the data directory and serves it to the panel from the panel's own address.
//
// What leaves the machine: a plain GET for "<cdn>/apps/<number>/header.jpg".
// No cookies, no login, no account name, no Referer. The CDN sees your address
// and the app IDs of the games shown in the panel, nothing else.
//
// UNVERIFIED AGAINST THE LIVE CDN: the two address patterns below come from the
// author's knowledge of Steam's image servers and were not fetched while writing
// this. Games whose image is not found simply keep their letter tile.

const fs = require('fs');
const path = require('path');

const SOURCES = [
    (id) => 'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/' + id + '/header.jpg',
    (id) => 'https://cdn.cloudflare.steamstatic.com/steam/apps/' + id + '/header.jpg'
];

const MAX_BYTES = 400 * 1024;
const MIN_BYTES = 200;
const TIMEOUT_MS = 10000;
const MAX_PARALLEL = 4;
const MISS_TTL_MS = 6 * 3600 * 1000;
const MAX_APPID = 2147483647;

function isJpeg(buf) {
    return Buffer.isBuffer(buf) && buf.length >= MIN_BYTES && buf.length <= MAX_BYTES
        && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
}

function validAppId(appid) {
    return Number.isSafeInteger(appid) && appid > 0 && appid <= MAX_APPID;
}

function createArtwork({ dir, fetchFn = fetch, now = Date.now, sources = SOURCES, log = null }) {
    const misses = new Map();   // appid -> time of the last failed download
    const inflight = new Map(); // appid -> promise
    const waiting = [];
    let running = 0;

    function file(appid) {
        return path.join(dir, appid + '.jpg');
    }

    function readCached(appid) {
        try {
            const buf = fs.readFileSync(file(appid));
            return isJpeg(buf) ? buf : null;
        } catch (err) {
            return null;
        }
    }

    function save(appid, buf) {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        const tmp = file(appid) + '.' + process.pid + '.tmp';
        try {
            fs.writeFileSync(tmp, buf, { mode: 0o600 });
            fs.renameSync(tmp, file(appid));
        } catch (err) {
            try { fs.unlinkSync(tmp); } catch (e) { /* nothing to clean */ }
            throw err;
        }
    }

    async function download(appid) {
        for (const make of sources) {
            let res;
            try {
                res = await fetchFn(make(appid), {
                    redirect: 'manual',
                    headers: { 'User-Agent': 'vsa-idle', Accept: 'image/jpeg' },
                    signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(TIMEOUT_MS) : undefined
                });
            } catch (err) {
                continue; // offline or slow: try the next address
            }
            if (res.status !== 200) continue;

            const declared = Number(res.headers && res.headers.get ? res.headers.get('content-length') : NaN);
            if (Number.isFinite(declared) && declared > MAX_BYTES) continue;

            let buf;
            try { buf = Buffer.from(await res.arrayBuffer()); } catch (err) { continue; }
            if (!isJpeg(buf)) continue;

            try { save(appid, buf); } catch (err) {
                if (log) log.warn('artwork: could not write to the cache folder (' + err.code + ')');
            }
            return buf;
        }
        return null;
    }

    function slot() {
        if (running < MAX_PARALLEL) { running++; return Promise.resolve(); }
        return new Promise((resolve) => waiting.push(resolve));
    }

    function release() {
        const next = waiting.shift();
        if (next) next(); else running--;
    }

    // Resolves to a JPEG buffer, or null when there is no image for this game.
    async function get(appid) {
        if (!validAppId(appid)) return null;

        const cached = readCached(appid);
        if (cached) return cached;

        const missedAt = misses.get(appid);
        if (missedAt !== undefined && now() - missedAt < MISS_TTL_MS) return null;

        if (inflight.has(appid)) return inflight.get(appid);

        const job = (async () => {
            await slot();
            try {
                const buf = await download(appid);
                if (!buf) misses.set(appid, now());
                return buf;
            } finally {
                release();
                inflight.delete(appid);
            }
        })();
        inflight.set(appid, job);
        return job;
    }

    return { get, dir };
}

module.exports = { createArtwork, isJpeg, validAppId, SOURCES };
