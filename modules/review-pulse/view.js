/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
// View of the Review Pulse page. Runs in the VSA Core panel page and talks only to the panel's own address. All text is set with textContent.
(function () {
  'use strict';
  const PL = {
  "Public review counts of the games you watch. Counts and reviews are read only when you press Refresh. Author names and ids are never kept.": "Publiczne liczby recenzji obserwowanych gier. Dane są pobierane tylko po kliknięciu Odśwież. Nazwy i identyfikatory autorów nie są zachowywane.",
  "Network access was not granted to this module.": "Moduł nie dostał dostępu do sieci.",
  "Paused until": "Wstrzymane do",
  "Games": "Gry",
  "No games.": "Brak gier.",
  "AppID": "AppID",
  "Name (optional)": "Nazwa (opcjonalnie)",
  "Language": "Język",
  "Add": "Dodaj",
  "Refresh": "Odśwież",
  "Remove": "Usuń",
  "Details": "Szczegóły",
  "not known": "nieznane",
  "Saved.": "Zapisano.",
  "Refreshed.": "Odświeżono.",
  "Export CSV": "Eksportuj CSV",
  "positive": "pozytywne",
  "reviews": "recenzji",
  "Notice": "Uwaga",
  "Change since the last refresh": "Zmiana od ostatniego odświeżenia",
  "new reviews": "nowych recenzji",
  "History": "Historia",
  "Newest reviews": "Najnowsze recenzje",
  "hours at review": "godz. w chwili recenzji"
};
  window.vsaCore.registerModule({
    id: 'review-pulse',
    translations: { pl: PL },
    render(container, api) {
      const el = api.el; const T = (k, v) => api.t(k, v);
      const msg = el('p', 'note', ''); const top = el('div', ''); const out = el('div', '');
      [msg, top, out].forEach((n) => container.appendChild(n));
      const say = (t, bad) => { msg.textContent = t || ''; msg.className = 'note' + (bad ? ' bad' : (t ? ' ok' : '')); };
      const input = (value, ph, w) => { const i = el('input'); if (value !== undefined && value !== null) i.value = value; if (ph) i.placeholder = ph; if (w) i.size = w; return i; };
      const area = (ph, rows) => { const a = el('textarea'); a.rows = rows || 5; if (ph) a.placeholder = ph; a.spellcheck = false; return a; };
      const select = (values, labelOf) => { const s = el('select'); values.forEach((v) => { const o = el('option', null, labelOf ? labelOf(v) : v); o.value = v; s.appendChild(o); }); return s; };
      const btn = (label, fn) => { const b = el('button', null, label); b.type = 'button'; b.addEventListener('click', async () => { try { await fn(); } catch (e) { say(e.message, true); } }); return b; };
      const row = (...nodes) => { const d = el('div', 'mtools'); nodes.forEach((n) => d.appendChild(n)); return d; };
      const p = (text, cls) => el('p', cls || null, text);
      const day = (t) => (Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : '-');
      const dt = (t) => (Number.isFinite(t) ? new Date(t).toISOString().slice(0, 16).replace('T', ' ') : '-');
      const num = (v) => (String(v).trim() === '' ? null : Number(String(v).replace(',', '.')));
      const show = (name, text) => { const a = area('', 8); a.readOnly = true; a.value = text; out.textContent = ''; out.appendChild(el('h3', null, name)); out.appendChild(a); };
      const list = (title, items, fn) => { if (!items || !items.length) return; top.appendChild(el('h4', null, title)); items.forEach((x) => top.appendChild(fn(x))); };

      async function draw() {
        const st = await api.get('state'); top.textContent = ''; out.textContent = '';
        top.appendChild(p(T('Public review counts of the games you watch. Counts and reviews are read only when you press Refresh. Author names and ids are never kept.'), 'hint'));
        st.notes.forEach((n) => top.appendChild(p(n, 'hint')));
        if (!st.networkGranted) top.appendChild(p(T('Network access was not granted to this module.'), 'bad'));
        if (st.pausedUntil) top.appendChild(p(T('Paused until') + ' ' + dt(st.pausedUntil), 'bad'));
        const a = input('', T('AppID'), 10); const n = input('', T('Name (optional)'), 18); const l = select(st.languages);
        top.appendChild(row(a, n, l, btn(T('Add'), async () => { await api.post('add', { appid: Number(a.value), name: n.value, language: l.value }); say(T('Saved.')); await draw(); })));
        top.appendChild(row(btn(T('Export CSV'), async () => { const r = await api.post('export', {}); show('review-pulse.csv', r.text); })));
        top.appendChild(el('h3', null, T('Games')));
        if (!st.games.length) top.appendChild(p(T('No games.')));
        st.games.forEach((g) => {
          const s = g.latest; const line = (g.name || '?') + ' (' + g.appid + '): ' + (s ? (s.positivePct === null ? T('not known') : s.positivePct + '% ' + T('positive')) + ' | ' + s.total + ' ' + T('reviews') + (s.label ? ' | ' + s.label : '') + ' | ' + dt(g.refreshedAt) : T('not known'));
          top.appendChild(row(p(line), btn(T('Refresh'), async () => { await api.post('refresh', { appid: g.appid }); say(T('Refreshed.')); await draw(); }), btn(T('Details'), async () => { await detail(g.appid); }), btn(T('Remove'), async () => { await api.post('remove', { appid: g.appid }); await draw(); })));
          if (g.notice) top.appendChild(p(T('Notice') + ': ' + g.notice.note, 'bad'));
          if (g.change) top.appendChild(p(T('Change since the last refresh') + ': ' + (g.change.newReviews >= 0 ? '+' : '') + g.change.newReviews + ' ' + T('new reviews') + (g.change.pctChange === null ? '' : ', ' + (g.change.pctChange >= 0 ? '+' : '') + g.change.pctChange + ' pp'), 'hint'));
        });
      }
      async function detail(appid) {
        const r = await api.post('game', { appid }); out.textContent = ''; out.appendChild(el('h3', null, T('History')));
        r.snapshots.slice().reverse().slice(0, 30).forEach((s) => out.appendChild(p(dt(s.at) + ' | ' + (s.positivePct === null ? T('not known') : s.positivePct + '%') + ' | ' + s.total)));
        out.appendChild(el('h3', null, T('Newest reviews')));
        r.reviews.forEach((x) => out.appendChild(p((x.up ? '+ ' : '- ') + (x.language || '?') + (x.hours === null ? '' : ' | ' + x.hours + ' ' + T('hours at review')) + ' | ' + x.text)));
      }

      draw().catch((e) => say(e.message, true));
    }
  });
})();
