/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
// View of the Inventory Manager page. Runs in the VSA Core panel page and talks only to the panel's own address. All text is set with textContent.
(function () {
  'use strict';

  const PL = {
    'A read-only list of items you provide yourself. Nothing is read from Steam, and nothing here trades, buys or sells.': 'Lista przedmiotów tylko do odczytu, którą podajesz sam. Nic nie jest czytane ze Steama i nic tu nie wymienia, nie kupuje ani nie sprzedaje.',
    'Items': 'Przedmioty', 'No items yet.': 'Brak przedmiotów.', 'Add or change an item': 'Dodaj lub zmień przedmiot', 'AppID': 'AppID', 'Name': 'Nazwa', 'Type': 'Rodzaj', 'Quantity (empty = unknown)': 'Ilość (puste = nieznana)',
    'Price (optional)': 'Cena (opcjonalnie)', 'Currency': 'Waluta', 'Price source': 'Źródło ceny', 'Price date': 'Data ceny', 'Note': 'Notatka', 'Save': 'Zapisz', 'Delete': 'Usuń', 'Watch': 'Obserwuj', 'Stop watching': 'Przestań obserwować', 'History': 'Historia',
    'By type': 'Według rodzaju', 'By game': 'Według gry', 'Duplicates in your list': 'Duplikaty na twojej liście', 'extra copies': 'dodatkowych kopii', 'Same name in different games (check, not an error)': 'Ta sama nazwa w różnych grach (do sprawdzenia, to nie błąd)',
    'Estimated value': 'Szacunkowa wartość', 'Left out of the estimate': 'Poza szacunkiem', 'older than 30 days': 'starsze niż 30 dni', 'Watched': 'Obserwowane', 'unknown': 'nieznana',
    'Import': 'Import', 'CSV or JSON': 'CSV lub JSON', 'Import CSV': 'Importuj CSV', 'Import JSON': 'Importuj JSON', 'Export CSV': 'Eksportuj CSV', 'Export JSON': 'Eksportuj JSON',
    'CSV columns: appid, type, name, qty, price, currency, price_source, price_date, note, watched.': 'Kolumny CSV: appid, type, name, qty, price, currency, price_source, price_date, note, watched.',
    'Saved.': 'Zapisano.', 'Deleted.': 'Usunięto.', 'The file had damaged entries; they were skipped.': 'W pliku były uszkodzone wpisy; pominięto je.'
  };

  window.vsaCore.registerModule({
    id: 'inventory-manager',
    translations: { pl: PL },
    render(container, api) {
      const el = api.el; const T = (k, v) => api.t(k, v);
      container.appendChild(el('p', 'hint', T('A read-only list of items you provide yourself. Nothing is read from Steam, and nothing here trades, buys or sells.')));
      const msg = el('p', 'note', ''); const top = el('div', ''); const out = el('div', '');
      [msg, top, out].forEach((n) => container.appendChild(n));
      const say = (t, bad) => { msg.textContent = t || ''; msg.className = 'note' + (bad ? ' bad' : (t ? ' ok' : '')); };
      const input = (value, ph, w) => { const i = el('input'); if (value !== undefined && value !== null) i.value = value; if (ph) i.placeholder = ph; if (w) i.size = w; return i; };
      const btn = (label, fn) => { const b = el('button', null, label); b.type = 'button'; b.addEventListener('click', async () => { try { await fn(); } catch (e) { say(e.message, true); } }); return b; };
      const day = (t) => new Date(t).toISOString().slice(0, 10);
      const show = (name, text) => { const a = el('textarea'); a.rows = 8; a.readOnly = true; a.value = text; out.textContent = ''; out.appendChild(el('h3', null, name)); out.appendChild(a); };
      const qtyText = (q) => (q === null ? T('unknown') : String(q));

      async function draw() {
        const s = await api.get('state'); top.textContent = '';
        if (s.damaged) top.appendChild(el('p', 'note bad', T('The file had damaged entries; they were skipped.')));
        s.notes.forEach((n) => top.appendChild(el('p', 'hint', n)));

        top.appendChild(el('h3', null, T('Items')));
        if (!s.items.length) top.appendChild(el('p', null, T('No items yet.')));
        s.items.forEach((i) => {
          const row = el('p', null, i.appid + ' | ' + i.type + ' | ' + i.name + ' | x' + qtyText(i.qty) + (i.qtyAt ? ' (' + i.qtySource + ', ' + day(i.qtyAt) + ')' : '') + (i.price ? ' | ' + i.price.amount + ' ' + i.price.currency + ' (' + i.price.source + ', ' + day(i.price.at) + ')' : '') + (i.note ? ' | ' + i.note : '') + ' ');
          row.appendChild(btn(i.watched ? T('Stop watching') : T('Watch'), async () => { await api.post('watch', { key: i.key, watched: !i.watched }); await draw(); }));
          row.appendChild(btn(T('History'), async () => { const h = await api.post('history', { key: i.key }); out.textContent = ''; out.appendChild(el('h3', null, T('History') + ' ' + i.name)); out.appendChild(el('p', 'hint', h.note)); h.entries.forEach((e) => out.appendChild(el('p', null, day(e.t) + ' | ' + qtyText(e.from === undefined ? null : e.from) + ' -> ' + qtyText(e.to) + ' | ' + e.source))); }));
          row.appendChild(btn(T('Delete'), async () => { await api.post('item/delete', { key: i.key }); say(T('Deleted.')); await draw(); }));
          top.appendChild(row);
        });

        if (s.groups.byType.length) { top.appendChild(el('h4', null, T('By type'))); s.groups.byType.forEach((g) => top.appendChild(el('p', 'hint', g.type + ': ' + g.qty + ' (' + g.lines + ')' + (g.unknown ? ', ' + T('unknown') + ': ' + g.unknown : '')))); }
        if (s.groups.byApp.length) { top.appendChild(el('h4', null, T('By game'))); s.groups.byApp.forEach((g) => top.appendChild(el('p', 'hint', 'AppID ' + g.appid + ': ' + g.qty + ' (' + g.lines + ')' + (g.unknown ? ', ' + T('unknown') + ': ' + g.unknown : '')))); }
        if (s.duplicates.length) { top.appendChild(el('h4', null, T('Duplicates in your list'))); s.duplicates.forEach((d) => top.appendChild(el('p', null, d.name + ' (' + d.appid + '): x' + d.qty + ', ' + d.extra + ' ' + T('extra copies')))); }
        if (s.sameNameElsewhere.length) { top.appendChild(el('h4', null, T('Same name in different games (check, not an error)'))); s.sameNameElsewhere.forEach((d) => top.appendChild(el('p', 'hint', d.name + ': ' + d.appids.join(', ')))); }

        top.appendChild(el('h4', null, T('Estimated value'))); top.appendChild(el('p', 'hint', s.estimate.note));
        s.estimate.totals.forEach((t) => top.appendChild(el('p', null, t.total + ' ' + t.currency + ' | ' + t.items + ' | ' + day(t.oldest) + ' - ' + day(t.newest) + (t.stale ? ' | ' + t.stale + ' ' + T('older than 30 days') : '') + ' | ' + t.sources.join(', '))));
        if (s.estimate.leftOut.length) { top.appendChild(el('p', 'hint', T('Left out of the estimate') + ': ' + s.estimate.leftOut.length)); s.estimate.leftOut.slice(0, 50).forEach((l) => top.appendChild(el('p', 'hint', l.name + ': ' + l.reason))); }
        if (s.watched.length) { top.appendChild(el('h4', null, T('Watched'))); s.watched.forEach((w) => top.appendChild(el('p', null, w.name + ' | x' + qtyText(w.qty)))); }

        top.appendChild(el('h4', null, T('Add or change an item')));
        const f = el('div', 'mtools'); const a1 = input('', T('AppID'), 10); const a2 = input('', T('Name'), 22);
        const ty = el('select'); s.types.forEach((v) => { const o = el('option', null, v); o.value = v; ty.appendChild(o); });
        const q = input('', T('Quantity (empty = unknown)'), 8); const p = input('', T('Price (optional)'), 8); const cu = input('', T('Currency'), 4); const ps = input('', T('Price source'), 14); const pd = input('', T('Price date') + ' 2026-12-05', 10); const nt = input('', T('Note'), 20);
        [a1, a2, ty, q, p, cu, ps, pd, nt].forEach((n) => f.appendChild(n));
        f.appendChild(btn(T('Save'), async () => { const b = { appid: a1.value, name: a2.value, type: ty.value, qty: q.value, note: nt.value }; if (p.value.trim()) { b.price = p.value; b.currency = cu.value; b.priceSource = ps.value; if (pd.value.trim()) b.priceDate = pd.value; } await api.post('item', b); say(T('Saved.')); await draw(); }));
        top.appendChild(f);

        top.appendChild(el('h3', null, T('Import'))); top.appendChild(el('p', 'hint', T('CSV columns: appid, type, name, qty, price, currency, price_source, price_date, note, watched.')));
        const ta = el('textarea'); ta.rows = 5; ta.placeholder = T('CSV or JSON'); ta.spellcheck = false; top.appendChild(ta);
        top.appendChild(btn(T('Import CSV'), async () => { const r = await api.post('import', { format: 'csv', text: ta.value }); say(T('Saved.') + ' ' + r.note); ta.value = ''; await draw(); }));
        top.appendChild(btn(T('Import JSON'), async () => { const r = await api.post('import', { format: 'json', text: ta.value }); say(T('Saved.') + ' ' + r.note); ta.value = ''; await draw(); }));
        top.appendChild(btn(T('Export CSV'), async () => { show('CSV', (await api.post('export', { format: 'csv' })).text); }));
        top.appendChild(btn(T('Export JSON'), async () => { show('JSON', (await api.post('export', { format: 'json' })).text); }));
      }
      draw().catch((e) => say(e.message, true));
    }
  });
})();
