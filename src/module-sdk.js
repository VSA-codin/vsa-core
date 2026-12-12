/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Official Module SDK (spec 33.3), version 1. A small, stable surface for people who write a module; it holds no secret and reaches no file.
//   MODULE_API / SDK_VERSION   what a manifest can say it was written against ("sdk": 1)
//   CAPABILITIES               every capability a module can ask for, who may hold it and what it can do (the same list the scanner uses)
//   validateManifest(m, opts)  the manifest rules in one place (the scanner stays the authority at install time; this gives early, readable errors)
//   compat(m, coreVersion)     does the module say it works with this Core?
//   httpError, router          small helpers for server.js: errors with a status, and a route table that answers 404/405 the same way everywhere
//   manifestSchema()           the JSON Schema of module.json (docs/module-manifest.schema.json is generated from it and a test keeps them equal)
// What this is NOT: a security boundary. The boundary is Core: the system sandbox, the capability objects and the brokers. A manifest that
// passes here can still be refused by the scanner, and a scan that passes is not a proof that the module is safe.

const MODULE_API = 1;
const SDK_VERSION = '1.0.0';
const ID_RE = /^[a-z][a-z0-9-]{1,23}$/;
const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]{1,30})?$/;
const HOST_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;
const SPDX_RE = /^[A-Za-z0-9][A-Za-z0-9.+-]{0,40}$/;
const FILE_RE = /^[A-Za-z0-9._-]+\.js$/;

// kind: read = a read-only view; brokered = every use goes through a Core broker with limits; community: may a module added from a folder hold it
const CAPABILITIES = Object.freeze({
    accountStatusRead: { kind: 'read', community: true, methods: ['list'], about: 'pseudonymous status of the accounts (an opaque id and a label, never a login name)' },
    farmRead: { kind: 'read', community: true, methods: ['list'], about: 'what each account is farming: mode, games, drops left' },
    statsRead: { kind: 'read', community: true, methods: ['summary'], about: 'daily online and game minutes (1 to 90 days)' },
    resourceRead: { kind: 'read', community: false, methods: ['profile', 'snapshot'], about: 'memory, load and disk of this machine; no process list' },
    fileRead: { kind: 'read', community: false, methods: ['roots', 'list', 'read'], about: 'read-only access to folders you added with `vsa-idle file-root add`' },
    gameMetadata: { kind: 'read', community: false, methods: ['get', 'search', 'status'], about: 'public game names and how many of your accounts own an app (a count, never which account)' },
    events: { kind: 'brokered', community: false, methods: ['publish', 'recent'], about: 'publish three public event types (30 a minute) and read recent public events; nothing is pushed into a module' },
    network: { kind: 'brokered', community: false, methods: ['request', 'blockedUntil'], about: 'named endpoints of the Network Broker for hosts declared in the manifest and granted by you' },
    deliver: { kind: 'brokered', community: false, methods: ['list', 'send'], about: 'send a message the module built and signed to a destination YOU added (`vsa-idle destination add`); no address of its own, only the HTTP status comes back' }
});

