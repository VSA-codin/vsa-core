/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
// View of the Game Hub page. Runs in the VSA Core panel page and talks only to the panel's own address. All text is set with textContent.
(function () {
  'use strict';

  const PL = {
    'One catalog of games by AppID, with your own tags, collections, notes and entries, and public store and news data fetched only when you press Refresh. Nothing is read from your account; empty means "not entered", never "no" or zero.': 'Jeden katalog gier po AppID z twoimi tagami, kolekcjami, notatkami i wpisami oraz publicznymi danymi sklepu i newsów pobieranymi tylko po kliknięciu Odśwież. Nic nie jest czytane z twojego konta; puste znaczy „nie wpisano”, nigdy „nie” ani zero.',
    'Search': 'Szukaj', 'Tag': 'Tag', 'Collection': 'Kolekcja', 'any': 'dowolna', 'Favorites only': 'Tylko ulubione', 'Ownership': 'Własność', 'unknown': 'nieznana', 'owned': 'posiadana', 'not-owned': 'nieposiadana',
    'Add game by AppID': 'Dodaj grę po AppID', 'Name (optional)': 'Nazwa (opcjonalnie)', 'Add': 'Dodaj', 'No games yet.': 'Brak gier.', 'Open': 'Otwórz', 'Delete game': 'Usuń grę',
    'Country': 'Kraj', 'Language': 'Język', 'Save': 'Zapisz', 'Saved.': 'Zapisano.', 'Deleted.': 'Usunięto.',
    'Store data': 'Dane ze sklepu', 'News': 'Aktualności', 'Refresh store data': 'Odśwież dane sklepu', 'Refresh news': 'Odśwież newsy', 'never fetched': 'nigdy nie pobrano', 'fresh': 'aktualne', 'stale': 'nieaktualne', 'never': 'nigdy',
    'Source': 'Źródło', 'fetched {when}': 'pobrano {when}', 'Not found in the store.': 'Nie znaleziono w sklepie.', 'Prices (per country, never mixed)': 'Ceny (osobno dla krajów, nigdy łączone)', 'No posts fetched.': 'Nie pobrano postów.',
    'Your entries': 'Twoje wpisy', 'Favorite': 'Ulubiona', 'Tags (comma separated)': 'Tagi (po przecinku)', 'Notes': 'Notatki', 'Steam Deck status': 'Status Steam Deck', 'Linux status': 'Status Linux', 'Where it came from': 'Skąd to wiadomo', 'Verified on (YYYY-MM-DD)': 'Sprawdzono (RRRR-MM-DD)', 'not entered': 'nie wpisano',
    'Achievements unlocked': 'Osiągnięcia zdobyte', 'Achievements total': 'Osiągnięcia razem', 'DLC (one per line: appid,name,yes|no|?)': 'DLC (po jednym w linii: appid,nazwa,yes|no|?)', 'Save entries': 'Zapisz wpisy',
    'Collections': 'Kolekcje', 'New collection': 'Nowa kolekcja', 'AppIDs (comma separated)': 'AppID (po przecinku)', 'Save collection': 'Zapisz kolekcję', 'Delete collection': 'Usuń kolekcję',
    'Export CSV': 'Eksportuj CSV', 'Status': 'Status', 'none': 'brak', 'to-play': 'do zagrania', 'to-finish': 'do ukończenia', 'to-watch': 'do obserwacji', 'Import CSV (appid, name, favorite, status, tags, notes, collections)': 'Import CSV (appid, name, favorite, status, tags, notes, collections)', 'Import CSV': 'Importuj CSV', 'Export JSON': 'Eksportuj JSON', 'Import JSON (a document exported from here)': 'Import JSON (dokument wyeksportowany stąd)', 'Import': 'Importuj', 'Refreshed.': 'Odświeżono.', 'Working.': 'Pracuję.',
    'Network is not granted to this module.': 'Ten moduł nie ma dostępu do sieci.'
  };

  window.vsaCore.registerModule({
    id: 'game-hub',
    translations: { pl: PL },
    render(container, api) {
      const el = api.el; const T = (k, v) => api.t(k, v);
      container.appendChild(el('p', 'hint', T('One catalog of games by AppID, with your own tags, collections, notes and entries, and public store and news data fetched only when you press Refresh. Nothing is read from your account; empty means "not entered", never "no" or zero.')));
      const msg = el('p', 'note', ''); const top = el('div', 'mtools'); const listBox = el('div', ''); const cardBox = el('div', ''); const colBox = el('div', '');
      [msg, top, listBox, cardBox, colBox].forEach((n) => container.appendChild(n));
      const say = (t, bad) => { msg.textContent = t || ''; msg.className = 'note' + (bad ? ' bad' : (t ? ' ok' : '')); };
      const input = (v, ph, w) => { const i = el('input'); if (v !== undefined && v !== null) i.value = v; if (ph) i.placeholder = ph; if (w) i.size = w; return i; };
      const btn = (label, fn) => { const b = el('button', null, label); b.type = 'button'; b.addEventListener('click', async () => { try { await fn(); } catch (e) { say(e.message, true); } }); return b; };
      const when = (t) => (t ? new Date(t).toISOString().slice(0, 16).replace('T', ' ') : '-');
      const sel = (opts, value) => { const s = el('select'); opts.forEach(([v, l]) => { const o = el('option', null, l); o.value = v; s.appendChild(o); }); s.value = value; return s; };
      const orNull = (v) => (String(v).trim() === '' ? null : v);
      let filter = {}; let current = null; let st = null;

      async function draw() {
        st = await api.get('state'); top.textContent = '';
        st.notes.forEach((n) => top.appendChild(el('p', 'hint', n)));
        const q = input(filter.text || '', T('Search'), 14); const tg = input(filter.tag || '', T('Tag'), 10);
        const col = sel([['', T('any')]].concat(st.collections.map((c) => [c.id, c.name + ' (' + c.count + ')'])), filter.collection || '');
        const fav = el('input'); fav.type = 'checkbox'; fav.checked = filter.favorite === true; const fw = el('label', null, T('Favorites only')); fw.insertBefore(fav, fw.firstChild);
        const own = sel([['', T('Ownership') + ': ' + T('any')], ['owned', T('owned')], ['not-owned', T('not-owned')], ['unknown', T('unknown')]], filter.ownership || '');
        const stf = sel([['', T('Status') + ': ' + T('any')], ['to-play', T('to-play')], ['to-finish', T('to-finish')], ['to-watch', T('to-watch')], ['none', T('none')]], filter.status || '');
        [q, tg, col, fw, own, stf].forEach((n) => top.appendChild(n));
        top.appendChild(btn(T('Search'), async () => { filter = {}; if (q.value) filter.text = q.value; if (tg.value) filter.tag = tg.value; if (col.value) filter.collection = col.value; if (fav.checked) filter.favorite = true; if (own.value) filter.ownership = own.value; if (stf.value) filter.status = stf.value; await drawList(); }));
        const a1 = input('', T('Add game by AppID'), 12); const a2 = input('', T('Name (optional)'), 18);
        top.appendChild(a1); top.appendChild(a2);
        top.appendChild(btn(T('Add'), async () => { const r = await api.post('add', { appid: Number(a1.value), name: a2.value || undefined }); say(T('Saved.')); current = r.game.appid; await draw(); }));
        const cc = sel(st.countries.map((c) => [c, c]), st.settings.cc); const lg = sel(st.languages.map((c) => [c, c]), st.settings.lang);
        top.appendChild(el('span', null, T('Country') + ':')); top.appendChild(cc); top.appendChild(el('span', null, T('Language') + ':')); top.appendChild(lg);
        top.appendChild(btn(T('Save'), async () => { await api.post('settings', { cc: cc.value, lang: lg.value }); say(T('Saved.')); await draw(); }));
        top.appendChild(btn(T('Export CSV'), async () => { const r = await api.post('export', { format: 'csv' }); api.download('game-hub.csv', r.text, 'text/csv'); }));
        top.appendChild(btn(T('Export JSON'), async () => { const r = await api.post('export', { format: 'json' }); api.download('game-hub.json', r.text, 'application/json'); }));
        await drawList(); await drawCard(); drawCollections();
      }

      async function drawList() {
        const r = await api.post('list', { filter }); listBox.textContent = '';
        if (!r.games.length) listBox.appendChild(el('p', null, T('No games yet.')));
        r.games.forEach((g) => { const p = el('p', null, (g.favorite ? '* ' : '') + (g.name || '?') + ' | ' + g.appid + (g.tags.length ? ' | ' + g.tags.join(', ') : '') + (g.ownership ? ' | ' + T(g.ownership) : '') + (g.deck ? ' | Deck: ' + g.deck : '') + ' '); p.appendChild(btn(T('Open'), async () => { current = g.appid; await drawCard(); })); listBox.appendChild(p); });
      }

      async function drawCard() {
        cardBox.textContent = ''; if (current === null) return;
        const c = await api.post('game', { appid: current });
        cardBox.appendChild(el('h3', null, (c.name || '?') + ' (' + c.appid + ')'));
        cardBox.appendChild(el('p', 'hint', c.notes.join(' ')));
        const s = c.store; cardBox.appendChild(el('h4', null, T('Store data') + ' [' + s.cc + ' / ' + s.lang + ']'));
        if (s.found === null) cardBox.appendChild(el('p', null, T('never fetched'))); else if (!s.found) cardBox.appendChild(el('p', null, T('Not found in the store.')));
        else { const a = s.app; cardBox.appendChild(el('p', null, [a.type, a.releaseDate, a.genres.join(', '), a.developers.join(', ')].filter(Boolean).join(' | '))); if (a.description) cardBox.appendChild(el('p', null, a.description)); }
        cardBox.appendChild(el('p', 'hint', T('Source') + ': ' + s.source + ' | ' + T(s.freshness) + (s.at ? ' | ' + T('fetched {when}', { when: when(s.at) }) : '')));
        if (c.prices.length) { cardBox.appendChild(el('h4', null, T('Prices (per country, never mixed)'))); c.prices.forEach((p) => cardBox.appendChild(el('p', null, p.cc + ': ' + (p.formatted || (p.final / 100 + ' ' + p.currency)) + (p.discountPercent ? ' (-' + p.discountPercent + '%)' : '') + ' | ' + p.currency + ' | ' + T(p.freshness) + ' | ' + T('fetched {when}', { when: when(p.at) })))); }
        cardBox.appendChild(btn(T('Refresh store data'), async () => { say(T('Working.')); await api.post('refresh', { appid: current, what: 'store' }); say(T('Refreshed.')); await drawCard(); }));
        cardBox.appendChild(el('h4', null, T('News') + ' (' + T(c.news.freshness) + (c.news.at ? ', ' + T('fetched {when}', { when: when(c.news.at) }) : '') + ')'));
        if (!c.news.items.length) cardBox.appendChild(el('p', 'hint', T('No posts fetched.'))); c.news.items.forEach((n) => cardBox.appendChild(el('p', null, when(n.at) + ' | ' + n.title + (n.feed ? ' | ' + n.feed : ''))));
        cardBox.appendChild(btn(T('Refresh news'), async () => { say(T('Working.')); await api.post('refresh', { appid: current, what: 'news' }); say(T('Refreshed.')); await drawCard(); }));

        const m = c.mine; cardBox.appendChild(el('h4', null, T('Your entries')));
        const fav = el('input'); fav.type = 'checkbox'; fav.checked = m.favorite; const fw = el('label', null, T('Favorite')); fw.insertBefore(fav, fw.firstChild); cardBox.appendChild(fw);
        const sta = sel([['', T('none')], ['to-play', T('to-play')], ['to-finish', T('to-finish')], ['to-watch', T('to-watch')]], m.status || '');
        const tags = input(m.tags.join(', '), T('Tags (comma separated)'), 24); const notes = input(m.notes, T('Notes'), 40);
        const own = sel([['', T('unknown')], ['owned', T('owned')], ['not-owned', T('not-owned')]], m.ownership.state || '');
        const deck = sel([['', T('not entered')], ['verified', 'verified'], ['playable', 'playable'], ['unsupported', 'unsupported'], ['unknown', 'unknown']], m.deck ? m.deck.status : '');
        const dsrc = input(m.deck ? m.deck.source : '', T('Where it came from'), 20); const dat = input(m.deck && m.deck.verifiedAt ? m.deck.verifiedAt : '', T('Verified on (YYYY-MM-DD)'), 12);
        const lin = sel([['', T('not entered')], ['native', 'native'], ['proton', 'proton'], ['unsupported', 'unsupported'], ['unknown', 'unknown']], m.linux ? m.linux.status : '');
        const lsrc = input(m.linux ? m.linux.source : '', T('Where it came from'), 20); const lat = input(m.linux && m.linux.verifiedAt ? m.linux.verifiedAt : '', T('Verified on (YYYY-MM-DD)'), 12);
        const au = input(m.achievements ? m.achievements.unlocked : '', T('Achievements unlocked'), 6); const at = input(m.achievements ? m.achievements.total : '', T('Achievements total'), 6);
        const dlc = el('textarea'); dlc.rows = 3; dlc.placeholder = T('DLC (one per line: appid,name,yes|no|?)'); dlc.value = m.dlc.map((d) => d.appid + ',' + d.name + ',' + (d.owned === true ? 'yes' : d.owned === false ? 'no' : '?')).join('\n');
        [[T('Status'), sta], [T('Tags (comma separated)'), tags], [T('Notes'), notes], [T('Ownership'), own], [T('Steam Deck status'), deck], [T('Where it came from'), dsrc], [T('Verified on (YYYY-MM-DD)'), dat], [T('Linux status'), lin], [T('Where it came from'), lsrc], [T('Verified on (YYYY-MM-DD)'), lat], [T('Achievements unlocked'), au], [T('Achievements total'), at], [T('DLC (one per line: appid,name,yes|no|?)'), dlc]].forEach(([l, n]) => { const w = el('label', ''); w.appendChild(el('span', null, l + ' ')); w.appendChild(n); cardBox.appendChild(w); });
        cardBox.appendChild(btn(T('Save entries'), async () => {
          const fields = { favorite: fav.checked, status: sta.value || null, tags: tags.value.split(',').map((x) => x.trim()).filter(Boolean), notes: notes.value, ownership: own.value || null,
            deck: deck.value ? { status: deck.value, source: dsrc.value, verifiedAt: orNull(dat.value) } : null, linux: lin.value ? { status: lin.value, source: lsrc.value, verifiedAt: orNull(lat.value) } : null,
            achievements: au.value.trim() === '' && at.value.trim() === '' ? null : { unlocked: Number(au.value), total: Number(at.value) },
            dlc: dlc.value.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const [id, name, o] = l.split(','); return { appid: Number(id), name: (name || '').trim(), owned: (o || '?').trim() === 'yes' ? true : (o || '?').trim() === 'no' ? false : null }; }) };
          await api.post('update', { appid: current, fields }); say(T('Saved.')); await draw();
        }));
        cardBox.appendChild(btn(T('Delete game'), async () => { await api.post('delete', { appid: current }); current = null; say(T('Deleted.')); await draw(); }));
      }

      function drawCollections() {
        colBox.textContent = ''; colBox.appendChild(el('h3', null, T('Collections')));
        st.collections.forEach((c) => { const p = el('p', null, c.name + ' (' + c.count + ') '); p.appendChild(btn(T('Export JSON'), async () => { const r = await api.post('export', { format: 'json', collection: c.id }); api.download('collection-' + c.name + '.json', r.text, 'application/json'); })); p.appendChild(btn(T('Delete collection'), async () => { await api.post('collection/delete', { id: c.id }); say(T('Deleted.')); await draw(); })); colBox.appendChild(p); });
        const n = input('', T('New collection'), 18); const a = input('', T('AppIDs (comma separated)'), 30); colBox.appendChild(n); colBox.appendChild(a);
        colBox.appendChild(btn(T('Save collection'), async () => { await api.post('collection', { collection: { name: n.value, appids: a.value.split(',').map((x) => Number(x.trim())).filter((x) => x) } }); say(T('Saved.')); await draw(); }));
        const ta = el('textarea'); ta.rows = 3; ta.placeholder = T('Import JSON (a document exported from here)'); colBox.appendChild(ta);
        colBox.appendChild(btn(T('Import'), async () => { await api.post('import', { text: ta.value }); say(T('Saved.')); ta.value = ''; await draw(); }));
        colBox.appendChild(btn(T('Import CSV'), async () => { await api.post('import', { format: 'csv', text: ta.value }); say(T('Saved.')); ta.value = ''; await draw(); }));
      }
      draw().catch((e) => say(e.message, true));
    }
  });
})();
