/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

// The local read-only API, version 1: GET /api/v1/... with "Authorization: Bearer vsa_..." (a token from src/api-tokens.js).
//
// Reads only: five GET routes, no route changes anything. The data is the same plain data the read-only module capabilities give
// (src/capabilities.js): masked account labels, a status word, drop counts, hours. No login name, no token, no cookie, no key, no
// Steam ID, no file path. Cross-origin use from a web page is not allowed (no CORS headers), and the panel's own sign-in does not
// open these routes.
//
// This file is the single list of routes: the server answers from it and `vsa-idle api openapi` prints the description (OpenAPI 3.0)
// built from the same list, so the description cannot drift from what the server does.

const ROUTES = Object.freeze([
    {
        path: '/api/v1/status', summary: 'Version and uptime of this program',
        run: (data) => data.status(),
        schema: { type: 'object', properties: { api: { type: 'string', example: 'v1' }, version: { type: 'string' }, startedAt: { type: 'string', format: 'date-time' }, uptimeSeconds: { type: 'integer' }, accounts: { type: 'integer' } } }
    },
    {
        path: '/api/v1/accounts', summary: 'Accounts and their status',
        run: (data) => ({ accounts: data.accounts() }),
        schema: { type: 'object', properties: { accounts: { type: 'array', items: { type: 'object', properties: { accountId: { type: 'string', description: 'an opaque id, not the Steam ID' }, label: { type: 'string', description: 'the masked login or the public profile name' }, status: { type: 'string' }, observedAt: { type: 'string', format: 'date-time' } } } } } }
    },
    {
        path: '/api/v1/farming', summary: 'Card farming state per account',
        run: (data) => ({ accounts: data.farming() }),
        schema: { type: 'object', properties: { accounts: { type: 'array', items: { type: 'object', properties: { accountId: { type: 'string' }, label: { type: 'string' }, enabled: { type: 'boolean' }, mode: { type: 'string', nullable: true }, checkedAt: { type: 'number', nullable: true }, error: { type: 'string', nullable: true }, dropsLeft: { type: 'integer' }, games: { type: 'array', items: { type: 'object', properties: { appid: { type: 'integer' }, dropsRemaining: { type: 'integer' }, hours: { type: 'number', nullable: true }, playing: { type: 'boolean' } } } } } } } } }
    },
    {
        path: '/api/v1/stats/summary', summary: 'Hours per day and per account',
        query: [{ name: 'days', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 90, default: 14 }, description: 'How many days, 1 to 90.' }],
        run: (data, query) => {
            const raw = query.get('days');
            const days = raw === null ? 14 : Number(raw);
            if (!Number.isInteger(days) || days < 1 || days > 90) throw Object.assign(new Error('"days" must be a whole number from 1 to 90.'), { status: 400 });
            return data.stats(days);
        },
        schema: { type: 'object', properties: { days: { type: 'array', items: { type: 'object', properties: { day: { type: 'string' }, onlineMinutes: { type: 'integer' }, gameMinutes: { type: 'integer' }, measured: { type: 'boolean' } } } }, accounts: { type: 'array', items: { type: 'object', properties: { account: { type: 'string' }, onlineMinutes: { type: 'integer' }, gameMinutes: { type: 'integer' } } } } } }
    },
    {
        path: '/api/v1/openapi.json', summary: 'This description of the API (OpenAPI 3.0)',
        run: (data, query, version) => openapi(version),
        schema: { type: 'object' }
    }
]);

function openapi(version) {
    const paths = {};
    for (const r of ROUTES) {
        paths[r.path] = {
            get: Object.assign({
                summary: r.summary,
                security: [{ bearerAuth: [] }],
                responses: {
                    200: { description: 'OK', content: { 'application/json': { schema: r.schema } } },
                    401: { description: 'No token, or a wrong, expired or revoked one' },
                    429: { description: 'Too many requests (60 a minute for each token)' }
                }
            }, r.query ? { parameters: r.query } : {})
        };
    }
    return {
        openapi: '3.0.3',
        info: { title: 'VSA Core local API', version: String(version), description: 'Read-only. Runs on this machine only (the panel address). A token is made with "vsa-idle api token create" or on the API page of the panel; it is shown once.' },
        paths,
        components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', description: 'A token that starts with vsa_' } } }
    };
}

const find = (route) => ROUTES.find((r) => r.path === route) || null;

module.exports = { ROUTES, openapi, find };
