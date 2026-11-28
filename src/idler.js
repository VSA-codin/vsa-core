/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const { selectGames, makeBatches, chooseBatch } = require('./rotation');
const { maskLogin } = require('./privacy');
const { hashFrom } = require('./avatars');
const { planFarm, totalDrops } = require('./farm');

const MIN_ROTATION_DELAY_MS = 60 * 1000;
const RETRY_BASE_MS = 30 * 1000;
const RETRY_MAX_MS = 10 * 60 * 1000;
const SLOW_RETRY_MS = 15 * 60 * 1000;

// What to do after a fatal login/connection error.
//  reauth: the saved login is no longer accepted, a human must run "login" again
//  slow:   Steam asked us to back off (rate limit, logged in elsewhere)
//  retry:  anything else, reconnect with exponential backoff
function classifyError(err, EResult) {
    const code = err && typeof err.eresult === 'number' ? err.eresult : null;

    if (code !== null) {
        const named = (names) => names.map((n) => EResult[n]).filter((v) => typeof v === 'number');

        if (named(['InvalidPassword', 'AccessDenied', 'Expired', 'AccountDisabled']).includes(code)) {
            return 'reauth';
        }
        if (named(['LoggedInElsewhere', 'RateLimitExceeded', 'AccountLoginDeniedThrottle']).includes(code)) {
            return 'slow';
        }
    }

    return 'retry';
}

// Profile names may contain emoji and any language; control and direction-override characters are dropped
// so a name cannot disturb the page or the log.
function cleanName(value) {
    if (typeof value !== 'string') return null;
    const text = value.replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim();
    const chars = Array.from(text);
    return chars.length ? chars.slice(0, 64).join('') : null;
}

const WEB_SESSION_RETRY_MS = 5 * 60 * 1000;

class Idler {
    // client:  a steam-user compatible object (injected so it can be faked in tests)
    // enums:   { EPersonaState, EResult } from steam-user
    // getToken: () => refresh token string or null
    constructor({ account, client, enums, config, store, log, getToken, dryRun = false,
        fetchBadges = null,
        now = () => Date.now(), timers = { setTimeout, clearTimeout },
        onPlanned = () => {}, onNeedsLogin = () => {} }) {
        this.account = account;
        this.label = maskLogin(account);
        // the same public profile name as in "personaName" below (see the getter "who")
        // The name from the Steam profile (public data), shown in the panel instead of the login. null until Steam sends it.
        this.personaName = null;
        // Hash of the profile picture (public data, 40 hex characters), or null until Steam sends it.
        this.avatarHash = null;
        this.client = client;
        this.enums = enums;
        this.config = config;
        this.store = store;
        this.log = log;
        this.getToken = getToken;
        this.dryRun = dryRun;
        this.now = now;
        this.timers = timers;
        this.onPlanned = onPlanned;
        this.onNeedsLogin = onNeedsLogin;
        this.fetchBadges = fetchBadges;

        // Web session cookies for steamcommunity.com (card farming only). Kept in memory, never logged or saved.
        this.cookies = null;
        this.loggedIn = false;
        this.planGeneration = 0;
        this.waitingForSession = false;
        this.lastWebLogOnAt = 0; // when this idler last asked Steam for a new web session after a rejection

        // Last card-drop reading, for the web panel's Farming page.
        this.farmGames = [];
        this.farmCheckedAt = null;
        this.farmError = null;

        // What the web panel shows. Nothing here is a secret.
        this.status = 'connecting';
        this.mode = null;
        this.playing = [];
        this.dropsLeft = null;
        this.batch = null;
        this.lastPlanAt = null;
        this.nextPlanAt = null; // when the rotation timer fires (ms since epoch), for the web panel
        this.paused = false;
        this.pausedBy = null; // 'user' (panel) or 'schedule' (active hours)
        this.restartRotation = false;

        this.blocked = false;
        this.stopped = false;
        this.retries = 0;
        this.rotationTimer = null;
        this.reconnectTimer = null;
    }

