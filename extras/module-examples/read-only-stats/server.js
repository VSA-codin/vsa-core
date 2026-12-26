'use strict';

// Level 2, Read-only Statistics: two read-only views and nothing else. accountStatusRead gives an opaque account id and a label (never a login name
// or a Steam id); statsRead gives daily minutes for 1 to 90 days. The module only counts; it keeps nothing and sends nothing.

const { router, httpError } = require('./sdk-lite');

function create({ options = {}, log = null, accountStatusRead = null, statsRead = null } = {}) {
    async function state() {
        const out = { message: 'Hello from read-only-stats', accounts: null, withProblem: null, days: [], onlineMinutes: null };
        if (accountStatusRead) { const list = await accountStatusRead.list(); out.accounts = list.length; out.withProblem = list.filter((a) => a.status !== 'online').length; }
        if (statsRead) { const s = await statsRead.summary({ days: 7 }); out.days = s.days.map((d) => ({ day: d.day, onlineMinutes: d.onlineMinutes })); out.onlineMinutes = out.days.reduce((n, d) => n + (Number.isFinite(d.onlineMinutes) ? d.onlineMinutes : 0), 0); }
        return out;
    }
    async function range(body) {
        if (!statsRead) throw httpError(503, 'statsRead was not granted.');
        const days = body.days === undefined ? 14 : body.days;
        if (!Number.isInteger(days) || days < 1 || days > 90) throw httpError(400, 'days must be a whole number from 1 to 90.');
        const s = await statsRead.summary({ days });
        return { days: s.days.map((d) => ({ day: d.day, onlineMinutes: d.onlineMinutes })) };
    }
    return { handle: router({ GET: { state }, POST: { range } }), stop() {} };
}

module.exports = { create };