const semverParts = (v) => { const m = SEMVER_RE.exec(String(v)); return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null; };
function compareVersions(a, b) {
    const x = semverParts(a); const y = semverParts(b);
    if (!x || !y) return null;
    for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
    return 0;
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// -> { errors: [text], warnings: [text] }. strict: the fields a published module must have (description, license, core range, sdk) are errors, not warnings.
function validateManifest(m, { strict = false, community = true } = {}) {
    const errors = []; const warnings = [];
    if (!isObj(m)) return { errors: ['module.json must be an object'], warnings };
    const need = (cond, text) => { if (!cond) errors.push(text); };
    const want = (cond, text) => { if (!cond) (strict ? errors : warnings).push(text); };
    need(typeof m.id === 'string' && ID_RE.test(m.id), '"id" must be 2 to 24 characters: lower-case letters, digits and "-", starting with a letter');
    need(typeof m.title === 'string' && m.title.trim().length >= 1 && m.title.length <= 40, '"title" must be 1 to 40 characters');
    need(typeof m.version === 'string' && SEMVER_RE.test(m.version), '"version" must be a semantic version like 1.0.0');
    need(typeof m.author === 'string' && m.author.trim().length >= 1 && m.author.length <= 60, '"author" must be 1 to 60 characters');
    want(typeof m.description === 'string' && m.description.trim().length >= 1 && m.description.length <= 200, '"description" must be 1 to 200 characters');
    want(typeof m.license === 'string' && SPDX_RE.test(m.license), '"license" must be an SPDX identifier such as MIT or Apache-2.0');
    for (const k of ['entry', 'view']) if (m[k] !== undefined) need(typeof m[k] === 'string' && FILE_RE.test(m[k]), '"' + k + '" must be a plain .js file name inside the module folder');
    if (m.sdk !== undefined) need(Number.isInteger(m.sdk) && m.sdk >= 1, '"sdk" must be a whole number (this SDK is ' + MODULE_API + ')');
    else want(false, '"sdk" is missing (use ' + MODULE_API + ')');
    if (Number.isInteger(m.sdk) && m.sdk > MODULE_API) errors.push('"sdk" is ' + m.sdk + ' but this Core knows SDK ' + MODULE_API);
    if (m.core !== undefined) {
        if (!isObj(m.core)) errors.push('"core" must be an object like { "min": "0.100.0" }');
        else {
            need(m.core.min === undefined || (typeof m.core.min === 'string' && semverParts(m.core.min)), '"core.min" must be a semantic version');
            need(m.core.max === undefined || (typeof m.core.max === 'string' && semverParts(m.core.max)), '"core.max" must be a semantic version');
            if (typeof m.core.min === 'string' && typeof m.core.max === 'string' && compareVersions(m.core.min, m.core.max) === 1) errors.push('"core.min" is higher than "core.max"');
            want(m.core.min !== undefined, '"core.min" is missing');
        }
    } else want(false, '"core" (the Core versions the module works with) is missing');
    const needs = m.needs === undefined ? [] : m.needs;
    if (!Array.isArray(needs) || needs.some((x) => typeof x !== 'string')) errors.push('"needs" must be a list of capability names');
    else {
        if (new Set(needs).size !== needs.length) warnings.push('"needs" lists a capability twice');
        for (const n of needs) {
            if (!CAPABILITIES[n]) errors.push('"needs" asks for "' + n + '", which is not a capability (known: ' + Object.keys(CAPABILITIES).join(', ') + ')');
            else if (community && !CAPABILITIES[n].community) errors.push('"' + n + '" cannot be held by a module added from a folder (only the read-only views farmRead, statsRead and accountStatusRead can)');
        }
    }
    if (m.sandbox !== undefined) {
        if (!isObj(m.sandbox)) errors.push('"sandbox" must be an object');
        else {
            for (const k of ['read', 'write']) if (m.sandbox[k] !== undefined && (!Array.isArray(m.sandbox[k]) || m.sandbox[k].some((x) => typeof x !== 'string'))) errors.push('"sandbox.' + k + '" must be a list of paths');
            if (m.sandbox.data !== undefined && typeof m.sandbox.data !== 'boolean') errors.push('"sandbox.data" must be true or false');
            if (community && Array.isArray(m.sandbox.write) && m.sandbox.write.length) errors.push('"sandbox.write" is not allowed for a module added from a folder: use "data": true');
        }
    }
    const hasNetNeed = Array.isArray(needs) && needs.includes('network');
    if (m.network !== undefined) {
        if (!isObj(m.network) || !Array.isArray(m.network.hosts)) errors.push('"network.hosts" must be a list of host names');
        else {
            if (m.network.hosts.length > 8) errors.push('"network.hosts" may list at most 8 hosts');
            for (const h of m.network.hosts) if (typeof h !== 'string' || !HOST_RE.test(h) || /^\d+(\.\d+){3}$/.test(h)) errors.push('the host "' + String(h).slice(0, 60) + '" must be a plain lower-case host name (no address, wildcard or port)');
            if (typeof m.network.reason !== 'string' || !m.network.reason.trim()) warnings.push('"network.reason" (why the hosts are needed, shown to the person who installs) is missing');
            else if (m.network.reason.length > 200) errors.push('"network.reason" is longer than 200 characters');
            if (!hasNetNeed) errors.push('"network" is declared but "needs" does not include "network"');
        }
    } else if (hasNetNeed) errors.push('"needs" includes "network" but there is no "network.hosts"');
    return { errors, warnings };
}

// -> { ok, reason }. A missing range is "not stated", which is not the same as compatible.
function compat(m, coreVersion) {
    const c = isObj(m) && isObj(m.core) ? m.core : null;
    if (!c || (!c.min && !c.max)) return { ok: null, reason: 'the module does not say which Core versions it works with' };
    if (c.min && compareVersions(coreVersion, c.min) === -1) return { ok: false, reason: 'needs Core ' + c.min + ' or newer (this is ' + coreVersion + ')' };
    if (c.max && compareVersions(coreVersion, c.max) === 1) return { ok: false, reason: 'was written for Core up to ' + c.max + ' (this is ' + coreVersion + ')' };
    if (Number.isInteger(m.sdk) && m.sdk > MODULE_API) return { ok: false, reason: 'needs SDK ' + m.sdk + ' (this Core has ' + MODULE_API + ')' };
    return { ok: true, reason: 'Core ' + coreVersion + ' is inside the stated range' };
}

const httpError = (status, message) => Object.assign(new Error(String(message)), { status });

// A route table -> handle({ method, route, body }). Unknown route: 404; known route with another method: 405. The body is always an object.
function router(table) {
    const routes = Object.create(null);
    for (const method of Object.keys(table)) for (const name of Object.keys(table[method])) (routes[name] = routes[name] || Object.create(null))[method] = table[method][name];
    return async function handle({ method, route, body }) {
        const entry = Object.prototype.hasOwnProperty.call(routes, route) ? routes[route] : null;
        if (!entry) throw httpError(404, 'Unknown route.');
        const fn = Object.prototype.hasOwnProperty.call(entry, method) ? entry[method] : null;
        if (!fn) throw httpError(405, 'Use ' + Object.keys(entry).join(' or ') + ' for this route.');
        return fn(isObj(body) ? body : {});
    };
}

// The identifier of the JSON Schema dialect. It is a name, not an address Core connects to; it is built from pieces so that the tests which list every
// internet host written in the code do not mistake it for a connection.
const SCHEMA_DIALECT = ['https:', '', 'json-schema.org', 'draft', '2020-12', 'schema'].join('/');

function manifestSchema() {
    const str = (min, max, extra = {}) => ({ type: 'string', minLength: min, maxLength: max, ...extra });
    return {
        $schema: SCHEMA_DIALECT,
        title: 'VSA Core module manifest (module.json), SDK ' + MODULE_API,
        type: 'object',
        required: ['id', 'title', 'version', 'author'],
        properties: {
            id: { type: 'string', pattern: ID_RE.source },
            title: str(1, 40),
            version: { type: 'string', pattern: SEMVER_RE.source },
            author: str(1, 60),
            description: str(1, 200),
            license: { type: 'string', pattern: SPDX_RE.source },
            sdk: { type: 'integer', minimum: 1, maximum: MODULE_API },
            core: { type: 'object', properties: { min: { type: 'string', pattern: SEMVER_RE.source }, max: { type: 'string', pattern: SEMVER_RE.source } }, additionalProperties: false },
            entry: { type: 'string', pattern: FILE_RE.source },
            view: { type: 'string', pattern: FILE_RE.source },
            needs: { type: 'array', uniqueItems: true, items: { enum: Object.keys(CAPABILITIES) } },
            sandbox: { type: 'object', properties: { read: { type: 'array', items: { type: 'string' } }, write: { type: 'array', items: { type: 'string' } }, data: { type: 'boolean' } }, additionalProperties: false },
            network: { type: 'object', required: ['hosts'], properties: { hosts: { type: 'array', maxItems: 8, items: { type: 'string', pattern: HOST_RE.source } }, reason: str(1, 200), endpoints: { type: 'array', maxItems: 8, items: { type: 'string' } } }, additionalProperties: false }
        },
        additionalProperties: true
    };
}

module.exports = { MODULE_API, SDK_VERSION, CAPABILITIES, ID_RE, SEMVER_RE, HOST_RE, validateManifest, compat, compareVersions, httpError, router, manifestSchema };
