/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const { selectGames, makeBatches, chooseBatch } = require('./rotation');
const { maskLogin } = require('./privacy');
const { hashFrom } = require('./avatars');
const { totalDrops } = require('./farm');
const farmScheduler = require('./farm-scheduler');
const confidence = require('./data-confidence');
const accountHealth = require('./account-health');

const MIN_ROTATION_DELAY_MS = 60 * 1000;
const RELOGIN_DELAY_MS = 3000;
const LIBRARY_RELOGIN_AFTER_MS = 15 * 60 * 1000;
const LIBRARY_RELOGIN_EVERY_MS = 30 * 60 * 1000;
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

// a public profile name can identify a person: it is hidden in log lines and reports from the moment Steam tells us (src/redact.js)
const learnName = (name) => { if (name) require('./redact').learn(name, 'name'); };

const WEB_SESSION_RETRY_MS = 5 * 60 * 1000;

class Idler {
    // Every change of status goes through here so the event bus (spec 24.1) sees it; the value itself is what the panel always showed.
    get status() { return this._status; }
    set status(value) {
        const from = this._status;
        this._status = value;
        if (from !== undefined && from !== value) this._emit('account.status.changed', { from, to: value });
    }

    _emit(type, data) {
        if (!this.events) return;
        try { this.events.publish(type, { source: 'idler', account: this.label, data }); } catch (err) { /* an event that does not fit the schema is dropped; the idler goes on */ }
    }

    // client:  a steam-user compatible object (injected so it can be faked in tests)
    // enums:   { EPersonaState, EResult } from steam-user
    // getToken: () => refresh token string or null
    constructor({ account, client, enums, config, store, log, getToken, dryRun = false,
        fetchBadges = null, farmHistory = null, events = null,
        now = () => Date.now(), timers = { setTimeout, clearTimeout },
        onPlanned = () => {}, onNeedsLogin = () => {}, onSettled = () => {} }) {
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
        this.events = events; // src/event-bus.js (or null)
        this.farmHistory = farmHistory; // src/farm-history.js (or null: nothing is recorded)
        this.checkLimiter = farmScheduler.createCheckLimiter({ now: () => this.now() });
        this.farmQueue = [];

        // Web session cookies for steamcommunity.com (card farming; and, only for an account the owner added to the R4R bot, the
        // R4R panel module copies them to a private file for the bot). Kept in memory, never logged.
        this.cookies = null;
        this.loggedIn = false;
        this.planGeneration = 0;
        this.waitingForSession = false;
        this.lastWebLogOnAt = 0; // when this idler last asked Steam for a new web session after a rejection

        // Last card-drop reading, for the web panel's Farming page.
        this.farmGames = [];
        this.farmCheckedAt = null;
        this.farmError = null;
        this.lastGoodAt = null; this.reconnects = 0; this.lastErrorText = null; this.lastErrorKind = null; this.lastErrorAt = null; // account health (src/account-health.js)
        this.farmConfInput = null; // what the last badge reading gave, for the data-confidence record (src/data-confidence.js)

        // What the web panel shows. Nothing here is a secret.
        // 'queued' until start() is called: accounts start one after another (src/start-queue.js)
        this._status = 'queued';
        this.started = false;
        this.onSettled = onSettled;
        this.verifyTimer = null;
        this.verifyRuns = 0;
        this.mode = null;
        this.playing = [];
        this.dropsLeft = null;
        this.batch = null;
        this.lastPlanAt = null;
        this.nextPlanAt = null; // when the rotation timer fires (ms since epoch), for the web panel
        this.paused = false;
        this.pausedBy = null; // 'user' (panel), 'schedule' (active hours), 'limit' or 'quarantine'
        this.quarantined = false; // src/quarantine.js: no new operation, no resume, invisible to modules, until released by hand
        this.restartRotation = false;

        this.blocked = false;
        this.stopped = false;
        this.retries = 0;
        this.rotationTimer = null;
        this.reconnectTimer = null;
        this.libraryTimer = null;
        this.libraryTries = 0;
        this.libraryWaitSince = null; // since when the account has been waiting for its game list
        this.libraryRelogAt = 0;      // when the login was last restarted because of a missing game list
        this.downSince = this.now(); // since when the account has not been logged in (for the stuck-login check)
    }

