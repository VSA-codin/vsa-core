/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
// View of the Personal Knowledge Base page. Runs in the VSA Core panel page and talks only to the panel's own address. All text is set with textContent.
(function () {
  'use strict';
  const PL = {
  "Your own notes about games and accounts. They stay on this machine. Secrets are refused.": "Twoje notatki o grach i kontach. Zostają na tym komputerze. Sekrety są odrzucane.",
  "Locked": "Zablokowane",
  "Passphrase": "Hasło",
  "Unlock": "Odblokuj",
  "Lock": "Zablokuj",
  "Seal the store": "Zaszyfruj magazyn",
  "Remove the seal": "Zdejmij szyfrowanie",
  "Search (words, tag:x, app:123)": "Szukaj (słowa, tag:x, app:123)",
  "Search": "Szukaj",
  "Notes": "Notatki",
  "No notes.": "Brak notatek.",
  "New note": "Nowa notatka",
  "Title": "Tytuł",
  "Text": "Treść",
  "AppID (optional)": "AppID (opcjonalnie)",
  "Tags (comma separated)": "Tagi (po przecinku)",
  "Links (one per line: address, label)": "Linki (jeden na linię: adres, etykieta)",
  "Checklist items (one per line, start with [x] when done)": "Punkty listy (jeden na linię, [x] gdy zrobione)",
  "Private": "Prywatna",
  "Save": "Zapisz",
  "Delete": "Usuń",
  "Edit": "Edytuj",
  "Saved.": "Zapisano.",
  "Deleted.": "Usunięto.",
  "Export JSON": "Eksportuj JSON",
  "Export Markdown": "Eksportuj Markdown",
  "Include private notes": "Dołącz prywatne notatki",
  "Retention (days, 30 to 3650)": "Przechowywanie (dni, 30–3650)",
  "Preview": "Podgląd",
  "Remove these notes": "Usuń te notatki",
  "Nothing would be removed.": "Nic nie zostanie usunięte.",
  "Removed": "Usunięto",
  "The passphrase cannot be recovered.": "Hasła nie da się odzyskać.",
  "Sealed": "Zaszyfrowane",
  "checklist": "lista",
  "note": "notatka"
};
  window.vsaCore.registerModule({
    id: 'knowledge-base',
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
        top.appendChild(p(T('Your own notes about games and accounts. They stay on this machine. Secrets are refused.'), 'hint'));
        st.notes.forEach((n) => top.appendChild(p(n, 'hint')));
        const pass = input('', T('Passphrase'), 18); pass.type = 'password';
        if (st.locked) { top.appendChild(p(T('Locked'), 'bad')); top.appendChild(row(pass, btn(T('Unlock'), async () => { await api.post('unlock', { passphrase: pass.value }); await draw(); }))); return; }
        if (st.sealed) top.appendChild(row(p(T('Sealed')), pass, btn(T('Lock'), async () => { await api.post('lock', {}); await draw(); }), btn(T('Remove the seal'), async () => { const r = await api.post('seal/disable', { passphrase: pass.value }); say(r.note); await draw(); })));
        else top.appendChild(row(pass, btn(T('Seal the store'), async () => { const r = await api.post('seal/enable', { passphrase: pass.value }); say(r.note); await draw(); })));
        const q = input('', T('Search (words, tag:x, app:123)'), 28);
        top.appendChild(row(q, btn(T('Search'), async () => { await drawList(q.value); })));
        const f = { title: input('', T('Title'), 30), body: area(T('Text'), 4), appid: input('', T('AppID (optional)'), 12), tags: input('', T('Tags (comma separated)'), 24), links: area(T('Links (one per line: address, label)'), 2), items: area(T('Checklist items (one per line, start with [x] when done)'), 3) };
        const priv = el('input'); priv.type = 'checkbox'; priv.checked = true; const pw = el('label', null, T('Private')); pw.insertBefore(priv, pw.firstChild);
        let editing = null;
        top.appendChild(el('h4', null, T('New note')));
        [f.title, f.body, f.appid, f.tags, f.links, f.items, pw].forEach((n) => top.appendChild(row(n)));
        top.appendChild(btn(T('Save'), async () => {
          const items = f.items.value.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => (/^\[x\]/i.test(l) ? { text: l.slice(3).trim(), done: true } : { text: l.replace(/^\[ \]/, '').trim(), done: false }));
          const links = f.links.value.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const i = l.indexOf(' '); return i < 0 ? { url: l } : { url: l.slice(0, i), label: l.slice(i + 1) }; });
          const note = { title: f.title.value, body: f.body.value, appid: f.appid.value.trim() === '' ? null : Number(f.appid.value), tags: f.tags.value.split(',').map((x) => x.trim()).filter(Boolean), links, items, kind: items.length ? 'checklist' : 'note', private: priv.checked };
          if (editing) note.id = editing;
          await api.post('save', { note }); say(T('Saved.')); await draw();
        }));
        const inc = el('input'); inc.type = 'checkbox'; const iw = el('label', null, T('Include private notes')); iw.insertBefore(inc, iw.firstChild);
        top.appendChild(row(iw, btn(T('Export JSON'), async () => { const r = await api.post('export', { format: 'json', includePrivate: inc.checked }); show('kb.json', r.text); }), btn(T('Export Markdown'), async () => { const r = await api.post('export', { format: 'markdown', includePrivate: inc.checked }); show('kb.md', r.text); })));
        const days = input('', T('Retention (days, 30 to 3650)'), 8);
        top.appendChild(row(days, btn(T('Preview'), async () => { const r = await api.post('retention', days.value ? { days: Number(days.value) } : {}); show(T('Preview'), r.wouldRemove.length ? r.wouldRemove.map((x) => x.title).join('\n') : T('Nothing would be removed.')); }),
          btn(T('Remove these notes'), async () => { const r = await api.post('retention', { days: Number(days.value), apply: true, confirm: true }); say(T('Removed') + ': ' + r.removed); await draw(); })));
        top.appendChild(el('h3', null, T('Notes')));
        async function drawList(query) {
          const r = await api.post('list', { query: query || '' }); listBox.textContent = '';
          if (!r.notes.length) listBox.appendChild(p(T('No notes.')));
          r.notes.forEach((n) => {
            const h = el('div', null); h.appendChild(el('h4', null, n.title + (n.appid ? ' (' + n.appid + ')' : '') + (n.private ? ' [' + T('Private') + ']' : '')));
            if (n.body) h.appendChild(p(n.body)); n.items.forEach((it, i) => h.appendChild(row(btn((it.done ? '[x] ' : '[ ] ') + it.text, async () => { await api.post('toggle', { id: n.id, item: i }); await drawList(query); }))));
            n.links.forEach((l) => h.appendChild(p(l.label ? l.label + ': ' + l.url : l.url)));
            if (n.tags.length) h.appendChild(p(n.tags.join(', '), 'hint'));
            h.appendChild(row(btn(T('Edit'), async () => { editing = n.id; f.title.value = n.title; f.body.value = n.body; f.appid.value = n.appid || ''; f.tags.value = n.tags.join(', '); f.links.value = n.links.map((l) => l.url + (l.label ? ' ' + l.label : '')).join('\n'); f.items.value = n.items.map((it) => (it.done ? '[x] ' : '') + it.text).join('\n'); priv.checked = n.private; }),
              btn(T('Delete'), async () => { await api.post('delete', { id: n.id }); say(T('Deleted.')); await drawList(query); })));
            listBox.appendChild(h);
          });
        }
        const listBox = el('div', ''); out.appendChild(listBox); await drawList('');
      }

      draw().catch((e) => say(e.message, true));
    }
  });
})();
