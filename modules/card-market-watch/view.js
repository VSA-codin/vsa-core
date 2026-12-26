/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
// View of the Card Market page (experimental). Runs in the VSA Core panel page and talks only to the panel's own address.
// All text is set with textContent. Prices always show their currency and the time of the reading.
(function () {
  'use strict';

  const PL = {
    'Daily history': 'Historia dzienna', 'Show daily history': 'Pokaż historię dzienną', 'Card': 'Karta', 'lowest': 'najniższa', 'highest': 'najwyższa', 'last': 'ostatnia',
    'Collections': 'Kolekcje', 'Collection name': 'Nazwa kolekcji', 'Cards (market names, comma separated)': 'Karty (nazwy z rynku, po przecinku)', 'Save collection': 'Zapisz kolekcję', 'Delete': 'Usuń',
    'Alerts': 'Alerty', 'No alerts yet. One entry is written each time a price crosses your threshold.': 'Brak alertów. Wpis powstaje przy każdym przekroczeniu progu.', 'Show alerts': 'Pokaż alerty',
    '{name}: {cards} cards, total {total} {currency}{note}': '{name}: karty {cards}, razem {total} {currency}{note}', 'Saved.': 'Zapisano.',
    '{name}: {price} ({dir} {threshold}) at {when}': '{name}: {price} ({dir} {threshold}) o {when}', 'Daily summary': 'Podsumowanie dzienne', 'Show daily': 'Pokaż dzienne',
    'Experimental. Public Steam Community Market prices of a few cards you list, from an unofficial source that may change or refuse at any time. Prices are indicative: the last successful reading, not a quote. Read only: this page cannot buy, sell or trade anything.': 'Eksperymentalne. Publiczne ceny kilku kart z twojej listy z Rynku Społeczności Steam, z nieoficjalnego źródła, które może się zmienić lub odmówić w każdej chwili. Ceny są orientacyjne: to ostatni udany odczyt, nie oferta. Tylko do odczytu: ta strona niczego nie kupuje, nie sprzedaje ani nie wymienia.',
    'AppID of the game': 'AppID gry', 'Exact market name': 'Dokładna nazwa rynkowa', 'Game name (optional)': 'Nazwa gry (opcjonalnie)', 'Currency': 'Waluta', 'Add card': 'Dodaj kartę', 'Refresh': 'Odśwież', 'Loading.': 'Wczytywanie.',
    'Cards': 'Karty', 'No cards on the list yet.': 'Lista kart jest jeszcze pusta.', 'Lowest price': 'Najniższa cena', 'Previous': 'Poprzednia', 'Change': 'Zmiana', 'Last reading': 'Ostatni odczyt', 'Sales in 24 h': 'Sprzedaże w 24 h',
    'no data': 'brak danych', 'No price from Steam at the last try. This is not a price of 0.': 'Steam nie podał ceny przy ostatniej próbie. To nie jest cena 0.', 'No reading yet.': 'Brak odczytu.',
    'Old reading: the price may no longer be true.': 'Stary odczyt: cena może już nie być aktualna.', 'Last try failed ({why}). The last good price is kept.': 'Ostatnia próba nie powiodła się ({why}). Ostatnia dobra cena została zachowana.',
    'Alert': 'Alert', 'at or below {v} {c}': 'poniżej lub równo {v} {c}', 'at or above {v} {c}': 'powyżej lub równo {v} {c}', 'Alert when': 'Alert, gdy cena jest', 'at or below': 'poniżej lub równo', 'at or above': 'powyżej lub równo', 'Price': 'Cena', 'Set alert': 'Ustaw alert', 'Clear alert': 'Usuń alert',
    'Price history': 'Historia ceny', 'Show history': 'Pokaż historię', 'Remove': 'Usuń', 'Gaps in the chart are readings with no data or a failed try. They are not zero.': 'Przerwy na wykresie to odczyty bez danych lub nieudane próby. To nie jest zero.',
    'Check every (minutes)': 'Sprawdzaj co (minuty)', 'Save': 'Zapisz', 'Saved.': 'Zapisano.', 'Check the source': 'Sprawdź źródło', 'Export CSV': 'Eksport CSV', 'Export JSON': 'Eksport JSON',
    'Refreshed {n} card(s).': 'Odświeżono kart: {n}.', 'Skipped: a card is read at most every {n} minutes.': 'Pominięto: karta jest odczytywana najwyżej co {n} minut.',
    'Steam asked to slow down. Nothing is requested for a while; saved prices stay.': 'Steam prosi o zwolnienie. Przez jakiś czas nic nie jest pobierane; zapisane ceny zostają.',
    'The market file was damaged and has been set aside.': 'Plik z cenami był uszkodzony i został odłożony na bok.'
  };

  window.vsaCore.registerModule({
    id: 'card-market-watch',
    translations: { pl: PL },
    start(api) {
      const tick = async () => { try { const s = await api.get('state'); api.badge(s.alerts); } catch (e) { /* the badge is optional */ } };
      setTimeout(tick, 5000);
      setInterval(tick, 5 * 60000);
    },
    render(container, api) {
      const el = api.el;
      const T = (k, v) => api.t(k, v);
      const fmt = (ms) => new Date(ms).toLocaleString(api.language(), { timeZone: api.timeZone() || undefined, dateStyle: 'medium', timeStyle: 'short' });
      container.appendChild(el('p', 'hint', T('Experimental. Public Steam Community Market prices of a few cards you list, from an unofficial source that may change or refuse at any time. Prices are indicative: the last successful reading, not a quote. Read only: this page cannot buy, sell or trade anything.')));

      const form = el('form', 'mtools');
      const appid = el('input'); appid.type = 'text'; appid.inputMode = 'numeric'; appid.maxLength = 10; appid.placeholder = T('AppID of the game'); appid.setAttribute('aria-label', T('AppID of the game'));
      const name = el('input'); name.type = 'text'; name.maxLength = 200; name.placeholder = T('Exact market name'); name.setAttribute('aria-label', T('Exact market name'));
      const game = el('input'); game.type = 'text'; game.maxLength = 80; game.placeholder = T('Game name (optional)'); game.setAttribute('aria-label', T('Game name (optional)'));
      const cur = el('select'); cur.setAttribute('aria-label', T('Currency'));
      const go = el('button', 'primary', T('Add card')); go.type = 'submit';
      [appid, name, game, cur, go].forEach((n) => form.appendChild(n));
      container.appendChild(form);
      const msg = el('p', 'note', ''); const list = el('div', ''); const foot = el('div', '');
      [msg, list, foot].forEach((n) => container.appendChild(n));
      let state = null; let open = null;
      const say = (text, bad) => { msg.textContent = text || ''; msg.className = 'note' + (bad ? ' bad' : (text ? ' ok' : '')); };
      const fail = (e) => say(e && e.message ? e.message : '', true);
      const button = (label, fn, primary) => { const b = el('button', primary ? 'primary' : null, label); b.type = 'button'; b.addEventListener('click', fn); return b; };
      const money = (n, iso) => (n === null || n === undefined ? T('no data') : n.toLocaleString(api.language(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ' + iso);

      async function load() {
        try {
          state = await api.get('state'); api.badge(state.alerts);
          if (!cur.options.length) state.currencies.forEach((c) => { const o = el('option', null, c.iso); o.value = String(c.code); cur.appendChild(o); });
          draw();
        } catch (e) { fail(e); }
      }
      function report(out) {
        const results = out.results || (out.refreshed ? [out.refreshed] : []);
        if (results.some((r) => r.status === 429)) say(T('Steam asked to slow down. Nothing is requested for a while; saved prices stay.'), true);
        else if (results.length && results.every((r) => r.skipped)) say(T('Skipped: a card is read at most every {n} minutes.', { n: state ? state.limits.cooldownMinutes : 15 }));
        else if (results.length) say(T('Refreshed {n} card(s).', { n: results.filter((r) => !r.skipped && !r.error).length }));
      }
      const apply = (out) => { state = out; api.badge(state.alerts); draw(); };

      async function showHistory(card, holder) {
        holder.textContent = '';
        try {
          const h = await api.post('history', { id: card.id });
          holder.appendChild(el('h4', null, T('Price history') + ' · ' + h.currencyName));
          const pts = h.points.slice(-120);
          api.lineChart(holder, { labels: pts.map((p) => fmt(p.t)), series: [{ name: h.currencyName, values: pts.map((p) => p.v) }], height: 180, unit: ' ' + h.currencyName, label: T('Price history') });
          holder.appendChild(el('p', 'hint', T('Gaps in the chart are readings with no data or a failed try. They are not zero.')));
        } catch (e) { fail(e); }
      }

      function drawCard(card) {
        const art = el('article', 'lane full' + (card.alert ? ' mail-unread' : ''));
        const head = el('header', 'lane-head'); head.appendChild(api.art(card.appid, card.game || card.name, 'sm'));
        head.appendChild(el('h3', null, card.name + ' · ' + (card.game || card.appid))); art.appendChild(head);
        const last = card.last;
        const grid = el('div', 'mkpi');
        const kpi = (label, value) => { const k = el('div'); k.appendChild(el('strong', null, value)); k.appendChild(el('span', null, label)); grid.appendChild(k); };
        kpi(T('Lowest price'), last ? money(last.lowest, card.currencyName) : T('no data'));
        kpi(T('Previous'), card.previous ? money(card.previous.lowest, card.currencyName) : T('no data'));
        kpi(T('Change'), card.change === null ? T('no data') : (card.change > 0 ? '+' : '') + card.change.toLocaleString(api.language(), { minimumFractionDigits: 2 }) + ' ' + card.currencyName);
        kpi(T('Last reading'), last ? fmt(last.t) : T('No reading yet.'));
        kpi(T('Sales in 24 h'), last && last.volume !== null ? String(last.volume) : T('no data'));
        art.appendChild(grid);
        if (card.noData) art.appendChild(el('p', 'note', T('No price from Steam at the last try. This is not a price of 0.')));
        if (card.stale && last) art.appendChild(el('p', 'note bad', T('Old reading: the price may no longer be true.')));
        if (card.error) art.appendChild(el('p', 'note bad', T('Last try failed ({why}). The last good price is kept.', { why: card.error })));
        if (card.alert) art.appendChild(el('p', 'note ok', T('Alert') + ': ' + (card.threshold.dir === 'below' ? T('at or below {v} {c}', { v: card.threshold.value, c: card.currencyName }) : T('at or above {v} {c}', { v: card.threshold.value, c: card.currencyName }))));

        const row = el('div', 'mtools');
        const dir = el('select'); dir.setAttribute('aria-label', T('Alert when'));
        [['below', T('at or below')], ['above', T('at or above')]].forEach(([v, l]) => { const o = el('option', null, l); o.value = v; dir.appendChild(o); });
        const val = el('input'); val.type = 'text'; val.inputMode = 'decimal'; val.maxLength = 12; val.placeholder = T('Price') + ' (' + card.currencyName + ')'; val.setAttribute('aria-label', T('Price'));
        if (card.threshold) { dir.value = card.threshold.dir; val.value = String(card.threshold.value); }
        row.appendChild(dir); row.appendChild(val);
        row.appendChild(button(T('Set alert'), async () => { try { apply(await api.post('threshold', { id: card.id, dir: dir.value, value: Number(val.value.replace(',', '.')) })); } catch (e) { fail(e); } }));
        if (card.threshold) row.appendChild(button(T('Clear alert'), async () => { try { apply(await api.post('threshold', { id: card.id, clear: true })); } catch (e) { fail(e); } }));
        art.appendChild(row);

        const holder = el('div', '');
        const act = el('div', 'mtools');
        act.appendChild(button(T('Refresh'), async () => { try { const out = await api.post('refresh', { id: card.id }); report(out); apply(out); } catch (e) { fail(e); } }));
        act.appendChild(button(T('Show history'), () => { open = open === card.id ? null : card.id; draw(); }));
        act.appendChild(button(T('Remove'), async () => { try { apply(await api.post('remove', { id: card.id })); } catch (e) { fail(e); } }));
        art.appendChild(act); art.appendChild(holder);
        if (open === card.id) showHistory(card, holder);
        list.appendChild(art);
      }

      function draw() {
        list.textContent = ''; foot.textContent = '';
        if (state.damaged) list.appendChild(el('p', 'note', T('The market file was damaged and has been set aside.')));
        const bar = el('div', 'mtools');
        bar.appendChild(button(T('Refresh'), async () => { try { const out = await api.post('refresh', {}); report(out); apply(out); } catch (e) { fail(e); } }));
        list.appendChild(bar);
        list.appendChild(el('h3', null, T('Cards')));
        if (!state.items.length) list.appendChild(el('p', 'note', T('No cards on the list yet.')));
        state.items.forEach(drawCard);

        const row = el('div', 'mrow'); const lab = el('label', null, T('Check every (minutes)')); const mins = el('input'); mins.type = 'text'; mins.inputMode = 'numeric'; mins.maxLength = 4; mins.value = String(state.pollMinutes); lab.appendChild(mins); row.appendChild(lab); foot.appendChild(row);
        const act = el('div', 'mtools');
        act.appendChild(button(T('Save'), async () => { try { state = await api.post('settings', { pollMinutes: Number(mins.value) }); say(T('Saved.')); draw(); } catch (e) { fail(e); } }));
        act.appendChild(button(T('Check the source'), async () => { try { const o = await api.post('check', {}); say(o.message, !o.ok); } catch (e) { fail(e); } }));
        act.appendChild(button(T('Export CSV'), async () => { try { const o = await api.post('export', { format: 'csv' }); api.download('card-market.csv', o.text, 'text/csv'); } catch (e) { fail(e); } }));
        act.appendChild(button(T('Export JSON'), async () => { try { const o = await api.post('export', { format: 'json' }); api.download('card-market.json', o.text, 'application/json'); } catch (e) { fail(e); } }));
        foot.appendChild(act);
      }

      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try { const out = await api.post('add', { appid: appid.value.trim(), name: name.value, game: game.value, currency: Number(cur.value) }); name.value = ''; report(out); apply(out); } catch (e) { fail(e); }
      });
      // ---- collections, alerts and daily summary (spec 23.8; monitoring only) ----
      const extra = el('div', ''); container.appendChild(extra);
      async function drawExtra() {
        extra.textContent = '';
        let st; try { st = await api.get('state'); } catch (e) { return; }
        extra.appendChild(el('h3', null, T('Collections')));
        (st.collections || []).forEach((c) => {
          const r = el('div', 'mtools');
          r.appendChild(el('span', null, T('{name}: {cards} cards, total {total} {currency}{note}', { name: c.name, cards: c.cards, total: c.total === null ? '-' : c.total, currency: c.currency === null ? '' : String(c.currency), note: c.totalNote ? ' (' + c.totalNote + ')' : '' })));
          r.appendChild(button(T('Delete'), async () => { try { await api.post('collection/delete', { id: c.id }); await drawExtra(); } catch (e) { fail(e); } }));
          extra.appendChild(r);
        });
        const row = el('div', 'mrow');
        const nm = el('input'); nm.type = 'text'; nm.maxLength = 40;
        const ids = el('select'); ids.multiple = true; ids.size = Math.min(6, Math.max(2, st.items.length)); st.items.forEach((i) => { const o = el('option', null, i.name); o.value = i.id; ids.appendChild(o); });
        const l1 = el('label', null, T('Collection name')); l1.appendChild(nm); const l2 = el('label', null, T('Cards (market names, comma separated)')); l2.appendChild(ids);
        row.appendChild(l1); row.appendChild(l2); extra.appendChild(row);
        extra.appendChild(button(T('Save collection'), async () => { try { await api.post('collection', { collection: { name: nm.value, cardIds: [...ids.selectedOptions].map((o) => o.value) } }); say(T('Saved.')); await drawExtra(); } catch (e) { fail(e); } }, true));
        extra.appendChild(el('h3', null, T('Alerts')));
        const al = el('div', '');
        extra.appendChild(button(T('Show alerts'), async () => {
          al.textContent = '';
          try {
            const r = await api.post('alerts', {});
            if (!r.alerts.length) al.appendChild(el('p', 'note', T('No alerts yet. One entry is written each time a price crosses your threshold.')));
            r.alerts.forEach((a) => al.appendChild(el('p', 'note', T('{name}: {price} ({dir} {threshold}) at {when}', { name: a.name, price: a.price, dir: a.dir, threshold: a.threshold, when: new Date(a.t).toLocaleString(api.language(), { timeZone: api.timeZone() || undefined }) }))));
            al.appendChild(el('p', 'hint', r.note));
          } catch (e) { fail(e); }
        }));
        extra.appendChild(al);
        extra.appendChild(el('h3', null, T('Daily history')));
        const dsel = el('select'); st.items.forEach((i) => { const o = el('option', null, i.name); o.value = i.id; dsel.appendChild(o); }); extra.appendChild(dsel); const dout = el('div', '');
        extra.appendChild(button(T('Show daily history'), async () => { dout.textContent = ''; try { const r = await api.post('daily', { id: dsel.value }); r.days.slice(-30).reverse().forEach((d) => dout.appendChild(el('p', 'note', d.d + ': ' + T('lowest') + ' ' + (d.min === null || d.min === undefined ? '-' : d.min) + ', ' + T('highest') + ' ' + (d.max === null || d.max === undefined ? '-' : d.max) + ', ' + T('last') + ' ' + (d.last === null || d.last === undefined ? '-' : d.last) + ' ' + r.currencyName))); dout.appendChild(el('p', 'hint', r.note)); } catch (e) { fail(e); } }));
        extra.appendChild(dout);
        extra.appendChild(el('p', 'hint', st.source));
      }
      drawExtra();
      say(T('Loading.'));
      load().then(() => { if (state) say(''); });
    }
  });
})();
