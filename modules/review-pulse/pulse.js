/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
'use strict';

// Review Pulse (spec 22.13): the public review counts of a game over time, and the newest public reviews, read through the Network Broker only when you
// press Refresh. Author ids and profile data in the answer are dropped before anything is kept. The "sudden drop" notice is a plain rule on counts, not a
// judgement about why reviews changed. NOTE: the parser follows the documented shape of Steam's review answer; the test fixtures are invented, not
// recorded answers, so the first real answer must be checked.

const { plainText, cleanLabel, parseAppId } = require('../_shared/text');

const LANGUAGES = Object.freeze(['all', 'english', 'polish', 'german', 'french', 'spanish', 'russian']);
const FILTERS = Object.freeze(['recent', 'updated', 'all']);
const MAX_GAMES = 60;
const MAX_SNAPSHOTS = 120;
const KEEP_REVIEWS = 20;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const count = (v) => (Number.isInteger(v) && v >= 0 && v < 1e9 ? v : null);

class PulseError extends Error {}
const fail = (m) => { throw new PulseError(m); };
const badFormat = (m) => Object.assign(new Error(m), { status: 502, code: 'BAD_FORMAT' });

// -> { summary: { positive, negative, total, label, positivePct }, reviews: [...] }. Throws BAD_FORMAT on a shape that cannot be read.
function parseReviews(body) {
    let d; try { d = JSON.parse(body); } catch (e) { throw badFormat('Steam answered something that is not JSON.'); }
    if (!isObject(d) || !isObject(d.query_summary)) throw badFormat('The review answer has no summary (the format may have changed).');
    const q = d.query_summary;
    const positive = count(q.total_positive), negative = count(q.total_negative);
    if (positive === null || negative === null) throw badFormat('The review summary has no counts (the format may have changed).');
    const total = positive + negative;
    const summary = { positive, negative, total, label: typeof q.review_score_desc === 'string' ? cleanLabel(q.review_score_desc, 40) || null : null, positivePct: total > 0 ? Math.round((positive / total) * 1000) / 10 : null };
    const reviews = [];
    for (const r of Array.isArray(d.reviews) ? d.reviews.slice(0, 20) : []) {
        if (!isObject(r) || typeof r.voted_up !== 'boolean') continue;
        const created = Number(r.timestamp_created);
        const mins = isObject(r.author) && Number.isFinite(r.author.playtime_at_review) && r.author.playtime_at_review >= 0 ? r.author.playtime_at_review : null;
        // nothing of "author" is kept except the hours played when the review was written
        reviews.push({ up: r.voted_up, at: Number.isFinite(created) && created > 0 ? Math.round(created * 1000) : null, language: typeof r.language === 'string' && /^[a-z]{2,20}$/i.test(r.language) ? r.language.toLowerCase() : null, hours: mins === null ? null : Math.round(mins / 6) / 10, text: plainText(typeof r.review === 'string' ? r.review : '', 300), votesUp: count(r.votes_up) });
    }
    return { summary, reviews };
}

// A notice (not a verdict) when the positive share of the newest reviews is far below the all-time share. Needs enough newest reviews to mean anything.
function dropNotice(summary, reviews, { minReviews = 10, gapPoints = 30 } = {}) {
    if (summary.positivePct === null || reviews.length < minReviews) return null;
    const recent = Math.round((reviews.filter((r) => r.up).length / reviews.length) * 1000) / 10;
    if (summary.positivePct - recent < gapPoints) return null;
    return { recentPct: recent, allTimePct: summary.positivePct, sample: reviews.length, note: 'The newest ' + reviews.length + ' reviews are ' + recent + '% positive against ' + summary.positivePct + '% overall. This is a rule on counts; it does not say why.' };
}

// Change between the last two snapshots: the share of positive reviews and how many reviews came in.
function change(snaps) {
    if (snaps.length < 2) return null;
    const a = snaps[snaps.length - 2], b = snaps[snaps.length - 1];
    return { from: a.at, to: b.at, newReviews: b.total - a.total, pctChange: a.positivePct !== null && b.positivePct !== null ? Math.round((b.positivePct - a.positivePct) * 10) / 10 : null };
}

module.exports = { PulseError, LANGUAGES, FILTERS, MAX_GAMES, MAX_SNAPSHOTS, KEEP_REVIEWS, parseReviews, dropNotice, change, fail, parseAppId };