    start() {
        const c = this.client;
        this.started = true;
        if (this.status === 'queued') this.status = 'connecting';
        this.downSince = this.now();

        c.on('loggedOn', () => this._onLoggedOn());
        c.on('accountInfo', (name) => { this.personaName = cleanName(name); learnName(this.personaName); });
        c.on('user', (sid, user) => this._onUser(sid, user));
        c.on('ownershipCached', () => { this._plan(false); this._verifyLibrary(); });
        c.on('playingState', (blocked) => this._onPlayingState(blocked));
        c.on('webSession', (sessionId, cookies) => this._onWebSession(cookies));
        c.on('refreshToken', (token) => this._onNewToken(token));
        c.on('disconnected', (eresult, msg) => {
            this.loggedIn = false;
            if (!this.downSince) this.downSince = this.now();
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
            quarantined: this.quarantined,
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
                confidence: confidence.fromBadges(Object.assign({ now: this.now() }, this.farmConfInput || {})),
                mode: this.config.farm ? (this.config.farm.mode || 'balanced') : 'balanced',
                queue: this.farmQueue.slice(0, 100).map((q) => Object.assign({}, q, { playing: this.mode === 'farming' && this.playing.includes(q.appid) })),
                readings: this.farmHistory ? this.farmHistory.status(this.label) : null,
                completion: this.farmHistory ? this.farmHistory.completion(this.label) : null,
                checkNow: this.checkLimiter.status(),
                games: this.farmGames.map((g) => Object.assign({}, g, { playing: this.mode === 'farming' && this.playing.includes(g.appid) }))
            },
            lastPlanAt: this.lastPlanAt,
            nextPlanAt: this.nextPlanAt,
            health: accountHealth.derive({ status: this.status, pausedBy: this.paused ? this.pausedBy : null, quarantined: this.quarantined, mode: this.mode, libraryWaitSince: this.libraryWaitSince, lastGoodAt: this.lastGoodAt, reconnects: this.reconnects, lastErrorText: this.lastErrorText, lastErrorKind: this.lastErrorKind, lastErrorAt: this.lastErrorAt, farmCheckedAt: this.farming ? this.farmCheckedAt : null, farmError: this.farming ? this.farmError : null, now: this.now() })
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

    // For a panel module that works with this account's web session (the R4R bot page): the public SteamID, a display
    // name and the current cookies, or nulls while the account is not signed in.
    webSessionInfo() {
        const id = this.loggedIn && this.client && this.client.steamID;
        return { steamId: id ? String(id.getSteamID64()) : null, name: this.who, cookies: this.cookies };
    }

    // Asks Steam for a fresh web session (the "webSession" event delivers it). At most once per WEB_SESSION_RETRY_MS.
    renewWebSession() {
        if (this.stopped || !this.loggedIn || !this.client || typeof this.client.webLogOn !== 'function') return false;
        const at = this.now();
        if (this.lastWebLogOnAt && at - this.lastWebLogOnAt < WEB_SESSION_RETRY_MS) return false;
        this.lastWebLogOnAt = at;
        try {
            this.client.webLogOn();
            return true;
        } catch (err) {
            return false;
        }
    }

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

    // Quarantine (spec 12.9): stops the account's work and keeps it stopped. Data stays for diagnosis. Releasing leaves it PAUSED: the owner resumes by hand after checking.
    setQuarantine(on) {
        const was = this.quarantined;
        this.quarantined = Boolean(on);
        if (this.quarantined && !was) {
            this.pause('user');
            if (this.paused) this.pausedBy = 'quarantine';
            this.log.warn(this.who + ': IN QUARANTINE. Nothing runs for this account until you release it.');
        } else if (!this.quarantined && was) {
            if (this.paused) this.pausedBy = 'user';
            this.log.info(this.who + ': quarantine released. The account stays paused: resume it when you checked it.');
        }
        return this.quarantined !== was;
    }

    resume() {
        if (this.stopped || !this.paused || this.quarantined) return false;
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
        this._settled();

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
        try {
            this.client.logOn({ refreshToken: token });
        } catch (err) {
            // For example "Already logged on" while a log-off is still being finished: try again shortly instead of staying down.
            this.log.warn(this.who + ': could not start the login (' + String(err && err.message ? err.message : err).slice(0, 120) + '), trying again in 10 s.');
            if (this.reconnectTimer) this.timers.clearTimeout(this.reconnectTimer);
            this.reconnectTimer = this.timers.setTimeout(() => {
                this.reconnectTimer = null;
                if (!this.stopped) this._logOn();
            }, 10000);
        }
    }

    // Signs out and in again. The log-off needs a moment to finish (logging on at once is refused), so the login follows after 3 s.
    _relogin() {
        this.loggedIn = false;
        this.downSince = this.now();
        try { this.client.logOff(); } catch (err) { /* not connected */ }
        if (this.reconnectTimer) this.timers.clearTimeout(this.reconnectTimer);
        this.reconnectTimer = this.timers.setTimeout(() => {
            this.reconnectTimer = null;
            if (!this.stopped) this._logOn();
        }, RELOGIN_DELAY_MS);
    }

    // Persona data for our own account carries the profile picture hash.
    _onUser(sid, user) {
        try {
            if (!user || String(sid) !== String(this.client.steamID)) return;
            const hash = hashFrom(user.avatar_hash);
            if (hash) this.avatarHash = hash;
            if (!this.personaName && typeof user.player_name === 'string') { this.personaName = cleanName(user.player_name); learnName(this.personaName); }
        } catch (err) { /* a malformed update never stops idling */ }
    }

    _requestOwnPersona() {
        try {
            if (typeof this.client.getPersonas === 'function' && this.client.steamID) this.client.getPersonas([this.client.steamID], () => {});
        } catch (err) { /* only the picture is missing then */ }
    }

    _onLoggedOn() {
        this.retries = 0;
        this.libraryLogged = false;
        if (!this.paused) this.status = 'online';
        this.log.info(this.who + ': logged in');

        this.loggedIn = true;
        this.lastGoodAt = this.now();
        this.downSince = null;
        this.client.setPersona(this._personaState(this.config.persona));
        this._requestOwnPersona();

        // After a reconnect Steam may have forgotten what was playing: send it again. And if the library event never
        // comes (it sometimes does not), the retry below makes the plan anyway.
        if (this.mode && this.playing.length && !this.paused && !this.blocked && !this.dryRun) {
            try { this.client.gamesPlayed(this.playing); } catch (err) { /* the plan below sends it again */ }
        }
        if (!this.mode) this._retryLibrary();
    }

    // For the watchdog: is the account supposed to be online right now, and is it?
    health() {
        const expected = this.started && !this.stopped && this.status !== 'needs-login' && !this.dryRun;
        return { expected, up: this.loggedIn };
    }

    // A login that neither succeeds nor fails for a long time (Steam never answers) is started again.
    // Called once a minute. Returns true when it restarted the login.
    checkStuck(maxMs = 15 * 60 * 1000) {
        if (!this.started || this.stopped || this.loggedIn || this.status === 'needs-login' || this.reconnectTimer) return false;
        if (!this.downSince || this.now() - this.downSince < maxMs) return false;
        this.log.warn(this.who + ': no login for ' + Math.round((this.now() - this.downSince) / 60000) + ' min, trying again.');
        this._relogin();
        return true;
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
            this.farmConfInput = { result: null, error: this.farmError, fetchedAt: null };
            this._recordFarm({ error: this.farmError });
            this._emit('farm.read.failed', { kind: 'read-error' });
            this.log.warn(this.who + ': could not read card drops (' + (err && err.message ? err.message : 'unknown') + '), idling normally.');
            this._planRotation(advance);
            return;
        }

        if (generation !== this.planGeneration || this.stopped || this.blocked) return;

        // An unreadable page is NOT "no drops": a page without rows, or only rows whose drops text is not understood, is reported
        // as a failed reading (the panel shows the reason) instead of a quiet zero.
        const unrecognized = Number.isInteger(result.unrecognized) ? result.unrecognized : 0;
        const unreadable = result.rows === 0 || (result.badges.length > 0 && unrecognized === result.badges.length);
        this.farmCheckedAt = this.now();
        this.farmConfInput = { result, fetchedAt: this.farmCheckedAt };
        this._recordFarm({ result });
        this.farmError = unreadable
            ? (result.rows === 0 ? 'the badge page had no game rows (private profile, empty list or Steam changed the page)' : 'the drops text of the badge rows was not understood (Steam changed the page?)')
            : null;
        this.farmGames = result.badges
            .filter((b) => b && Number.isInteger(b.appid) && b.appid > 0 && b.dropsRemaining > 0 && !idle.excludeApps.includes(b.appid) && !(farm.excluded || []).includes(b.appid))
            .sort((a, b) => (b.hours || 0) - (a.hours || 0) || a.appid - b.appid)
            .slice(0, 200)
            .map((b) => ({ appid: b.appid, dropsRemaining: b.dropsRemaining, hours: b.hours }));

        if (unreadable) this._emit('farm.read.failed', { kind: 'unreadable' });
        else this._emit('farm.progress.updated', { games: this.farmGames.length, dropsLeft: this.farmGames.reduce((n, g) => n + g.dropsRemaining, 0) });

        if (unreadable) {
            this.log.warn(this.who + ': card drops could not be read: ' + this.farmError + '. Idling normally.');
        } else if (unrecognized > 0) {
            this.log.warn(this.who + ': ' + unrecognized + ' badge row(s) had drops text that was not understood; those games are not farmed.');
        }

        let owned = null;
        try { owned = this.client.getOwnedApps(); } catch (e) { /* ownership not cached yet */ }

        const excluded = [...new Set([...idle.excludeApps, ...(farm.excluded || [])])];
        const plan = farmScheduler.plan(result.badges, { owned, excluded, priority: farm.priority || [], mode: farm.mode || 'balanced', simultaneous: farm.simultaneous });
        this.farmQueue = plan.queue.slice(0, 200);
        const list = plan.active;

        if (list.length === 0) {
            this.log.info(this.who + ': no card drops left to farm.');
            this._planRotation(advance);
            return;
        }

        this.log.info(
            this.who + ': ' + (this.dryRun ? 'would farm' : 'farming') + ' cards in ' + list.length + ' game(s) (' +
            totalDrops(result.badges, excluded) + ' drops left in total), checking again in ' + farm.recheckMinutes + ' min'
        );

        this.mode = 'farming';
        this.playing = list;
        this.dropsLeft = totalDrops(result.badges, excluded);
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

    _recordFarm({ result = null, error = null }) {
        if (!this.farmHistory) return;
        try { this.farmHistory.record(this.label, { result, error, parserVersion: require('./badges').PARSER_VERSION }); } catch (err) { /* history is optional and must never break farming */ }
    }

    // "Check now" from the panel or CLI: reads the badge page again and plans, within the cooldown and hourly cap (src/farm-scheduler.js).
    // It cannot be used to read more often than that, and it does nothing when farming is off or the account is stopped, paused or blocked.
    checkNow() {
        if (!this.farming) return { ok: false, reason: 'card farming is off for this account' };
        if (this.stopped || this.blocked || this.paused) return { ok: false, reason: 'the account is stopped, paused or blocked' };
        const gate = this.checkLimiter.attempt();
        if (!gate.ok) return gate;
        this._plan(false);
        return { ok: true };
    }

    // Tells the start queue that this account is done (its library is complete, or it failed or stopped), so the next one may start.
    _settled() {
        try { this.onSettled(this.account); } catch (err) { /* the queue must never break an account */ }
    }

    // After Steam says the library is cached: make sure every owned app has its app data. Apps without data (Steam can answer
    // a first request without it) are asked for again, up to three rounds in groups of 100; apps Steam itself reports as unknown
    // are final. Only then is the account "settled" and the next one may start. A library that is still incomplete is checked
    // again later (10 min, three times). Without getProductInfo (tests) the check is skipped.
    async _verifyLibrary() {
        if (this.verifying) return;
        const c = this.client;
        if (typeof c.getProductInfo !== 'function' || !c.picsCache) { this._settled(); return; }
        this.verifying = true;
        if (this.verifyTimer) { this.timers.clearTimeout(this.verifyTimer); this.verifyTimer = null; }

        let missing = [];
        let unknown = 0;
        try {
            const unknownIds = new Set();
            const hasData = (appid) => Boolean(c.picsCache.apps && c.picsCache.apps[appid] && c.picsCache.apps[appid].appinfo);
            for (let round = 0; round < 3; round++) {
                if (this.stopped || !this.loggedIn) return;
                const owned = c.getOwnedApps();
                missing = owned.filter((appid) => !hasData(appid) && !unknownIds.has(appid));
                if (missing.length === 0) break;
                for (let i = 0; i < missing.length; i += 100) {
                    if (this.stopped || !this.loggedIn) return;
                    try {
                        const result = await new Promise((resolve) => {
                            const timer = this.timers.setTimeout(() => resolve(null), 90000);
                            const done = (value) => { this.timers.clearTimeout(timer); resolve(value); };
                            c.getProductInfo(missing.slice(i, i + 100), [], true).then(done, () => done(null));
                        });
                        if (result && Array.isArray(result.unknownApps)) result.unknownApps.forEach((id) => unknownIds.add(id));
                    } catch (err) { /* the next round asks again */ }
                }
            }
            const owned = c.getOwnedApps();
            missing = owned.filter((appid) => !hasData(appid) && !unknownIds.has(appid));
            unknown = owned.filter((appid) => unknownIds.has(appid)).length;
        } catch (err) {
            missing = [-1];
        } finally {
            this.verifying = false;
        }

        if (this.stopped) return;
        const games = (() => { try { return selectGames(c.getOwnedApps(), c.picsCache.apps, []).length; } catch (err) { return 0; } })();
        if (missing.length === 0) {
            this.log.info(this.who + ': library checked: complete (' + games + ' games' + (unknown ? ', ' + unknown + ' apps Steam has no data for' : '') + ').');
            // New app data can add games: plan again only when the number of games changed since the first plan.
            if (this.plannedGames !== undefined && this.plannedGames !== games) this._plan(false);
        } else {
            // "Still without data" is normal for a big library right after a sign-in (Steam hands the data out slowly): a note while a retry is
            // coming, a warning only when this was the last try or the library could not be read at all.
            const retryComing = this.verifyRuns < 3 && !this.verifyTimer;
            const text = this.who + ': library check: ' + (missing[0] === -1 ? 'could not be read' : missing.length + ' apps still without data') + (retryComing ? ', trying again in 10 min.' : ', not asked for again until the next start.');
            if (missing[0] !== -1 && retryComing) this.log.info(text);
            else this.log.warn(text);
            if (this.verifyRuns < 3 && !this.verifyTimer) {
                this.verifyRuns++;
                this.verifyTimer = this.timers.setTimeout(() => { this.verifyTimer = null; if (!this.stopped && this.loggedIn) this._verifyLibrary(); }, 10 * 60 * 1000);
            }
        }
        this._settled();
    }

    // Once per sign-in: how big the library is and for how many apps Steam gave no app data (those cannot be told apart
    // from non-games, so they are not offered). Counts only, no names.
    _logLibrarySize(owned, games) {
        if (this.libraryLogged) return;
        this.libraryLogged = true;
        const pics = (this.client.picsCache && this.client.picsCache.apps) || {};
        const noData = owned.filter((appid) => !(pics[appid] && pics[appid].appinfo)).length;
        this.log.info(this.who + ': library: ' + owned.length + ' owned apps, ' + games.length + ' games, ' + noData + ' without app data.');
    }

    _planRotation(advance) {
        if (this.stopped || this.blocked || this.paused) return;

        const { idle } = this.config;
        let owned;

        try {
            owned = this.client.getOwnedApps();
        } catch (err) {
            this.log.warn(this.who + ': game list not available yet.');
            this._retryLibrary();
            return;
        }

        const games = selectGames(owned, this.client.picsCache && this.client.picsCache.apps, idle.excludeApps,
            { mode: idle.mode, selectedApps: idle.selectedApps });
        this._logLibrarySize(owned, games);
        this.plannedGames = games.length;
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
            this._retryLibrary();
            this.onPlanned(this.account);
            return;
        }

        this._clearLibraryTimer();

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
        if (!this.downSince) this.downSince = this.now();
        if (this.stopped) return;

        this._clearTimers();
        const kind = classifyError(err, this.enums.EResult);
        this.lastErrorText = accountHealth.safeErrorText(err); this.lastErrorKind = kind; this.lastErrorAt = this.now();
        if (kind !== 'reauth') this.reconnects++;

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
        this._settled();
    }

    // Steam sometimes sends the game list late (or not at all after a reconnect) and the "ownershipCached" event
    // then never plans again. Ask again after 30 s, 1, 2 and 5 minutes, and every 5 minutes after that.
    _retryLibrary() {
        if (this.stopped || this.paused || this.blocked || this.libraryTimer) return;
        const steps = [30, 60, 120, 300];
        const secs = steps[Math.min(this.libraryTries, steps.length - 1)];
        this.libraryTries++;
        if (this.libraryWaitSince === null) this.libraryWaitSince = this.now();
        this.libraryTimer = this.timers.setTimeout(() => {
            this.libraryTimer = null;
            if (this.stopped || this.paused || this.blocked || !this.loggedIn) return;
            if (this.mode) { this.libraryTries = 0; this.libraryWaitSince = null; return; }

            // The list is still missing: look again cheaply, without reading the card drops from steamcommunity.com each time.
            let ready = true;
            try { this.client.getOwnedApps(); } catch (err) { ready = false; }

            // Still no game list after 15 minutes: Steam probably dropped the request that fetches it. A new login asks again.
            // At most once every 30 minutes.
            const waited = this.now() - this.libraryWaitSince;
            if (!ready && !(waited >= LIBRARY_RELOGIN_AFTER_MS && this.now() - this.libraryRelogAt >= LIBRARY_RELOGIN_EVERY_MS && !this.dryRun)) {
                this._retryLibrary();
                return;
            }
            if (!ready) {
                this.log.warn(this.who + ': no game list after ' + Math.round(waited / 60000) + ' min, signing in again to ask for it.');
                this.libraryRelogAt = this.now();
                this.libraryWaitSince = null;
                this.libraryTries = 0;
                this._relogin();
                return;
            }
            this._plan(false);
        }, secs * 1000);
    }

    _clearLibraryTimer() {
        this.libraryTries = 0;
        this.libraryWaitSince = null;
        if (this.libraryTimer) {
            this.timers.clearTimeout(this.libraryTimer);
            this.libraryTimer = null;
        }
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
        this._clearLibraryTimer();
        if (this.verifyTimer) {
            this.timers.clearTimeout(this.verifyTimer);
            this.verifyTimer = null;
        }
        if (this.reconnectTimer) {
            this.timers.clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }
    }
}

module.exports = { Idler, classifyError };
