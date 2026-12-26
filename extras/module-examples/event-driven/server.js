'use strict';

// Level 3, Event-driven Example. Core does NOT push events into a module: this module reads the newest PUBLIC events when its page asks
// (events.recent) and may publish one of three public event types (events.publish, at most 30 a minute, free text is dropped by the bus).
// "Filtered" here means: only public types can be read and only those three can be published; local events and the data of other
// parts of Core are not reachable. Only a module that ships with Core can hold "events" (a module added from a folder cannot).

const { router, httpError } = require('./sdk-lite');

const TYPES = ['steam.game.metadata.updated', 'steam.news.item.detected', 'market.price.threshold.crossed'];

function create({ options = {}, log = null, events = null } = {}) {
    async function state() {
        const out = { message: 'Hello from event-driven', granted: Boolean(events), types: TYPES, recent: [] };
        if (events) out.recent = (await events.recent({ limit: 10 })).map((e) => ({ type: String(e.type), at: String(e.occurredAt), source: String(e.source || '').slice(0, 32) }));
        return out;
    }
    async function recent(body) {
        if (!events) throw httpError(503, 'The events permission was not granted.');
        const type = body.type === undefined ? null : body.type;
        if (type !== null && !TYPES.includes(type)) throw httpError(400, 'type must be one of: ' + TYPES.join(', ') + '.');
        const limit = body.limit === undefined ? 10 : body.limit;
        if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw httpError(400, 'limit must be a whole number from 1 to 50.');
        return { recent: (await events.recent({ type, limit })).map((e) => ({ type: String(e.type), at: String(e.occurredAt), source: String(e.source || '').slice(0, 32), data: e.data })) };
    }
    async function announce(body) {
        if (!events) throw httpError(503, 'The events permission was not granted.');
        if (body.type !== 'steam.game.metadata.updated') throw httpError(400, 'This example publishes only steam.game.metadata.updated.');
        if (!Number.isInteger(body.appid) || body.appid < 1 || body.appid > 2147483647) throw httpError(400, 'appid must be a whole number from 1 to 2147483647.');
        const r = await events.publish(body.type, { appid: body.appid });
        return { ok: true, eventId: r && r.eventId ? String(r.eventId) : null };
    }
    return { handle: router({ GET: { state }, POST: { recent, announce } }), stop() {} };
}

module.exports = { create };