    start() {
        const c = this.client;

        c.on('loggedOn', () => this._onLoggedOn());
        c.on('accountInfo', (name) => { this.personaName = cleanName(name); });
        c.on('user', (sid, user) => this._onUser(sid, user));
        c.on('ownershipCached', () => this._plan(false));
        c.on('playingState', (blocked) => this._onPlayingState(blocked));
        c.on('webSession', (sessionId, cookies) => this._onWebSession(cookies));
        c.on('refreshToken', (token) => this._onNewToken(token));
        c.on('disconnected', (eresult, msg) => {
            this.loggedIn = false;
            if (!this.stopped) this.log.warn(this.who + ': disconnected (' + (msg || eresult) + '), Steam will reconnect.');
        });
        c.on('error', (err) => this._onError(err));

        this._logOn();
    }

    snapshot() {
        return {
            account: this.label,
            name: this.personaName || this.who,
            avatar: this.avatarHash ? this.avatarHash.slice(0, 12) : null,
            status: this.status,
            pausedBy: this.paused ? this.pausedBy : null,
            mode: this.mode,
            playingCount: this.playing.length,
            playing: this.playing.slice(),
            dropsLeft: this.dropsLeft,
            batch: this.batch,
            farmEnabled: this.farming,
            farm: {
                enabled: this.farming,
                checkedAt: this.farmCheckedAt,
                error: this.farmError,
                games: this.farmGames.map((g) => Object.assign({}, g, { playing: this.mode === 'farming' && this.playing.includes(g.appid) }))
            },
            lastPlanAt: this.lastPlanAt,
            nextPlanAt: this.nextPlanAt
        };
    }

    // The real games this account owns, for the web panel's game picker.
    library() {
        let owned;
        try { owned = this.client.getOwnedApps(); } catch (err) { return []; }

        const games = selectGames(owned, this.client.picsCache && this.client.picsCache.apps, []);
        return games.map((appid) => {
            const info = this.client.picsCache.apps[appid].appinfo;
            const name = info && info.common && typeof info.common.name === 'string' ? info.common.name : '';
            return { appid, name };
        });
    }

    // Card farming on/off and its numbers, from the web panel. Takes effect at once.
    applyFarm(farm) {
        const wasFarming = this.farming;
        this.config = Object.assign({}, this.config, { farm });
        this.farmError = null;
        if (this.farming && !this.cookies && this.loggedIn) {
            try { this.client.webLogOn(); } catch (e) { /* not logged on, the web session comes with the reconnect */ }
        }
        if (wasFarming || this.farming) {
            this.planGeneration++;
            this.waitingForSession = false;
            this._clearRotationTimer();
            this._plan(false);
        }
        if (!this.farming) {
            this.farmGames = [];
            this.farmCheckedAt = null;
        }
    }

    // New game selection / rotation time from the web panel: start the rotation again at its first batch.
    applySettings(idle) {
        this.config = Object.assign({}, this.config, { idle });
        this.restartRotation = true;
        this._plan(false);
    }

    // Stops playing until resume(). Stays logged in, so resuming is instant.
    // What log lines call this account: the public Steam profile name once Steam has sent it, else the masked login.
    get who() { return this.personaName || this.label; }

    pause(by = 'user') {
        if (this.stopped) return false;
        if (this.paused) {
            // a reached time limit outranks the other reasons
            if (by === 'limit' && this.pausedBy !== 'limit') this.pausedBy = 'limit';
            return false;
        }
        this.paused = true;
        this.pausedBy = by === 'schedule' ? 'schedule' : (by === 'limit' ? 'limit' : 'user');
        this.status = 'paused';
        this.planGeneration++;
        this._clearRotationTimer();
        this.mode = null;
        this.playing = [];
        try { if (!this.dryRun) this.client.gamesPlayed([]); } catch (err) { /* not connected */ }
        this.log.info(this.who + (this.pausedBy === 'schedule' ? ': paused, outside the active hours.' : (this.pausedBy === 'limit' ? ': stopped, the hour limit for this account is reached.' : ': paused from the web panel.')));
        return true;
    }

