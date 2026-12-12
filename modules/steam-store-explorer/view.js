/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
// View of the Store Explorer page. Runs in the VSA Core panel page and talks only to the panel's own address (images come from the panel's artwork route).
(function () {
  'use strict';

  const PL = {
    'Collections': 'Kolekcje', 'Collection name': 'Nazwa kolekcji', 'AppIDs (comma separated)': 'AppID (po przecinku)', 'Save collection': 'Zapisz kolekcję', 'No collections yet.': 'Brak kolekcji.', 'Price history (AppID)': 'Historia cen (AppID)', 'Show history': 'Pokaż historię',
    'No readings stored for this game.': 'Brak zapisanych odczytów tej gry.', 'Remove from wishlist (AppID)': 'Usuń z wishlisty (AppID)', 'Remove': 'Usuń', 'Wishlist and collection list': 'Lista wishlisty i kolekcji', 'Show list': 'Pokaż listę', 'On wishlist': 'Na wishliście', 'Removed.': 'Usunięto.',
    'Wishlist and deals': 'Wishlista i okazje', 'Paste AppIDs of your wishlist (one per line or comma separated). Nothing is read from your Steam account.': 'Wklej AppID z wishlisty (po jednym w linii lub po przecinku). Nic nie jest czytane z twojego konta Steam.',
    'Import wishlist': 'Importuj wishlistę', 'Imported: {n}, skipped: {m}.': 'Zaimportowano: {n}, pominięto: {m}.', 'AppID': 'AppID', 'Target price (smallest unit, 999 = 9.99)': 'Cena docelowa (najmniejsza jednostka, 999 = 9,99)',
    'Minimum discount (%)': 'Minimalny rabat (%)', 'Watch for a deal': 'Obserwuj okazję', 'Check now': 'Sprawdź teraz', 'Delete': 'Usuń', 'Saved.': 'Zapisano.', 'No deal rules yet.': 'Brak reguł okazji.',
    '{id}: {price} {currency}, -{disc}%, read {when} ({cc}). {verdict}': '{id}: {price} {currency}, -{disc}%, odczyt {when} ({cc}). {verdict}', 'deal: {why}': 'okazja: {why}', 'no deal: {why}': 'brak okazji: {why}',
    'Compare (AppIDs, 2 to 5, comma separated)': 'Porównaj (AppID, 2 do 5, po przecinku)', 'Compare': 'Porównaj',
    'Search public Steam Store data to find AppIDs. Data comes from the store (cached for hours); it can be out of date or unavailable. Nothing here touches your accounts or settings.': 'Wyszukiwarka publicznych danych Steam Store do znajdowania AppID. Dane pochodzą ze sklepu (w pamięci podręcznej przez kilka godzin); mogą być nieaktualne lub niedostępne. Nic tu nie dotyka twoich kont ani ustawień.',
    'Game name or AppID': 'Nazwa gry lub AppID', 'Search': 'Szukaj', 'Country (prices)': 'Kraj (ceny)', 'Language': 'Język', 'Save': 'Zapisz',
    'Recent searches': 'Ostatnie wyszukiwania', 'Results': 'Wyniki', 'No results.': 'Brak wyników.', 'Details': 'Szczegóły', 'Searching.': 'Szukam.',
    'No game with this AppID was found in the store.': 'Nie znaleziono w sklepie gry z tym AppID.',
    'Showing saved data from {when}: the store did not answer ({why}).': 'Pokazuję zapisane dane z {when}: sklep nie odpowiedział ({why}).',
    'Data from {when}.': 'Dane z {when}.', 'Type': 'Typ', 'Released': 'Premiera', 'Genres': 'Gatunki', 'Developer': 'Producent', 'Publisher': 'Wydawca', 'Price': 'Cena', 'free': 'darmowa', 'unknown': 'brak danych', 'not available': 'niedostępne',
    'Trading cards category on the store page': 'Kategoria kart kolekcjonerskich na stronie sklepu', 'yes': 'tak', 'no': 'nie',
    'This is a store category, not a statement about card drops left on any account. Check the drops in the Farming page.': 'To kategoria ze strony sklepu, nie informacja o pozostałych dropach na koncie. Dropy sprawdzisz na stronie Farming.',
    'Open on Steam': 'Otwórz w Steam', 'Copy AppID': 'Kopiuj AppID', 'Add to my AppIDs': 'Dodaj do moich AppID', 'Remove': 'Usuń', 'Copied.': 'Skopiowano.', 'Could not copy.': 'Nie udało się skopiować.',
    'My AppIDs': 'Moje AppID', 'Your list is empty. Search a game and add it.': 'Twoja lista jest pusta. Wyszukaj grę i dodaj ją.',
    'test': 'test', 'rotation': 'rotacja', 'do-not-run': 'nie uruchamiać', 'cards': 'karty',
    'Export selectedApps (JSON)': 'Eksportuj selectedApps (JSON)', 'Export list (CSV)': 'Eksportuj listę (CSV)',
    'Games tagged "rotation" become idle.selectedApps and games tagged "do-not-run" become idle.excludeApps. Paste the result into config.json yourself.': 'Gry z tagiem „rotacja” trafiają do idle.selectedApps, a gry z tagiem „nie uruchamiać” do idle.excludeApps. Wklej wynik samodzielnie do config.json.',
    'Check the source': 'Sprawdź źródło', 'Settings saved.': 'Zapisano ustawienia.', 'Saved.': 'Zapisano.', 'Search failed.': 'Wyszukiwanie nie powiodło się.',
    'Steam asked to slow down. Cached results still work.': 'Steam prosi o zwolnienie. Wyniki z pamięci podręcznej nadal działają.'
  };

  window.vsaCore.registerModule({
    id: 'steam-store-explorer',
    translations: { pl: PL },
    render(container, api) {
      const el = api.el;
      const T = (k, v) => api.t(k, v);
      const when = (ms) => new Date(ms).toLocaleString(api.language(), { timeZone: api.timeZone() || undefined });
      container.appendChild(el('p', 'hint', T('Search public Steam Store data to find AppIDs. Data comes from the store (cached for hours); it can be out of date or unavailable. Nothing here touches your accounts or settings.')));
      const msg = el('p', 'note', '');
      const form = el('form', 'mtools');
      const input = el('input'); input.type = 'search'; input.maxLength = 60; input.placeholder = T('Game name or AppID'); input.setAttribute('aria-label', T('Game name or AppID')); input.autocomplete = 'off';
      const go = el('button', 'primary', T('Search')); go.type = 'submit';
      form.appendChild(input); form.appendChild(go);
      const recentBox = el('div', 'mtools');
      const resultBox = el('div', '');
      const detailBox = el('div', '');
      const mineBox = el('div', '');
      const settingsBox = el('div', '');
      [form, msg, recentBox, detailBox, resultBox, mineBox, settingsBox].forEach((n) => container.appendChild(n));

      let state = null;
      const say = (text, bad) => { msg.textContent = text || ''; msg.className = 'note' + (bad ? ' bad' : (text ? ' ok' : '')); };
      const button = (label, fn, primary) => { const b = el('button', primary ? 'primary' : null, label); b.type = 'button'; b.addEventListener('click', fn); return b; };
      const money = (p) => (p ? (p.formatted || ((p.final / 100).toFixed(2) + ' ' + p.currency)) : null);
      const fail = (e) => say(e && e.message ? e.message : T('Search failed.'), true);

      async function refresh() { try { state = await api.get('state'); } catch (e) { fail(e); return; } drawRecent(); drawMine(); drawSettings(); }

      function drawRecent() {
        recentBox.textContent = '';
        if (!state.recent.length) return;
        recentBox.appendChild(el('span', 'hint', T('Recent searches')));
        state.recent.slice(0, 8).forEach((r) => recentBox.appendChild(button(r, () => { input.value = r; run(r); })));
      }

      async function run(term) {
        resultBox.textContent = ''; detailBox.textContent = '';
        say(T('Searching.'));
        try {
          const out = await api.post('search', { term });
          say('');
          note(out);
          if (out.mode === 'appid') { if (out.found) drawDetails(out.app); else resultBox.appendChild(el('p', 'note', T('No game with this AppID was found in the store.'))); }
          else drawResults(out.results);
          refresh();
        } catch (e) { fail(e); }
      }

      function note(out) {
        if (out.stale) say(T('Showing saved data from {when}: the store did not answer ({why}).', { when: when(out.fetchedAt), why: out.error || '' }), true);
        else if (out.fetchedAt) say(T('Data from {when}.', { when: when(out.fetchedAt) }));
      }

      function drawResults(results) {
        resultBox.textContent = '';
        resultBox.appendChild(el('h3', null, T('Results')));
        if (!results.length) { resultBox.appendChild(el('p', 'note', T('No results.'))); return; }
        results.forEach((r) => {
          const row = el('article', 'lane full');
          const head = el('header', 'lane-head');
          head.appendChild(api.art(r.appid, r.name, 'sm'));
          head.appendChild(el('h3', null, r.name + ' · ' + r.appid));
          row.appendChild(head);
          const meta = []; if (r.type) meta.push(r.type); if (r.price) meta.push(money(r.price));
          if (meta.length) row.appendChild(el('p', 'hint', meta.join(' · ')));
          const act = el('div', 'mtools');
          act.appendChild(button(T('Details'), () => showDetails(r.appid), true));
          act.appendChild(button(T('Copy AppID'), async () => say((await api.copy(String(r.appid))) ? T('Copied.') : T('Could not copy.'))));
          act.appendChild(button(T('Add to my AppIDs'), () => addFavorite(r.appid, r.name)));
          row.appendChild(act);
          resultBox.appendChild(row);
        });
      }

      async function showDetails(appid) {
        try { const out = await api.post('details', { appid }); note(out); if (out.app) drawDetails(out.app); else say(T('No game with this AppID was found in the store.'), true); } catch (e) { fail(e); }
      }

      function drawDetails(a) {
        detailBox.textContent = '';
        const box = el('article', 'lane full');
        const head = el('header', 'lane-head');
        head.appendChild(api.art(a.appid, a.name, 'sm'));
        head.appendChild(el('h3', null, a.name + ' · ' + a.appid));
        box.appendChild(head);
        if (a.description) box.appendChild(el('p', null, a.description));
        const table = el('table', 'mtable');
        const row = (k, v) => { const tr = el('tr'); tr.appendChild(el('th', null, k)); tr.appendChild(el('td', null, v === null || v === undefined || v === '' ? T('not available') : v)); table.appendChild(tr); };
        row(T('Type'), a.type);
        row(T('Released'), a.releaseDate);
        row(T('Genres'), a.genres.join(', '));
        row(T('Developer'), a.developers.join(', '));
        row(T('Publisher'), a.publishers.join(', '));
        row(T('Price'), a.isFree === true ? T('free') : money(a.price));
        row(T('Trading cards category on the store page'), a.tradingCardsListed === null ? T('unknown') : (a.tradingCardsListed ? T('yes') : T('no')));
        const wrap = el('div', 'mtable-wrap'); wrap.appendChild(table); box.appendChild(wrap);
        box.appendChild(el('p', 'hint', T('This is a store category, not a statement about card drops left on any account. Check the drops in the Farming page.')));
        const act = el('div', 'mtools');
        act.appendChild(button(T('Copy AppID'), async () => say((await api.copy(String(a.appid))) ? T('Copied.') : T('Could not copy.')), true));
        act.appendChild(button(T('Add to my AppIDs'), () => addFavorite(a.appid, a.name)));
        const link = el('a', null, T('Open on Steam')); link.href = a.storeUrl; link.target = '_blank'; link.rel = 'noopener noreferrer';
        act.appendChild(link);
        box.appendChild(act);
        detailBox.appendChild(box);
        box.scrollIntoView({ block: 'nearest' });
      }

      async function addFavorite(appid, name) {
        try { await api.post('favorite', { appid, name }); say(T('Saved.')); await refresh(); } catch (e) { fail(e); }
      }

      function drawMine() {
        mineBox.textContent = '';
        mineBox.appendChild(el('h3', null, T('My AppIDs')));
        if (!state.favorites.length) { mineBox.appendChild(el('p', 'note', T('Your list is empty. Search a game and add it.'))); return; }
        const wrap = el('div', 'mtable-wrap'); const table = el('table', 'mtable');
        state.favorites.forEach((f) => {
          const tr = el('tr');
          tr.appendChild(el('td', null, String(f.appid)));
          tr.appendChild(el('td', null, f.name || ''));
          const tagTd = el('td');
          state.tags.forEach((tag) => {
            const label = el('label', 'mtag'); const cb = el('input'); cb.type = 'checkbox'; cb.checked = f.tags.includes(tag);
            cb.addEventListener('change', async () => {
              const next = state.tags.filter((x) => (x === tag ? cb.checked : f.tags.includes(x)));
              try { await api.post('favorite', { appid: f.appid, tags: next }); await refresh(); } catch (e) { cb.checked = !cb.checked; fail(e); }
            });
            label.appendChild(cb); label.appendChild(document.createTextNode(' ' + T(tag))); tagTd.appendChild(label);
          });
          tr.appendChild(tagTd);
          const act = el('td');
          act.appendChild(button(T('Remove'), async () => { try { await api.post('favorite/delete', { appid: f.appid }); await refresh(); } catch (e) { fail(e); } }));
          tr.appendChild(act);
          table.appendChild(tr);
        });
        wrap.appendChild(table); mineBox.appendChild(wrap);
        mineBox.appendChild(el('p', 'hint', T('Games tagged "rotation" become idle.selectedApps and games tagged "do-not-run" become idle.excludeApps. Paste the result into config.json yourself.')));
        const act = el('div', 'mtools');
        act.appendChild(button(T('Export selectedApps (JSON)'), async () => { try { const o = await api.post('export', { format: 'json' }); api.download('vsa-selected-apps.json', o.text, 'application/json'); } catch (e) { fail(e); } }, true));
        act.appendChild(button(T('Export list (CSV)'), async () => { try { const o = await api.post('export', { format: 'csv' }); api.download('vsa-my-appids.csv', o.text, 'text/csv'); } catch (e) { fail(e); } }));
        mineBox.appendChild(act);
      }

      function drawSettings() {
        settingsBox.textContent = '';
        const row = el('div', 'mrow');
        const cc = el('select'); state.countries.forEach((c) => { const o = el('option', null, c.toUpperCase()); o.value = c; cc.appendChild(o); }); cc.value = state.settings.cc;
        const lg = el('select'); state.languages.forEach((l) => { const o = el('option', null, l); o.value = l; lg.appendChild(o); }); lg.value = state.settings.lang;
        const a = el('label', null, T('Country (prices)')); a.appendChild(cc);
        const b = el('label', null, T('Language')); b.appendChild(lg);
        row.appendChild(a); row.appendChild(b);
        settingsBox.appendChild(row);
        const act = el('div', 'mtools');
        act.appendChild(button(T('Save'), async () => { try { await api.post('settings', { cc: cc.value, lang: lg.value }); say(T('Settings saved.')); await refresh(); } catch (e) { fail(e); } }));
        act.appendChild(button(T('Check the source'), async () => { try { const o = await api.post('check', {}); say(o.message, !o.ok); } catch (e) { fail(e); } }));
        settingsBox.appendChild(act);
      }

      form.addEventListener('submit', (ev) => { ev.preventDefault(); if (input.value.trim().length >= 2) run(input.value.trim()); });
      // ---- wishlist, Deal Watch, comparison (spec 23.6) ----
      const extra = el('div', ''); container.appendChild(extra);
      async function drawExtra() {
        extra.textContent = '';
        extra.appendChild(el('h3', null, T('Wishlist and deals')));
        extra.appendChild(el('p', 'hint', T('Paste AppIDs of your wishlist (one per line or comma separated). Nothing is read from your Steam account.')));
        const ta = el('textarea'); ta.rows = 3; ta.maxLength = 65536; extra.appendChild(ta);
        extra.appendChild(button(T('Import wishlist'), async () => { try { const r = await api.post('wishlist/import', { text: ta.value }); say(T('Imported: {n}, skipped: {m}.', { n: r.imported, m: r.rejectedCount })); ta.value = ''; } catch (e) { fail(e); } }));
        const row = el('div', 'mrow');
        const mk = (type, max) => { const i = el('input'); i.type = 'text'; i.inputMode = 'numeric'; i.maxLength = max; return i; };
        const app = mk('n', 10); const price = mk('n', 9); const disc = mk('n', 3);
        [[T('AppID'), app], [T('Target price (smallest unit, 999 = 9.99)'), price], [T('Minimum discount (%)'), disc]].forEach(([l, i]) => { const lab = el('label', null, l); lab.appendChild(i); row.appendChild(lab); });
        extra.appendChild(row);
        extra.appendChild(button(T('Watch for a deal'), async () => { try { const rule = { appid: Number(app.value) }; if (price.value.trim()) rule.targetFinal = Number(price.value); if (disc.value.trim()) rule.minDiscount = Number(disc.value); await api.post('deal', { rule }); say(T('Saved.')); await drawExtra(); } catch (e) { fail(e); } }, true));
        const out = el('div', '');
        const show = (rules) => {
          out.textContent = '';
          if (!rules.length) out.appendChild(el('p', 'note', T('No deal rules yet.')));
          rules.forEach((r) => {
            const l = r.last; const when = l ? new Date(l.t).toLocaleString(api.language(), { timeZone: api.timeZone() || undefined }) : '-';
            const verdict = r.state.hit ? T('deal: {why}', { why: r.state.reason }) : T('no deal: {why}', { why: r.state.reason });
            const line = el('div', 'mtools');
            line.appendChild(el('span', null, T('{id}: {price} {currency}, -{disc}%, read {when} ({cc}). {verdict}', { id: r.name || r.appid, price: l && l.final !== null ? (l.final / 100).toFixed(2) : '-', currency: l ? l.currency || '' : '', disc: l && l.discount !== null ? l.discount : 0, when, cc: String(r.cc).toUpperCase(), verdict })));
            line.appendChild(button(T('Delete'), async () => { try { await api.post('deal/delete', { appid: r.appid }); await drawExtra(); } catch (e) { fail(e); } }));
            out.appendChild(line);
          });
        };
        extra.appendChild(button(T('Check now'), async () => { try { const r = await api.post('deals/check', {}); show(r.rules); } catch (e) { fail(e); } }));
        extra.appendChild(out);
        try { show((await api.post('deals', {})).rules); } catch (e) { /* the page still works without it */ }
        const cmp = el('input'); cmp.type = 'text'; cmp.maxLength = 60; const cl = el('label', null, T('Compare (AppIDs, 2 to 5, comma separated)')); cl.appendChild(cmp); extra.appendChild(cl);
        const cout = el('div', '');
        extra.appendChild(button(T('Compare'), async () => {
          cout.textContent = '';
          try {
            const r = await api.post('compare', { appids: cmp.value.split(',').map((x) => Number(x.trim())) });
            const w = el('div', 'mtable-wrap'); const t = el('table', 'mtable');
            const head = el('tr'); head.appendChild(el('th', null, '')); r.columns.forEach((c) => head.appendChild(el('th', null, c.name || String(c.appid)))); t.appendChild(head);
            r.rows.forEach((row2) => { const tr = el('tr'); tr.appendChild(el('td', null, row2.label)); row2.values.forEach((v) => tr.appendChild(el('td', null, v === null || v === undefined ? '-' : String(v)))); t.appendChild(tr); });
            w.appendChild(t); cout.appendChild(w); cout.appendChild(el('p', 'hint', r.note));
          } catch (e) { fail(e); }
        }));
        extra.appendChild(cout);
        // ---- collections, history, list (spec 23.6) ----
        extra.appendChild(el('h3', null, T('Collections')));
        const colBox = el('div', ''); extra.appendChild(colBox);
        const cname = el('input'); cname.type = 'text'; cname.maxLength = 40; const cids = el('input'); cids.type = 'text'; cids.maxLength = 400;
        const cn = el('label', null, T('Collection name')); cn.appendChild(cname); const ci = el('label', null, T('AppIDs (comma separated)')); ci.appendChild(cids); extra.appendChild(cn); extra.appendChild(ci);
        extra.appendChild(button(T('Save collection'), async () => { try { await api.post('collection', { collection: { name: cname.value, appids: cids.value.split(',').map((x) => Number(x.trim())).filter((x) => x) } }); say(T('Saved.')); await drawExtra(); } catch (e) { fail(e); } }));
        try {
          const r = await api.post('list', {});
          if (!r.collections.length) colBox.appendChild(el('p', 'note', T('No collections yet.')));
          r.collections.forEach((c) => { const line = el('div', 'mtools'); line.appendChild(el('span', null, c.name + ' (' + c.appids.join(', ') + ')')); line.appendChild(button(T('Delete'), async () => { try { await api.post('collection/delete', { id: c.id }); await drawExtra(); } catch (e) { fail(e); } })); colBox.appendChild(line); });
        } catch (e) { /* the list is optional */ }
        extra.appendChild(el('h3', null, T('Price history (AppID)')));
        const hid = el('input'); hid.type = 'text'; hid.inputMode = 'numeric'; hid.maxLength = 10; extra.appendChild(hid); const hout = el('div', '');
        extra.appendChild(button(T('Show history'), async () => { hout.textContent = ''; try { const r = await api.post('history', { appid: Number(hid.value) }); if (!r.observations.length) hout.appendChild(el('p', 'note', T('No readings stored for this game.'))); r.observations.slice(-30).reverse().forEach((o) => hout.appendChild(el('p', null, new Date(o.t).toLocaleString(api.language(), { timeZone: api.timeZone() || undefined }) + ' | ' + (o.final === null || o.final === undefined ? '-' : (o.final / 100).toFixed(2)) + ' ' + (o.currency || '') + ' | -' + (o.discount || 0) + '% | ' + (o.cc || '')))); hout.appendChild(el('p', 'hint', r.note)); } catch (e) { fail(e); } }));
        extra.appendChild(hout);
        extra.appendChild(el('h3', null, T('Wishlist and collection list')));
        const lout = el('div', ''); const wid = el('input'); wid.type = 'text'; wid.inputMode = 'numeric'; wid.maxLength = 10; const wl = el('label', null, T('Remove from wishlist (AppID)')); wl.appendChild(wid); extra.appendChild(wl);
        extra.appendChild(button(T('Remove'), async () => { try { await api.post('wishlist/remove', { appid: Number(wid.value) }); say(T('Removed.')); await drawExtra(); } catch (e) { fail(e); } }));
        extra.appendChild(button(T('Show list'), async () => { lout.textContent = ''; try { const r = await api.post('list', {}); r.items.forEach((i) => lout.appendChild(el('p', null, (i.name || i.appid) + ' (' + i.appid + ')' + (i.inWishlist ? ' | ' + T('On wishlist') : '') + (i.collections.length ? ' | ' + i.collections.join(', ') : '')))); lout.appendChild(el('p', 'hint', r.note)); } catch (e) { fail(e); } }));
        extra.appendChild(lout);
      }
      drawExtra();
      refresh();
    }
  });
})();
