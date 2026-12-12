/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Starts accounts one after another. Signing in 20+ accounts at once makes Steam send all their libraries at the same time,
// which a small machine cannot hold (memory) or process (CPU): the lists arrive late or not at all. So the next account is
// signed in only when the one before it has its library completely loaded and checked ("settled"), or has failed, or has
// used up its time (maxWaitMs), so that one account that never answers cannot hold up the others.
//
// add(idler): the idler's start() is called when its turn comes. settled(account, reason): called by the idler.

const MAX_WAIT_MS = 15 * 60 * 1000;
const GAP_MS = 2000;

// gate (optional): () => ({ ok, reason, retryInMs }). While it says no (the machine is under pressure, src/resource-governor.js) the next
// account is held; accounts that already run are not touched. gapMs may be a number or a function (the profile can change it).
function createStartQueue({ log, timers = { setTimeout, clearTimeout }, maxWaitMs = MAX_WAIT_MS, gapMs = GAP_MS, gate = null }) {
    const gapNow = () => (typeof gapMs === 'function' ? gapMs() : gapMs);
    let held = false;
    let heldTimer = null;
    const waiting = [];
    let current = null;
    let timer = null;
    let gapTimer = null;
    let total = 0;
    let started = 0;

    function pump() {
        if (current || gapTimer || heldTimer || waiting.length === 0) return;
        if (gate) {
            let g;
            try { g = gate(); } catch (e) { g = { ok: true }; }
            if (g && g.ok === false) {
                if (!held && log) log.warn('the next account waits: ' + String(g.reason || 'the machine is busy') + '. It starts when the pressure is gone.');
                held = true;
                heldTimer = timers.setTimeout(() => { heldTimer = null; pump(); }, Math.min(Math.max(Number(g.retryInMs) || 15000, 1000), 60000));
                return;
            }
            if (held && log) log.info('starting accounts again.');
            held = false;
        }
        const idler = waiting.shift();
        if (idler.stopped) { pump(); return; }
        current = idler;
        started++;
        if (log) log.info('starting ' + idler.who + ' (' + started + ' of ' + total + ')');
        timer = timers.setTimeout(() => {
            if (log) log.warn(idler.who + ': its library is not complete after ' + Math.round(maxWaitMs / 60000) + ' min, starting the next account anyway.');
            finish(idler.account);
        }, maxWaitMs);
        try {
            idler.start();
        } catch (err) {
            if (log) log.warn(idler.who + ': could not start (' + String(err && err.message ? err.message : err).slice(0, 120) + ').');
            finish(idler.account);
        }
    }

    function finish(account) {
        if (!current || current.account !== account) return false;
        if (timer) { timers.clearTimeout(timer); timer = null; }
        current = null;
        if (waiting.length === 0) { total = 0; started = 0; return true; }
        gapTimer = timers.setTimeout(() => { gapTimer = null; pump(); }, gapNow());
        return true;
    }

    return {
        add(idler) {
            total++;
            waiting.push(idler);
            pump();
        },
        settled(account) { return finish(account); },
        waitingCount: () => waiting.length,
        held: () => held,
        current: () => (current ? current.account : null)
    };
}

module.exports = { createStartQueue, MAX_WAIT_MS };
