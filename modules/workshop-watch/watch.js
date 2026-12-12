/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Workshop Watch (spec 22.10), local only: you list Workshop items you care about and type in what you see (last update date, version, subscribers).
// Each entry you type is an observation with a date. The module compares observations and tells you what changed between them. It reads nothing from
// the Workshop: Core's network catalog has no Workshop endpoint (and no way to send a POST), so nothing is fetched. Whatever is not entered is not known.

const { plainText, cleanLabel, parseAppId } = require('../_shared/text');

const MAX_ITEMS = 100;
const MAX_OBS = 60;
const STALE_DAYS = 30;
const DAY = 86400000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

class WatchError extends Error {}
const fail = (m) => { throw new WatchError(m); };
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

function cleanItem(input, existing) {
    const appid = input.appid === undefined && existing ? existing.appid : parseAppId(input.appid); if (appid === null) fail('appid must be a positive whole number.');
    const title = plainText(cleanLabel(input.title === undefined && existing ? existing.title : input.title, 120), 120); if (!title) fail('An item needs a title.');
    let workshopId = existing ? existing.workshopId : null;
    if (input.workshopId !== undefined) { if (input.workshopId === null || input.workshopId === '') workshopId = null; else { const s = String(input.workshopId).trim(); if (!/^\d{1,20}$/.test(s)) fail('The Workshop item id is a number (the digits at the end of the item address).'); workshopId = s; } }
    const note = input.note === undefined ? (existing ? existing.note : '') : plainText(String(input.note || ''), 300);
    return { appid, title, workshopId, note };
}

function cleanObservation(o) {
    if (!isObj(o)) fail('An observation must be an object.');
    if (typeof o.seenOn !== 'string' || !DATE.test(o.seenOn) || Number.isNaN(Date.parse(o.seenOn + 'T00:00:00Z'))) fail('"seenOn" (the day you looked) must be YYYY-MM-DD.');
    let updatedOn = null; if (o.updatedOn !== undefined && o.updatedOn !== null && o.updatedOn !== '') { if (typeof o.updatedOn !== 'string' || !DATE.test(o.updatedOn) || Number.isNaN(Date.parse(o.updatedOn + 'T00:00:00Z'))) fail('"updatedOn" must be YYYY-MM-DD.'); updatedOn = o.updatedOn; }
    if (updatedOn && updatedOn > o.seenOn) fail('An item cannot be updated after the day you looked.');
    let subscribers = null; if (o.subscribers !== undefined && o.subscribers !== null && o.subscribers !== '') { if (!Number.isInteger(o.subscribers) || o.subscribers < 0 || o.subscribers > 1e9) fail('subscribers must be a whole number from 0.'); subscribers = o.subscribers; }
    const version = o.version === undefined || o.version === null ? null : plainText(cleanLabel(String(o.version), 40), 40) || null;
    const note = plainText(String(o.note || ''), 200);
    if (updatedOn === null && subscribers === null && version === null && !note) fail('Enter at least one thing you saw.');
    return { seenOn: o.seenOn, updatedOn, subscribers, version, note };
}

// What changed between the last two observations; a field is compared only when both observations have it.
function changes(item) {
    const o = item.observations; if (o.length < 2) return [];
    const a = o[o.length - 2], b = o[o.length - 1]; const out = [];
    if (a.updatedOn && b.updatedOn && a.updatedOn !== b.updatedOn) out.push({ field: 'updatedOn', from: a.updatedOn, to: b.updatedOn, note: b.updatedOn > a.updatedOn ? 'The item was updated.' : 'The update date went back; check what you typed.' });
    if (a.version && b.version && a.version !== b.version) out.push({ field: 'version', from: a.version, to: b.version, note: 'The version changed.' });
    if (a.subscribers !== null && b.subscribers !== null && a.subscribers !== b.subscribers) out.push({ field: 'subscribers', from: a.subscribers, to: b.subscribers, delta: b.subscribers - a.subscribers, note: 'Subscribers ' + (b.subscribers > a.subscribers ? 'grew' : 'fell') + ' by ' + Math.abs(b.subscribers - a.subscribers) + '.' });
    return out;
}

const daysSince = (date, now) => Math.floor((now - Date.parse(date + 'T00:00:00Z')) / DAY);
function view(item, now) {
    const last = item.observations[item.observations.length - 1] || null;
    return { id: item.id, appid: item.appid, title: item.title, workshopId: item.workshopId, note: item.note, last, changes: changes(item), observations: item.observations.length, staleDays: last ? daysSince(last.seenOn, now) : null, stale: last ? daysSince(last.seenOn, now) > STALE_DAYS : null };
}

module.exports = { WatchError, MAX_ITEMS, MAX_OBS, STALE_DAYS, cleanItem, cleanObservation, changes, view, fail };
