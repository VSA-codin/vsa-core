/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Spec 23.7: categories, keyword filters, game groups, local reminders and a change history for followed news. Pure functions.
// Categories come from a FIXED list of words in the title; there is no learning and no guessing beyond that list, and a
// post that matches nothing is "other". The calendar shows WHEN A POST WAS PUBLISHED, not when an event or sale runs: the text of a post is not parsed for dates.

const MAX_GROUPS = 10;
const MAX_REMINDERS = 30;
const MAX_CHANGES = 200;
const MAX_WORDS = 10;
const CATEGORIES = Object.freeze(['update', 'event', 'release', 'community', 'other']);
const RULES = Object.freeze([
    ['event', /\b(event|sale|festival|free weekend|free to play weekend|tournament|showcase|livestream|live stream|anniversary|giveaway|contest|fest)\b/i],
    ['release', /\b(release|launch|out now|available now|early access|demo|dlc|expansion)\w*/i],
    ['update', /\b(patch|update|hotfix|fix(es)?|changelog|release notes|version|build \d|balance)\b/i],
    ['community', /\b(community|dev diary|developer|blog|spotlight|roadmap|survey|q&a|ama|thank)\b/i]
]);

function categorize(item) {
    const text = String(item.title || '');          // the title only: feed names such as steam_community_announcements would match every post
    for (const [name, re] of RULES) if (re.test(text)) return name;
    return 'other';
}

const fail = (m) => { throw Object.assign(new Error(m), { status: 400 }); };
const clean = (v, max, where) => {
    if (typeof v !== 'string') fail(where + ' must be text.');
    const s = v.replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!s || s.length > max) fail(where + ' must be 1 to ' + max + ' characters.');
    return s;
};

// filter: { include: [words], exclude: [words], categories: [names] } -> cleaned. A post passes when it has at least one include word (if any),
// no exclude word and a chosen category (if any). Words are matched as plain text, never as a pattern.
function cleanFilter(input) {
    if (input === null || input === undefined) return { include: [], exclude: [], categories: [] };
    if (typeof input !== 'object' || Array.isArray(input)) fail('a filter must be an object.');
    const extra = Object.keys(input).filter((k) => !['include', 'exclude', 'categories'].includes(k));
    if (extra.length) fail('unknown field "' + extra[0].slice(0, 20) + '".');
    const words = (list, where) => {
        if (list === undefined) return [];
        if (!Array.isArray(list) || list.length > MAX_WORDS) fail(where + ' must be a list of at most ' + MAX_WORDS + ' words.');
        return [...new Set(list.map((w) => clean(w, 30, where).toLowerCase()))];
    };
    const categories = input.categories === undefined ? [] : input.categories;
    if (!Array.isArray(categories) || categories.some((c) => !CATEGORIES.includes(c))) fail('categories must be from: ' + CATEGORIES.join(', ') + '.');
    return { include: words(input.include, 'include'), exclude: words(input.exclude, 'exclude'), categories: [...new Set(categories)] };
}

function passes(item, filter) {
    const hay = (String(item.title || '') + ' ' + String(item.text || '')).toLowerCase();
    if (filter.categories.length && !filter.categories.includes(categorize(item))) return false;
    if (filter.exclude.some((w) => hay.includes(w))) return false;
    if (filter.include.length && !filter.include.some((w) => hay.includes(w))) return false;
    return true;
}

// groups: named sets of followed games. Only games that are followed can be in a group.
function cleanGroup(input, followed) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) fail('a group must be an object.');
    const extra = Object.keys(input).filter((k) => !['name', 'appids'].includes(k));
    if (extra.length) fail('unknown field "' + extra[0].slice(0, 20) + '".');
    const name = clean(input.name, 40, 'name');
    if (!Array.isArray(input.appids) || input.appids.length < 1 || input.appids.length > 30) fail('give 1 to 30 games.');
    const ids = [...new Set(input.appids)];
    if (ids.some((a) => !Number.isInteger(a) || !followed.has(a))) fail('a game in the group is not on your followed list.');
    return { name, appids: ids };
}

// reminder: { gid, remindAt (ms), note }. Local only: it shows in the panel when due. Nothing is sent.
function cleanReminder(input, { now, known }) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) fail('a reminder must be an object.');
    const extra = Object.keys(input).filter((k) => !['gid', 'remindAt', 'note'].includes(k));
    if (extra.length) fail('unknown field "' + extra[0].slice(0, 20) + '".');
    if (typeof input.gid !== 'string' || !known(input.gid)) fail('this post is not in the list.');
    if (!Number.isInteger(input.remindAt) || input.remindAt < now || input.remindAt > now + 366 * 86400000) fail('remindAt must be a time within the next year.');
    return { gid: input.gid, remindAt: input.remindAt, note: input.note === undefined || input.note === '' ? '' : clean(input.note, 120, 'note') };
}

// What changed when a refresh brought a post we already had: a different title or text. { kind, ... } or null.
function changeOf(before, after) {
    if (before.title !== after.title) return { kind: 'title-changed', from: before.title, to: after.title };
    if (before.text !== after.text) return { kind: 'text-changed' };
    return null;
}
const pushChange = (log, c) => { const n = log.concat([c]); return n.length > MAX_CHANGES ? n.slice(-MAX_CHANGES) : n; };

// Posts grouped by UTC day of publication, for the calendar: only the categories asked (default: event, release).
function calendar(items, { categories = ['event', 'release'], from = -Infinity, to = Infinity } = {}) {
    const by = new Map();
    for (const i of items) {
        if (!Number.isFinite(i.at)) continue;
        const ms = i.at < 1e12 ? i.at * 1000 : i.at;           // Steam gives seconds; stored values may already be ms
        if (ms < from || ms > to) continue;
        const cat = categorize(i);
        if (!categories.includes(cat)) continue;
        const day = new Date(ms).toISOString().slice(0, 10);
        if (!by.has(day)) by.set(day, []);
        by.get(day).push({ gid: i.gid, appid: i.appid, title: i.title, category: cat });
    }
    return [...by.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([day, posts]) => ({ day, posts }));
}

module.exports = { CATEGORIES, MAX_GROUPS, MAX_REMINDERS, MAX_CHANGES, categorize, cleanFilter, passes, cleanGroup, cleanReminder, changeOf, pushChange, calendar };
