'use strict';

// Owner: VSA | Discord: ._vsa
//
// Lets systemd notice a service that is alive but stuck. systemd starts the service with WatchdogSec=N and expects a
// "WATCHDOG=1" message at least every N seconds; when none comes it kills and restarts the service.
// This file sends the message from a timer, but only while the program is healthy:
//   - the timer lives in the same event loop as everything else, so a frozen loop stops the messages by itself;
//   - when accounts are supposed to be online and none has been for `graceMs` (20 minutes by default), the messages stop too.
// Without systemd (no NOTIFY_SOCKET) it does nothing. Node cannot write to the systemd socket directly, so the
// message is sent with the "systemd-notify" tool that ships with systemd (the unit needs NotifyAccess=all).

const { execFile } = require('node:child_process');

function createWatchdog({ env = process.env, exec = execFile, setIntervalFn = setInterval, now = Date.now, getHealth, log, graceMs = 20 * 60 * 1000, startedAt = now() }) {
    const usec = Number(env.WATCHDOG_USEC);
    if (!env.NOTIFY_SOCKET || !Number.isFinite(usec) || usec <= 0) return { active: false, tick() {}, stop() {} };

    const everyMs = Math.max(5000, Math.floor(usec / 1000 / 3));
    let downSince = null;
    let warned = false;

    function healthy() {
        let h;
        try { h = getHealth(); } catch (err) { return true; } // a bug in the check must not restart a working service
        const expected = h.filter((x) => x.expected);
        if (expected.length === 0 || expected.some((x) => x.up)) { downSince = null; warned = false; return true; }
        if (downSince === null) downSince = now();
        return now() - downSince < graceMs || now() - startedAt < graceMs;
    }

    function tick() {
        if (!healthy()) {
            if (!warned) {
                warned = true;
                log.warn('watchdog: no account has been online for ' + Math.round(graceMs / 60000) + ' minutes, letting systemd restart the service.');
            }
            return false;
        }
        exec('systemd-notify', ['WATCHDOG=1'], { timeout: 5000 }, () => {});
        return true;
    }

    const timer = setIntervalFn(tick, everyMs);
    if (timer && typeof timer.unref === 'function') timer.unref();
    tick();
    return { active: true, everyMs, tick, stop() { clearInterval(timer); } };
}

module.exports = { createWatchdog };
