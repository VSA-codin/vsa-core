/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// Panel roles (spec 12.10): who may do what. Pure functions, no state.
//
//   owner          everything, including the module pages (they hold 2FA and session data), API tokens and "Forget account"
//   administrator  runs the program: settings, accounts, backups, the Modules page; NO module pages, no API tokens, no Forget
//   operator       pause / resume the accounts assigned to this person, and see them
//   viewer         sees only the accounts assigned to this person (never the logs, settings or statistics of others)
//   auditor        the logs, the anonymised report and the audit trail; no accounts, no settings
//
// A route that is not listed here needs the "owner" permission, so a new route is closed to every other role until it is listed on purpose.
// This decides who may CALL a route. The scope of accounts (which ones a person sees) is applied by the server on top (filterState, accountAllowed).

const ROLES = Object.freeze(['owner', 'administrator', 'operator', 'viewer', 'auditor']);
const PERMS = Object.freeze({
    owner: ['any', 'read', 'operate', 'admin', 'audit', 'owner'],
    administrator: ['any', 'read', 'operate', 'admin', 'audit'],
    operator: ['any', 'read', 'operate'],
    viewer: ['any', 'read'],
    auditor: ['any', 'audit']
});

// [method, route pattern, permission]; the first match wins
const TABLE = [
    ['GET', /^\/api\/me$/, 'any'],
    ['POST', /^\/api\/logout$/, 'any'],
    ['GET', /^\/api\/state$/, 'read'],
    ['GET', /^\/api\/ui$/, 'any'],
    ['GET', /^\/api\/art\/\d{1,10}$/, 'read'],
    ['GET', /^\/api\/accounts\/\d{1,3}\/(avatar|library)$/, 'read'],
    ['GET', /^\/api\/accounts\/\d{1,3}\/library-export\/(csv|json|txt)$/, 'read'],
    ['GET', /^\/api\/library-meta$/, 'read'],
    ['POST', /^\/api\/(library-meta|library-view|accounts\/copy-selection)$/, 'operate'],
    ['GET', /^\/api\/stats$/, 'read'],
    ['GET', /^\/api\/modules$/, 'read'],
    ['POST', /^\/api\/accounts\/\d{1,3}\/(pause|resume|farm-check)$/, 'operate'],
    ['POST', /^\/api\/accounts\/\d{1,3}\/quarantine$/, 'admin'],
    ['GET', /^\/api\/(logs|report|audit)$/, 'audit'],
    ['GET', /^\/api\/operations$/, 'admin'],
    ['POST', /^\/api\/operations\/[a-z0-9-]{3,40}\/cancel$/, 'admin'],
    ['GET', /^\/api\/system$/, 'admin'],
    ['GET', /^\/api\/resources$/, 'admin'],
    ['GET', /^\/api\/control-api$/, 'admin'],
    ['POST', /^\/api\/resources\/profile$/, 'admin'],
    ['*', /^\/api\/(settings|farm|ui|account-settings|rep4rep|group|persona|module-center|qr(\/start|\/cancel)?)$/, 'admin'],
    ['POST', /^\/api\/(accounts\/remove|backup\/send)$/, 'admin'],
    ['POST', /^\/api\/modules\/[a-z][a-z0-9-]{1,23}\/revoke$/, 'admin']
    // everything else (API tokens, Forget account, module pages and their calls) is owner only
];

function permissionFor(method, route) {
    for (const [m, re, perm] of TABLE) if ((m === '*' || m === method) && re.test(route)) return perm;
    return 'owner';
}

const can = (role, perm) => Boolean(PERMS[role]) && PERMS[role].includes(perm);

// accounts: ['*'] or masked labels. The owner and administrators see everything; the other roles only what they were given.
const sees = (principal, label) => principal.role === 'owner' || principal.role === 'administrator' || principal.accounts.includes('*') || principal.accounts.includes(label);
const hasAllAccounts = (principal) => principal.role === 'owner' || principal.role === 'administrator' || principal.accounts.includes('*');

// only the accounts this person may see; a role without account access (auditor) sees none
function filterState(snapshot, principal) {
    if (!snapshot || !Array.isArray(snapshot.accounts)) return snapshot;
    if (principal.role === 'auditor') return Object.assign({}, snapshot, { accounts: [] });
    return Object.assign({}, snapshot, { accounts: snapshot.accounts.filter((a) => sees(principal, a.account)) });
}

module.exports = { ROLES, PERMS, permissionFor, can, sees, hasAllAccounts, filterState };
