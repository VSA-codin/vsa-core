/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
// View of the Community Game Database page. Runs in the VSA Core panel page and talks only to the panel's own address. All text is set with textContent.
(function () {
  'use strict';
  const PL = {
  "Facts about games from datasets you import. Nothing is downloaded here. \"Verified\" only means the signature matches a key you added.": "Fakty o grach z zaimportowanych zestawów. Nic nie jest tu pobierane. „Zweryfikowany” oznacza tylko, że podpis pasuje do dodanego przez Ciebie klucza.",
  "Trusted public keys": "Zaufane klucze publiczne",
  "No keys.": "Brak kluczy.",
  "Public key (Ed25519, base64 or PEM)": "Klucz publiczny (Ed25519, base64 lub PEM)",
  "Label": "Etykieta",
  "Add key": "Dodaj klucz",
  "Remove": "Usuń",
  "Datasets": "Zestawy danych",
  "No datasets.": "Brak zestawów.",
  "Paste a dataset (JSON)": "Wklej zestaw danych (JSON)",
  "Import": "Importuj",
  "Imported.": "Zaimportowano.",
  "Replaced.": "Zastąpiono.",
  "Saved.": "Zapisano.",
  "Deleted.": "Usunięto.",
  "Look up a game (AppID)": "Sprawdź grę (AppID)",
  "Look up": "Sprawdź",
  "No facts about this game.": "Brak danych o tej grze.",
  "Conflict": "Konflikt",
  "verified": "zweryfikowany",
  "unsigned": "niepodpisany",
  "invalid": "nieprawidłowy",
  "entries": "wpisów",
  "license": "licencja",
  "source": "źródło"
};
  window.vsaCore.registerModule({
    id: 'community-game-db',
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
        top.appendChild(p(T('Facts about games from datasets you import. Nothing is downloaded here. "Verified" only means the signature matches a key you added.'), 'hint'));
        st.notes.forEach((n) => top.appendChild(p(n, 'hint')));
        top.appendChild(el('h3', null, T('Trusted public keys')));
        if (!st.keys.length) top.appendChild(p(T('No keys.')));
        st.keys.forEach((k) => top.appendChild(row(p(k.label + ' (' + k.id + ')'), btn(T('Remove'), async () => { await api.post('key/remove', { id: k.id }); await draw(); }))));
        const kt = area(T('Public key (Ed25519, base64 or PEM)'), 2); const kl = input('', T('Label'), 16);
        top.appendChild(kt); top.appendChild(row(kl, btn(T('Add key'), async () => { await api.post('key/add', { key: kt.value, label: kl.value }); say(T('Saved.')); await draw(); })));
        top.appendChild(el('h3', null, T('Datasets')));
        if (!st.datasets.length) top.appendChild(p(T('No datasets.')));
        st.datasets.forEach((d) => top.appendChild(row(p(d.name + ' v' + d.version + ' | ' + T(d.trust) + (d.keyLabel ? ' (' + d.keyLabel + ')' : '') + ' | ' + d.entries + ' ' + T('entries') + ' | ' + T('license') + ': ' + d.license), btn(T('Remove'), async () => { await api.post('delete', { id: d.id }); say(T('Deleted.')); await draw(); }))));
        const ta = area(T('Paste a dataset (JSON)'), 5); top.appendChild(ta);
        top.appendChild(btn(T('Import'), async () => { const r = await api.post('import', { text: ta.value }); say(r.replaced ? T('Replaced.') : T('Imported.')); await draw(); }));
        const a = input('', T('Look up a game (AppID)'), 14);
        top.appendChild(row(a, btn(T('Look up'), async () => {
          const r = await api.post('lookup', { appid: Number(a.value) }); out.textContent = '';
          if (!r.rows.length) out.appendChild(p(T('No facts about this game.')));
          r.conflicts.forEach((c) => out.appendChild(p(T('Conflict') + ': ' + c.field + ' = ' + c.values.join(' / '), 'bad')));
          r.rows.forEach((x) => out.appendChild(p(x.field + ': ' + x.value + ' | ' + x.status + ' | ' + T('source') + ': ' + x.source + (x.date ? ' (' + x.date + ')' : '') + ' | ' + x.dataset + ' v' + x.version + ' | ' + T(x.trust) + ' | ' + x.license)));
        })));
      }

      draw().catch((e) => say(e.message, true));
    }
  });
})();
