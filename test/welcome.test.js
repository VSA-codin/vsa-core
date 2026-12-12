/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const W = require('../src/web/public/welcome.js');

test('the words are split into short balanced lines, fewer lines when they are about as short', () => {
    assert.deepStrictEqual(W.splitLines('Welcome back to VSA Core', 2), ['Welcome back', 'to VSA Core']);
    assert.deepStrictEqual(W.splitLines('Welcome back to VSA Core', 3), ['Welcome', 'back to', 'VSA Core']);
    assert.deepStrictEqual(W.splitLines('Witaj ponownie w VSA Core', 2), ['Witaj ponownie', 'w VSA Core']);
    assert.deepStrictEqual(W.splitLines('С возвращением в VSA Core', 3), ['С возвращением', 'в VSA Core'], 'no lone letter on a line');
    assert.deepStrictEqual(W.splitLines('Bienvenue', 3), ['Bienvenue']);
    assert.deepStrictEqual(W.splitLines('', 2), ['']);
    for (const text of ['Willkommen zurück bei VSA Core', 'Te damos la bienvenida de nuevo a VSA Core', 'Bon retour dans VSA Core']) {
        assert.strictEqual(W.splitLines(text, 3).join(' '), text, 'no word is lost');
    }
});

test('targets are the grid points inside the letters, never more than the limit, and evenly spread when cut', () => {
    const w = 40; const h = 20;
    const alpha = new Uint8Array(w * h);
    for (let y = 4; y < 16; y++) for (let x = 4; x < 36; x++) alpha[y * w + x] = 255; // a filled block
    const all = W.pickTargets(alpha, w, h, 2, 100000);
    assert.strictEqual(all.length / 2, 16 * 6, '2px grid inside 32x12');
    for (let i = 0; i < all.length; i += 2) assert.ok(all[i] >= 4 && all[i] < 36 && all[i + 1] >= 4 && all[i + 1] < 16);
    const cut = W.pickTargets(alpha, w, h, 2, 20);
    assert.strictEqual(cut.length / 2, 20);
    assert.ok(Math.max(...cut.filter((_, i) => i % 2 === 1)) > 12, 'the cut reaches the lower rows too');
    assert.deepStrictEqual(W.pickTargets(new Uint8Array(w * h), w, h, 2, 50), [], 'no letters, no points');
});

test('a particle flies in, rests on its point and is gone at the end', () => {
    const random = W.rng(7);
    const p = W.makeParticle(random, 300, 200, 800, 600);
    const T = W.TIMELINE;
    const start = W.stateAt(p, 0, null);
    assert.ok(start.alpha < 0.3, 'faint at the start');
    assert.ok(Math.hypot(start.x - 300, start.y - 200) > 100, 'starts far from its point');
    const rest = W.stateAt(p, T.gatherStart + p.delay + T.gatherMs + 10, null);
    assert.ok(Math.abs(rest.x - 300) < 0.01 && Math.abs(rest.y - 200) < 0.01 && rest.alpha === 1, 'rests exactly on its point');
    let last = Infinity;
    for (let ms = T.gatherStart; ms <= T.gatherStart + p.delay + T.gatherMs; ms += 50) {
        const d = Math.hypot(W.stateAt(p, ms, null).x - 300, W.stateAt(p, ms, null).y - 200);
        assert.ok(d <= last + 1e-9, 'it only gets closer while gathering');
        last = d;
    }
    const gone = W.stateAt(p, T.endMs, null);
    assert.ok(gone.alpha <= 0.001, 'invisible when the moment ends');
});

test('the timeline is in order and short', () => {
    const T = W.TIMELINE;
    assert.ok(T.gatherStart + T.gatherSpread + T.gatherMs < T.holdUntil, 'everything has arrived before the hold ends');
    assert.ok(T.holdUntil + T.releaseSpread + T.releaseMs <= T.endMs, 'everything is gone before the end');
    assert.ok(T.endMs <= 3000, 'under three seconds');
    assert.ok(T.coverMs < T.gatherStart + T.gatherMs, 'the panel loads while the words form');
});

test('the same seed gives the same layout', () => {
    const a = W.rng(42); const b = W.rng(42); const c = W.rng(43);
    const x = [a(), a(), a()]; const y = [b(), b(), b()]; const z = [c(), c(), c()];
    assert.deepStrictEqual(x, y);
    assert.notDeepStrictEqual(x, z);
    x.forEach((v) => assert.ok(v >= 0 && v < 1));
});
