/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
// View of the Steam Deck & Linux Explorer page. Runs in the VSA Core panel page and talks only to the panel's own address. All text is set with textContent.
(function () {
  'use strict';
  const PL = {
  "Deck and Linux status you typed or imported, each with its source and date. \"Store lists Linux\" is only what the public store page prints. Nothing here is a guarantee.": "Status Deck i Linux, który wpisałeś lub zaimportowałeś, każdy ze źródłem i datą. „Sklep podaje Linuksa” to tylko to, co wypisuje publiczna strona sklepu. Nic tu nie jest gwarancją.",
  "Network access was not granted to this module.": "Moduł nie dostał dostępu do sieci.",
  "Games": "Gry",
  "No games.": "Brak gier.",
  "AppID": "AppID",
  "Name (optional)": "Nazwa (opcjonalnie)",
  "Add": "Dodaj",
  "Refresh": "Odśwież",
  "Remove": "Usuń",
  "Saved.": "Zapisano.",
  "Refreshed.": "Odświeżono.",
  "Steam Deck": "Steam Deck",
  "Linux": "Linux",
  "not entered": "nie wpisano",
  "Source class": "Klasa źródła",
  "Where it came from": "Skąd to wiemy",
  "Date (YYYY-MM-DD)": "Data (RRRR-MM-DD)",
  "Save entry": "Zapisz wpis",
  "Store lists Linux": "Sklep podaje Linuksa",
  "yes": "tak",
  "no": "nie",
  "not known": "nieznane",
  "Export CSV": "Eksportuj CSV",
  "Import CSV": "Importuj CSV",
  "Needs a look": "Do sprawdzenia",
  "Only games that need a look": "Tylko gry do sprawdzenia",
  "Edit": "Edytuj",
  "official": "oficjalne",
  "community": "społeczność",
  "user": "własne"
};
  window.vsaCore.registerModule({
    id: 'deck-linux-explorer',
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

      let only = false;
      async function draw() {
        const st = await api.get('state'); top.textContent = ''; out.textContent = '';
        top.appendChild(p(T('Deck and Linux status you typed or imported, each with its source and date. "Store lists Linux" is only what the public store page prints. Nothing here is a guarantee.'), 'hint'));
        st.notes.forEach((n) => top.appendChild(p(n, 'hint')));
        if (!st.networkGranted) top.appendChild(p(T('Network access was not granted to this module.'), 'bad'));
        const a = input('', T('AppID'), 10); const n = input('', T('Name (optional)'), 18);
        top.appendChild(row(a, n, btn(T('Add'), async () => { await api.post('add', { appid: Number(a.value), name: n.value }); say(T('Saved.')); await draw(); })));
        const ck = el('input'); ck.type = 'checkbox'; ck.checked = only; const cw = el('label', null, T('Only games that need a look')); cw.insertBefore(ck, cw.firstChild); ck.addEventListener('change', async () => { only = ck.checked; await draw(); });
        top.appendChild(row(cw, btn(T('Export CSV'), async () => { show('deck-linux.csv', (await api.post('export', {})).text); })));
        const imp = area(T('Import CSV'), 3); top.appendChild(imp); top.appendChild(btn(T('Import CSV'), async () => { await api.post('import', { text: imp.value }); say(T('Saved.')); await draw(); }));
        top.appendChild(el('h3', null, T('Games')));
        const games = only ? (await api.post('filter', { filter: { needsReview: true } })).games : st.games;
        if (!games.length) top.appendChild(p(T('No games.')));
        games.forEach((g) => {
          const sl = g.store ? (g.store.linux === null ? T('not known') : g.store.linux ? T('yes') : T('no')) : T('not known');
          const ent = (e) => (e ? e.status + ' (' + T(e.sourceClass) + ': ' + e.source + ', ' + e.date + ')' : T('not entered'));
          top.appendChild(row(p((g.name || '?') + ' (' + g.appid + ') | ' + T('Steam Deck') + ': ' + ent(g.deck) + ' | ' + T('Linux') + ': ' + ent(g.linux) + ' | ' + T('Store lists Linux') + ': ' + sl),
            btn(T('Refresh'), async () => { await api.post('refresh', { appid: g.appid }); say(T('Refreshed.')); await draw(); }), btn(T('Edit'), () => edit(g)), btn(T('Remove'), async () => { await api.post('remove', { appid: g.appid }); await draw(); })));
          g.review.forEach((r) => top.appendChild(p(T('Needs a look') + ': ' + r.note, 'bad')));
        });
        function edit(g) {
          out.textContent = ''; out.appendChild(el('h3', null, (g.name || '?') + ' (' + g.appid + ')'));
          const mk = (label, vals, cur) => { const s = select([''].concat(vals), (v) => v || T('not entered')); s.value = cur ? cur.status : ''; const c = select(st.classes, (v) => T(v)); if (cur) c.value = cur.sourceClass; const src = input(cur ? cur.source : '', T('Where it came from'), 24); const d = input(cur ? cur.date : '', T('Date (YYYY-MM-DD)'), 12); out.appendChild(p(label)); out.appendChild(row(s, c, src, d)); return () => (s.value ? { status: s.value, sourceClass: c.value, source: src.value, date: d.value } : null); };
          const dk = mk(T('Steam Deck'), st.deck, g.deck); const lx = mk(T('Linux'), st.linux, g.linux);
          out.appendChild(btn(T('Save entry'), async () => { await api.post('entry', { appid: g.appid, deck: dk(), linux: lx() }); say(T('Saved.')); await draw(); }));
        }
      }

      draw().catch((e) => say(e.message, true));
    }
  });
})();
