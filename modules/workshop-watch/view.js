/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
// View of the Workshop Watch page. Runs in the VSA Core panel page and talks only to the panel's own address. All text is set with textContent.
(function () {
  'use strict';
  const PL = {
  "Workshop items you follow. Nothing is read from the Workshop: you type what you see, and the module shows what changed between your observations.": "Elementy Warsztatu, które obserwujesz. Nic nie jest czytane z Warsztatu: wpisujesz to, co widzisz, a moduł pokazuje zmiany między Twoimi obserwacjami.",
  "Items": "Elementy",
  "No items.": "Brak elementów.",
  "AppID": "AppID",
  "Title": "Tytuł",
  "Workshop item id (digits, optional)": "Id elementu Warsztatu (cyfry, opcjonalnie)",
  "Note": "Notatka",
  "Add or change": "Dodaj lub zmień",
  "Delete": "Usuń",
  "Saved.": "Zapisano.",
  "Deleted.": "Usunięto.",
  "Seen on (YYYY-MM-DD)": "Obejrzano dnia (RRRR-MM-DD)",
  "Updated on (YYYY-MM-DD)": "Zaktualizowano dnia (RRRR-MM-DD)",
  "Version": "Wersja",
  "Subscribers": "Subskrybenci",
  "Add observation": "Dodaj obserwację",
  "History": "Historia",
  "Edit": "Edytuj",
  "not known": "nieznane",
  "Changed": "Zmiana",
  "Last looked": "Ostatnio sprawdzono",
  "days ago": "dni temu",
  "Not looked at for a long time": "Dawno nie sprawdzano",
  "Export CSV": "Eksportuj CSV",
  "Workshop item id": "Id elementu Warsztatu"
};
  window.vsaCore.registerModule({
    id: 'workshop-watch',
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

      let editing = null;
      async function draw() {
        const st = await api.get('state'); top.textContent = ''; out.textContent = '';
        top.appendChild(p(T('Workshop items you follow. Nothing is read from the Workshop: you type what you see, and the module shows what changed between your observations.'), 'hint'));
        st.notes.forEach((n) => top.appendChild(p(n, 'hint')));
        const a = input('', T('AppID'), 10); const t = input('', T('Title'), 24); const w = input('', T('Workshop item id (digits, optional)'), 16); const n = input('', T('Note'), 24);
        top.appendChild(row(a, t, w, n, btn(T('Add or change'), async () => { const b = { appid: Number(a.value), title: t.value, workshopId: w.value || null, note: n.value }; if (editing) b.id = editing; await api.post('save', b); editing = null; say(T('Saved.')); await draw(); })));
        top.appendChild(row(btn(T('Export CSV'), async () => { show('workshop-watch.csv', (await api.post('export', {})).text); })));
        top.appendChild(el('h3', null, T('Items')));
        if (!st.items.length) top.appendChild(p(T('No items.')));
        st.items.forEach((i) => {
          top.appendChild(row(p(i.title + ' (' + i.appid + ')' + (i.last ? ' | ' + T('Last looked') + ': ' + i.last.seenOn + ' (' + i.staleDays + ' ' + T('days ago') + ')' : ' | ' + T('not known')) + (i.workshopId ? ' | ' + T('Workshop item id') + ': ' + i.workshopId : '')),
            btn(T('Edit'), () => { editing = i.id; a.value = i.appid; t.value = i.title; w.value = i.workshopId || ''; n.value = i.note; }), btn(T('History'), async () => { const h = await api.post('history', { id: i.id }); show(T('History'), h.observations.map((o) => o.seenOn + ' | ' + (o.updatedOn || '-') + ' | ' + (o.version || '-') + ' | ' + (o.subscribers === null ? '-' : o.subscribers) + (o.note ? ' | ' + o.note : '')).join('\n') || T('not known')); }),
            btn(T('Delete'), async () => { await api.post('delete', { id: i.id }); say(T('Deleted.')); await draw(); })));
          if (i.stale) top.appendChild(p(T('Not looked at for a long time'), 'bad'));
          i.changes.forEach((c) => top.appendChild(p(T('Changed') + ': ' + c.note + ' (' + c.from + ' -> ' + c.to + ')', 'hint')));
          const s = input('', T('Seen on (YYYY-MM-DD)'), 12); const u = input('', T('Updated on (YYYY-MM-DD)'), 12); const v = input('', T('Version'), 8); const sub = input('', T('Subscribers'), 8);
          top.appendChild(row(s, u, v, sub, btn(T('Add observation'), async () => { await api.post('observe', { id: i.id, observation: { seenOn: s.value, updatedOn: u.value || null, version: v.value || null, subscribers: sub.value.trim() === '' ? null : Number(sub.value) } }); say(T('Saved.')); await draw(); })));
        });
      }

      draw().catch((e) => say(e.message, true));
    }
  });
})();
