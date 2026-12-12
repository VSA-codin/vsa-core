/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Account Health (spec 12.39): the state of an account taken from what the engine really knows (idler status, pause reason, mode, the last
// error class, the web-session reading), never guessed. Pure: it only reads the facts it is given.
// States: queued, connecting, waiting-library, idling, farming, scheduled-pause, paused (by you / by a limit), quarantined, reconnecting,
// rate-limited (Steam asked to back off), blocked (playing elsewhere), auth-required, stopped, error.
// "waiting-library" is reported only when the engine has been waiting for the game list and has nothing to play; "error" only if the engine ever reports that status (today it does not). Nothing is inferred from silence.

const SEVERITY = Object.freeze({ ok: 0, info: 1, warn: 2, bad: 3 });

function derive(f) {
    const now = Number.isFinite(f.now) ? f.now : Date.now();
    let state; let label; let severity = 'ok';
    switch (f.status) {
        case 'queued': state = 'queued'; label = 'Waiting in the start queue'; severity = 'info'; break;
        case 'connecting': state = 'connecting'; label = 'Connecting'; severity = 'info'; break;
        case 'reconnecting':
            if (f.lastErrorKind === 'slow') { state = 'rate-limited'; label = 'Rate limited / back-off'; severity = 'warn'; } else { state = 'reconnecting'; label = 'Reconnecting'; severity = 'warn'; }
            break;
        case 'needs-login': state = 'auth-required'; label = 'Authentication required'; severity = 'bad'; break;
        case 'blocked': state = 'blocked'; label = 'Playing somewhere else'; severity = 'warn'; break;
        case 'paused':
            if (f.pausedBy === 'quarantine' || f.quarantined) { state = 'quarantined'; label = 'In quarantine'; severity = 'warn'; }
            else if (f.pausedBy === 'schedule') { state = 'scheduled-pause'; label = 'Scheduled pause'; }
            else if (f.pausedBy === 'limit') { state = 'paused-limit'; label = 'Paused by the hour limit'; severity = 'info'; }
            else { state = 'paused'; label = 'Paused by you'; severity = 'info'; }
            break;
        case 'stopped': state = 'stopped'; label = 'Stopped'; severity = 'info'; break;
        case 'error': state = 'error'; label = 'Error'; severity = 'bad'; break; // the engine has no such status today: connection errors lead to reconnecting or auth-required
        case 'online':
            if (f.mode === 'farming') { state = 'farming'; label = 'Farming'; }
            else if (f.mode === 'idling') { state = 'idling'; label = 'Idle / rotating'; }
            else if (f.libraryWaitSince !== null && f.libraryWaitSince !== undefined) { state = 'waiting-library'; label = 'Waiting for the game library'; severity = 'info'; }
            else { state = 'online-idle'; label = 'Online, nothing to play'; severity = 'info'; }
            break;
        default: state = 'unknown'; label = 'Unknown'; severity = 'warn';
    }
    const cardAge = Number.isFinite(f.farmCheckedAt) ? Math.max(0, Math.round((now - f.farmCheckedAt) / 1000)) : null;
    return {
        state, label, severity, needsAttention: SEVERITY[severity] >= SEVERITY.warn,
        lastGoodAt: Number.isFinite(f.lastGoodAt) ? f.lastGoodAt : null,
        reconnects: Number.isInteger(f.reconnects) ? f.reconnects : 0,
        lastError: f.lastErrorText ? { text: String(f.lastErrorText).slice(0, 160), kind: f.lastErrorKind || null, at: Number.isFinite(f.lastErrorAt) ? f.lastErrorAt : null } : null,
        cardDataAgeSeconds: cardAge,
        cardDataProblem: f.farmError ? String(f.farmError).slice(0, 160) : null,
        queue: f.status === 'queued' ? 'waiting' : null
    };
}

// An error text safe to keep and show: control characters out, long token-like runs hidden, short.
function safeErrorText(err) {
    const raw = err && err.message ? String(err.message) : 'unknown error';
    return raw.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/[A-Za-z0-9_+/=-]{24,}/g, '[hidden]').replace(/\s+/g, ' ').trim().slice(0, 120) || 'unknown error';
}

// list: rows with a .health. opts: { state, attentionOnly } -> sorted, problems first, then by name for a stable order.
function arrange(list, { state = null, attentionOnly = false } = {}) {
    let out = list.slice();
    if (state) out = out.filter((r) => r.health && r.health.state === state);
    if (attentionOnly) out = out.filter((r) => r.health && r.health.needsAttention);
    return out.sort((a, b) => (SEVERITY[b.health.severity] - SEVERITY[a.health.severity]) || String(a.account).localeCompare(String(b.account)));
}

module.exports = { derive, safeErrorText, arrange, SEVERITY };