    resume() {
        if (this.stopped || !this.paused) return false;
        const bySchedule = this.pausedBy === 'schedule';
        const byLimit = this.pausedBy === 'limit';
        this.paused = false;
        this.pausedBy = null;
        this.status = this.blocked ? 'blocked' : (this.loggedIn ? 'online' : 'connecting');
        this.log.info(this.who + (bySchedule ? ': active hours started, resuming.' : (byLimit ? ': hour limit removed or raised, resuming.' : ': resumed from the web panel.')));
        this._plan(false);
        return true;
    }

    stop() {
        this.stopped = true;
        this.status = 'stopped';
        this._clearTimers();

        try {
            if (!this.dryRun) this.client.gamesPlayed([]);
            this.client.logOff();
        } catch (err) {
            // already disconnected
        }
    }

    _logOn() {
        const token = this.getToken();

        if (!token) {
            this._needsLogin('no saved login');
            return;
        }

        this.log.info(this.who + ': logging in');
        this.client.logOn({ refreshToken: token });
    }

    // Persona data for our own account carries the profile picture hash.
    _onUser(sid, user) {
        try {
            if (!user || String(sid) !== String(this.client.steamID)) return;
            const hash = hashFrom(user.avatar_hash);
            if (hash) this.avatarHash = hash;
            if (!this.personaName && typeof user.player_name === 'string') this.personaName = cleanName(user.player_name);
        } catch (err) { /* a malformed update never stops idling */ }
    }

    _requestOwnPersona() {
        try {
            if (typeof this.client.getPersonas === 'function' && this.client.steamID) this.client.getPersonas([this.client.steamID], () => {});
        } catch (err) { /* only the picture is missing then */ }
    }

    _onLoggedOn() {
        this.retries = 0;
        if (!this.paused) this.status = 'online';
        this.log.info(this.who + ': logged in');

        this.loggedIn = true;
        this.client.setPersona(this._personaState(this.config.persona));
        this._requestOwnPersona();
    }

    _personaState(name) {
        const states = this.enums.EPersonaState;
        const map = { online: states.Online, away: states.Away, invisible: states.Invisible, offline: states.Offline };
        return map[name];
    }

    // How you appear to friends (the Steam status menu). Applies at once when logged in,
    // otherwise at the next login. The rotation is not touched.
    setPersona(name) {
        if (this._personaState(name) === undefined) throw new Error('Unknown status: ' + name);
        this.config = Object.assign({}, this.config, { persona: name });
        if (this.loggedIn && !this.stopped) this.client.setPersona(this._personaState(name));
    }

    _onNewToken(token) {
        // Steam issued a renewed token; keep it so the login does not expire.
        try {
            this.store.setToken(this.account, token);
        } catch (err) {
            this.log.warn(this.who + ': could not save the renewed login token.');
        }
    }

    _onPlayingState(blocked) {
        if (blocked && !this.blocked) {
            this.blocked = true;
            if (!this.paused) this.status = 'blocked';
            this._clearRotationTimer();
            this.log.warn(this.who + ': another Steam session is playing a game, idling paused.');
        } else if (!blocked && this.blocked) {
            this.blocked = false;
            if (!this.paused) this.status = 'online';
            this.log.info(this.who + ': the other session stopped playing, resuming.');
            this._plan(false);
        }
    }

    get farming() {
        return Boolean(this.config.farm && this.config.farm.enabled && this.fetchBadges);
    }

    _onWebSession(cookies) {
        this.cookies = Array.isArray(cookies) && cookies.length > 0 ? cookies : null;
        if (this.farming && this.waitingForSession) {
            this.waitingForSession = false;
            this._plan(false);
        }
    }

    _plan(advance) {
        if (this.stopped || this.blocked || this.paused) return;
        if (this.farming) {
            this._planFarm(advance).catch((err) => {
                this.log.warn(this.who + ': card farming plan failed (' + (err && err.message ? err.message : 'unknown') + '), idling normally.');
                this._planRotation(advance);
            });
            return;
        }
        this._planRotation(advance);
    }

