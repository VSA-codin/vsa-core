'use strict';

// A copy of httpError and router from src/module-sdk.js (SDK 1.0.0). A module added from a folder cannot read anything outside its own folder,
// so the helpers are copied, not required.

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const httpError = (status, message) => Object.assign(new Error(String(message)), { status });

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

module.exports = { httpError, router };
