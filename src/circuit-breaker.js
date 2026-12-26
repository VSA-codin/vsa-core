/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Circuit breaker (spec 12.33): when something keeps failing (a host that does not answer, a module that keeps stopping), stop
// calling it for a while instead of piling up waits. After the pause ONE probe call is let through; if it fails the pause doubles
// (up to a cap), if it works the circuit closes. Nothing here sends anything; it only decides "call now" or "not yet".
//
// A breaker never makes the caller try faster: a failed probe lengthens the pause, never shortens it.

const DEFAULTS = Object.freeze({ failureThreshold: 5, windowMs: 60000, cooldownMs: 30000, maxCooldownMs: 15 * 60000 });

function createBreaker(options = {}, now = Date.now) {
    const o = Object.assign({}, DEFAULTS, options);
    let failures = []; // timestamps of recent failures (closed state)
    let state = 'closed';
    let openedAt = 0;
    let cooldown = o.cooldownMs;
    let probing = false;

    function allow() {
        const t = now();
        if (state === 'closed') return { ok: true, state };
        if (state === 'open') {
            if (t - openedAt >= cooldown) { state = 'half-open'; probing = false; }
            else return { ok: false, state, retryInMs: cooldown - (t - openedAt) };
        }
        // half-open: exactly one probe at a time
        if (probing) return { ok: false, state, retryInMs: 1000 };
        probing = true;
        return { ok: true, state, probe: true };
    }

    function success() {
        failures = [];
        state = 'closed';
        probing = false;
        cooldown = o.cooldownMs;
    }

    function failure() {
        const t = now();
        if (state === 'half-open') {
            cooldown = Math.min(cooldown * 2, o.maxCooldownMs);
            state = 'open'; openedAt = t; probing = false;
            return;
        }
        failures = failures.filter((x) => t - x < o.windowMs);
        failures.push(t);
        if (failures.length >= o.failureThreshold) { state = 'open'; openedAt = t; probing = false; }
    }

    // the call ended without telling anything about the health of the target (a refused request, a bad parameter): free the probe slot
    function neutral() { probing = false; }

    return { allow, success, failure, neutral, snapshot: () => ({ state, cooldownMs: cooldown, recentFailures: failures.length, openedAt: state === 'closed' ? 0 : openedAt }) };
}

// One breaker per key (a host, a module id), created on first use; the number of keys is bounded.
function createBreakerSet(options = {}, now = Date.now, maxKeys = 200) {
    const map = new Map();
    function get(key) {
        const k = String(key).slice(0, 80);
        if (!map.has(k)) {
            if (map.size >= maxKeys) map.delete(map.keys().next().value);
            map.set(k, createBreaker(options, now));
        }
        return map.get(k);
    }
    return { get, snapshot: () => Object.fromEntries([...map].map(([k, b]) => [k, b.snapshot()])) };
}

module.exports = { createBreaker, createBreakerSet, DEFAULTS };