    // Card farming: play every game that still has drops left. When nothing is
    // left (or Steam cannot be read) fall back to the normal rotation, which
    // looks at the drops again at its next turn.
    async _planFarm(advance) {
        if (!this.cookies) {
            this.waitingForSession = true;
            this.log.info(this.who + ': waiting for the Steam web session before reading card drops.');
            return;
        }

        const generation = ++this.planGeneration;
        const { farm, idle } = this.config;
        let result;

        try {
            result = await this.fetchBadges({
                steamId: String(this.client.steamID.getSteamID64()),
                cookies: this.cookies
            });
        } catch (err) {
            if (generation !== this.planGeneration || this.stopped || this.blocked) return;

            if (err && err.code === 'SESSION') {
                // The web session ran out. Ask for a new one; the "webSession" event plans again.
                // If a session that was requested a moment ago is refused as well, asking again
                // would only repeat the same request in a tight loop: idle normally and try again later.
                const why = err.message ? String(err.message).slice(0, 200) : 'unknown';
                const at = this.now();
                this.cookies = null;
                if (this.lastWebLogOnAt && at - this.lastWebLogOnAt < WEB_SESSION_RETRY_MS) {
                    this.waitingForSession = false;
                    this.farmError = why;
                    this.log.warn(this.who + ': Steam refused a new web session too (' + why + '), idling normally and trying again later.');
                    this._planRotation(advance);
                    return;
                }
                this.lastWebLogOnAt = at;
                this.waitingForSession = true;
                this.log.warn(this.who + ': the Steam web session expired (' + why + '), requesting a new one.');
                try { this.client.webLogOn(); } catch (e) { /* not logged on, reconnect will do it */ }
                return;
            }

            this.farmError = err && err.message ? String(err.message).slice(0, 200) : 'unknown';
            this.log.warn(this.who + ': could not read card drops (' + (err && err.message ? err.message : 'unknown') + '), idling normally.');
            this._planRotation(advance);
            return;
        }

        if (generation !== this.planGeneration || this.stopped || this.blocked) return;

        this.farmCheckedAt = this.now();
        this.farmError = null;
        this.farmGames = result.badges
            .filter((b) => b && Number.isInteger(b.appid) && b.appid > 0 && b.dropsRemaining > 0 && !idle.excludeApps.includes(b.appid))
            .sort((a, b) => (b.hours || 0) - (a.hours || 0) || a.appid - b.appid)
            .slice(0, 200)
            .map((b) => ({ appid: b.appid, dropsRemaining: b.dropsRemaining, hours: b.hours }));

        if (result.rows === 0) {
            this.log.warn(this.who + ': the badge page had no game rows (empty library, private profile, or Steam changed the page). Idling normally.');
        }

        let owned = null;
        try { owned = this.client.getOwnedApps(); } catch (e) { /* ownership not cached yet */ }

        const list = planFarm(result.badges, {
            owned,
            excluded: idle.excludeApps,
            simultaneous: farm.simultaneous
        });

        if (list.length === 0) {
            this.log.info(this.who + ': no card drops left to farm.');
            this._planRotation(advance);
            return;
        }

        this.log.info(
            this.who + ': ' + (this.dryRun ? 'would farm' : 'farming') + ' cards in ' + list.length + ' game(s) (' +
            totalDrops(result.badges, idle.excludeApps) + ' drops left in total), checking again in ' + farm.recheckMinutes + ' min'
        );

        this.mode = 'farming';
        this.playing = list;
        this.dropsLeft = totalDrops(result.badges, idle.excludeApps);
        this.batch = null;
        this.lastPlanAt = this.now();

        this._clearRotationTimer();
        if (!this.dryRun) {
            this.client.gamesPlayed(list);
            const recheckMs = farm.recheckMinutes * 60 * 1000;
            this.rotationTimer = this.timers.setTimeout(() => this._plan(false), recheckMs);
            this.nextPlanAt = this.now() + recheckMs;
        }

        this.onPlanned(this.account);
    }

