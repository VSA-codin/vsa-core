/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
// View of the Shareable Reports Studio page. Runs in the VSA Core panel page and talks only to the panel's own address. All text is set with textContent.
(function () {
  'use strict';
  const PL = {
  "Make a report from data you paste. Private-looking columns and values are removed automatically; read the preview before you share. Nothing is uploaded.": "Zrób raport z wklejonych danych. Kolumny i wartości wyglądające na prywatne są usuwane automatycznie; przeczytaj podgląd przed udostępnieniem. Nic nie jest wysyłane.",
  "Data (JSON list of objects, or CSV with a header row)": "Dane (lista obiektów JSON albo CSV z nagłówkiem)",
  "Data format": "Format danych",
  "Report title": "Tytuł raportu",
  "Output format": "Format raportu",
  "Columns (comma separated, empty = all)": "Kolumny (po przecinku, puste = wszystkie)",
  "Show columns": "Pokaż kolumny",
  "Preview": "Podgląd",
  "Make the report": "Utwórz raport",
  "Removed columns": "Usunięte kolumny",
  "Replaced values": "Zastąpione wartości",
  "none": "brak",
  "Saved reports": "Zapisane raporty",
  "No reports.": "Brak raportów.",
  "Open": "Otwórz",
  "Delete": "Usuń",
  "Deleted.": "Usunięto.",
  "Saved.": "Zapisano.",
  "Preview first: the report is made only from exactly what you saw.": "Najpierw podgląd: raport powstaje dokładnie z tego, co widziałeś.",
  "removed": "usunięta",
  "kept": "zostaje"
};
  window.vsaCore.registerModule({
    id: 'reports-studio',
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

      let lastHash = null;
      async function draw() {
        const st = await api.get('state'); top.textContent = ''; out.textContent = '';
        top.appendChild(p(T('Make a report from data you paste. Private-looking columns and values are removed automatically; read the preview before you share. Nothing is uploaded.'), 'hint'));
        st.notes.forEach((n) => top.appendChild(p(n, 'hint')));
        const data = area(T('Data (JSON list of objects, or CSV with a header row)'), 6); const kind = select(['json', 'csv']); const title = input('', T('Report title'), 28); const fmt = select(st.formats); const fields = input('', T('Columns (comma separated, empty = all)'), 32);
        [data, row(kind, title, fmt), row(fields)].forEach((n) => top.appendChild(n));
        const req = () => ({ data: data.value, kind: kind.value, format: fmt.value, title: title.value, fields: fields.value.trim() ? fields.value.split(',').map((x) => x.trim()).filter(Boolean) : undefined });
        top.appendChild(row(
          btn(T('Show columns'), async () => { const r = await api.post('columns', { data: data.value, kind: kind.value }); out.textContent = ''; r.columns.forEach((c) => out.appendChild(p(c.name + ': ' + (c.removed ? T('removed') : T('kept'))))); }),
          btn(T('Preview'), async () => { const r = await api.post('preview', req()); lastHash = r.hash; show(T('Preview'), r.text); out.appendChild(p(T('Removed columns') + ': ' + (r.removedColumns.join(', ') || T('none')))); out.appendChild(p(T('Replaced values') + ': ' + (Object.keys(r.redactions).map((k) => k + ' ' + r.redactions[k]).join(', ') || T('none')))); out.appendChild(p(T('Preview first: the report is made only from exactly what you saw.'), 'hint')); }),
          btn(T('Make the report'), async () => { const b = req(); b.hash = lastHash; b.confirm = true; const r = await api.post('make', b); say(T('Saved.')); show(r.report.title, r.text); })));
        top.appendChild(el('h3', null, T('Saved reports')));
        if (!st.reports.length) top.appendChild(p(T('No reports.')));
        st.reports.forEach((r) => top.appendChild(row(p(r.title + ' | ' + r.format + ' | ' + r.rows + ' | ' + day(r.at)), btn(T('Open'), async () => { const g = await api.post('get', { id: r.id }); show(r.title, g.text); }), btn(T('Delete'), async () => { await api.post('delete', { id: r.id }); say(T('Deleted.')); await draw(); }))));
      }

      draw().catch((e) => say(e.message, true));
    }
  });
})();