    _planRotation(advance) {
        if (this.stopped || this.blocked || this.paused) return;

        const { idle } = this.config;
        let owned;

        try {
            owned = this.client.getOwnedApps();
        } catch (err) {
            this.log.warn(this.who + ': game list not available yet.');
            return;
        }

        const games = selectGames(owned, this.client.picsCache && this.client.picsCache.apps, idle.excludeApps,
            { mode: idle.mode, selectedApps: idle.selectedApps });
        const batches = makeBatches(games, idle.batchSize);
        const now = this.now();
        const intervalMs = idle.rotateHours * 3600 * 1000;

        const restart = this.restartRotation;
        this.restartRotation = false;

        const choice = chooseBatch({
            batches,
            state: restart ? null : this.store.getState(this.account),
            now,
            intervalMs,
            advance
        });

        if (!choice) {
            this.mode = null;
            this.playing = [];
            this.log.warn(this.who + ': no games found to idle.');
            this.onPlanned(this.account);
            return;
        }

        if (choice.changed) {
            this.store.setState(this.account, { batchIndex: choice.batchIndex, rotatedAt: choice.rotatedAt });
        }

        const batch = batches[choice.batchIndex];
        this.log.info(
            this.who + ': ' + (this.dryRun ? 'would idle' : 'idling') + ' batch ' +
            (choice.batchIndex + 1) + '/' + batches.length + ' (' + batch.length + ' of ' +
            games.length + ' ' + (idle.mode === 'selected' ? 'selected ' : '') + 'games)' +
            (batches.length > 1 ? ', next rotation in about ' + idle.rotateHours + ' h' : '')
        );

        this.mode = 'idling';
        this.playing = batch;
        this.dropsLeft = null;
        this.batch = { index: choice.batchIndex + 1, total: batches.length };
        this.lastPlanAt = now;

        if (!this.dryRun) this.client.gamesPlayed(batch);

        this._clearRotationTimer();
        if (!this.dryRun) {
            const delay = Math.max(MIN_ROTATION_DELAY_MS, choice.rotatedAt + intervalMs - now);
            this.rotationTimer = this.timers.setTimeout(() => this._plan(true), delay);
            this.nextPlanAt = now + delay;
        }

        this.onPlanned(this.account);
    }

    _onError(err) {
        this.loggedIn = false;
        if (this.stopped) return;

        this._clearTimers();
        const kind = classifyError(err, this.enums.EResult);

        // Never log err.message blindly for reauth: it can echo request details.
        if (kind === 'reauth') {
            this._needsLogin('Steam no longer accepts the saved login');
            return;
        }

        const delay = kind === 'slow'
            ? SLOW_RETRY_MS
            : Math.min(RETRY_BASE_MS * Math.pow(2, this.retries), RETRY_MAX_MS);

        this.retries++;
        if (!this.paused) this.status = 'reconnecting';
        this.log.warn(
            this.who + ': connection error (' + (err && err.message ? err.message : 'unknown') +
            '), retrying in ' + Math.round(delay / 1000) + ' s.'
        );
        this.reconnectTimer = this.timers.setTimeout(() => {
            this.reconnectTimer = null;
            if (!this.stopped) this._logOn();
        }, delay);
    }

    _needsLogin(reason) {
        this.stopped = true;
        this.status = 'needs-login';
        this.mode = null;
        this.playing = [];
        this._clearTimers();
        this.log.error(this.who + ': ' + reason + '. Run "vsa-idle login" again for this account.');
        this.onNeedsLogin(this.account);
    }

    _clearRotationTimer() {
        if (this.rotationTimer) {
            this.timers.clearTimeout(this.rotationTimer);
            this.rotationTimer = null;
            this.nextPlanAt = null;
        }
    }

    _clearTimers() {
        this.planGeneration++; // drops the result of any card-drop lookup still in flight
        this._clearRotationTimer();
        if (this.reconnectTimer) {
            this.timers.clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }
    }
}

module.exports = { Idler, classifyError };
