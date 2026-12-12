/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
// View of the Badge Planner page. Runs in the VSA Core panel page and talks only to the panel's own address. All text is set with textContent.
(function () {
  'use strict';

  const PL = {
    'Your own card counts, what a set still needs, what it would cost from prices you typed, and an XP plan on assumptions you can change. Nothing here buys, sells, trades or crafts anything, and nothing is read from Steam.': 'Twoje własne liczby kart, czego brakuje do kompletu, ile by to kosztowało według wpisanych cen i plan XP na założeniach, które możesz zmienić. Nic tu nie kupuje, nie sprzedaje, nie wymienia ani nie tworzy odznak, i nic nie jest czytane ze Steama.',
    'Sets': 'Zestawy', 'No sets yet.': 'Brak zestawów.', 'Add or change a set': 'Dodaj lub zmień zestaw', 'AppID': 'AppID', 'Name': 'Nazwa', 'Cards in the set': 'Kart w zestawie', 'Foil': 'Foil', 'Save set': 'Zapisz zestaw',
    'Save counts': 'Zapisz liczby', 'Delete set': 'Usuń zestaw', 'Owned': 'Posiadane', 'Price': 'Cena', 'Currency': 'Waluta', 'Card': 'Karta', 'empty = unknown': 'puste = nieznane',
    'Badge level (empty = unknown)': 'Poziom odznaki (puste = nieznany)', 'Save level': 'Zapisz poziom',
    'complete': 'komplet', 'not complete': 'niekompletny', 'unknown': 'nieznane', 'types': 'rodzajów', 'full sets': 'pełnych zestawów',
    'Cost of one more full set': 'Koszt kolejnego pełnego zestawu', 'Cost unknown: {why}': 'Koszt nieznany: {why}', 'counts missing': 'brak liczb kart', 'prices missing': 'brak cen', 'prices in another currency': 'ceny w innej walucie',
    'Known part only (not a total): {n}': 'Tylko znana część (nie suma): {n}', 'Prices from {a} to {b}': 'Ceny z okresu {a} do {b}',
    'Import': 'Import', 'CSV or JSON of your own list': 'CSV lub JSON z twoją listą', 'Import CSV': 'Importuj CSV', 'Import JSON': 'Importuj JSON', 'Export CSV': 'Eksportuj CSV', 'Export JSON': 'Eksportuj JSON',
    'CSV columns: appid, kind, set, size, card, owned, price, currency, source, date. One row per card.': 'Kolumny CSV: appid, kind, set, size, card, owned, price, currency, source, date. Jeden wiersz na kartę.',
    'XP plan': 'Plan XP', 'Target XP': 'Docelowe XP', 'Make plan': 'Utwórz plan', 'Assumptions': 'Założenia', 'XP per level': 'XP za poziom', 'Max regular level': 'Maks. poziom zwykłej odznaki', 'Max foil level': 'Maks. poziom foil', 'Save assumptions': 'Zapisz założenia',
    'Estimate': 'Szacunek', 'Left out': 'Pominięte', 'Steps': 'Kroki', 'Reached': 'Osiągnięto', 'Not reached': 'Nie osiągnięto',
    'Boosters': 'Boostery', 'No boosters registered.': 'Brak wpisów o boosterach.', 'Date': 'Data', 'Quantity': 'Ilość', 'Cost (optional)': 'Koszt (opcjonalnie)', 'Note': 'Notatka', 'Add booster entry': 'Dodaj wpis', 'Delete': 'Usuń',
    'A register of what you own. It does not create, open, buy or sell packs.': 'Rejestr tego, co masz. Nie tworzy, nie otwiera, nie kupuje ani nie sprzedaje paczek.',
    'Watched sets': 'Obserwowane zestawy', 'Target total': 'Docelowa suma', 'Watch': 'Obserwuj', 'Stop watching': 'Przestań obserwować',
    'A local comparison with the prices you typed. It looks nothing up and sends nothing.': 'Lokalne porównanie z wpisanymi cenami. Niczego nie wyszukuje i niczego nie wysyła.',
    'reached': 'osiągnięty', 'above': 'powyżej', 'stale': 'nieaktualne', 'History': 'Historia', 'Report': 'Raport', 'Make report': 'Utwórz raport',
    'Saved.': 'Zapisano.', 'Deleted.': 'Usunięto.', 'Working.': 'Pracuję.', 'The file had damaged entries; they were skipped.': 'W pliku były uszkodzone wpisy; pominięto je.'
  };

  window.vsaCore.registerModule({
    id: 'badge-planner',
    translations: { pl: PL },
    render(container, api) {
      const el = api.el; const T = (k, v) => api.t(k, v);
      container.appendChild(el('p', 'hint', T('Your own card counts, what a set still needs, what it would cost from prices you typed, and an XP plan on assumptions you can change. Nothing here buys, sells, trades or crafts anything, and nothing is read from Steam.')));
      const msg = el('p', 'note', ''); const top = el('div', ''); const out = el('div', '');
      [msg, top, out].forEach((n) => container.appendChild(n));
      const say = (t, bad) => { msg.textContent = t || ''; msg.className = 'note' + (bad ? ' bad' : (t ? ' ok' : '')); };
      const input = (value, ph, w) => { const i = el('input'); if (value !== undefined && value !== null) i.value = value; if (ph) i.placeholder = ph; if (w) i.size = w; return i; };
      const btn = (label, fn) => { const b = el('button', null, label); b.type = 'button'; b.addEventListener('click', async () => { try { await fn(); } catch (e) { say(e.message, true); } }); return b; };
      const when = (t) => new Date(t).toISOString().slice(0, 10);
      const num = (v) => (String(v).trim() === '' ? null : Number(String(v).replace(',', '.')));
      const download = (name, text) => { const a = el('textarea'); a.rows = 8; a.readOnly = true; a.value = text; out.textContent = ''; out.appendChild(el('h3', null, name)); out.appendChild(a); };

      async function draw() {
        const s = await api.get('state'); top.textContent = '';
        if (s.damaged) top.appendChild(el('p', 'note bad', T('The file had damaged entries; they were skipped.')));
        s.notes.forEach((n) => top.appendChild(el('p', 'hint', n)));

        top.appendChild(el('h3', null, T('Sets')));
        if (!s.sets.length) top.appendChild(el('p', null, T('No sets yet.')));
        s.sets.forEach((set) => {
          const box = el('details', 'card'); const sm = el('summary', null, (set.name || ('AppID ' + set.appid)) + ' | ' + set.appid + (set.kind === 'foil' ? ' | foil' : '') + ' | ' + (set.status.complete === null ? T('unknown') : (set.status.complete ? T('complete') : T('not complete'))) + ' | ' + set.status.haveTypes + '/' + set.status.size + ' ' + T('types') + (set.status.fullSets !== null ? ' | ' + set.status.fullSets + ' ' + T('full sets') : ''));
          box.appendChild(sm);
          const c = set.cost;
          if (c.exact) box.appendChild(el('p', null, T('Cost of one more full set') + ': ' + c.total + ' ' + c.currency + (c.priceFrom ? ' (' + T('Prices from {a} to {b}', { a: when(c.priceFrom), b: when(c.priceTo) }) + ')' : '')));
          else { const why = [c.unknownOwned.length ? T('counts missing') : null, c.unpriced.length ? T('prices missing') : null, (c.otherCurrency.length || c.mixedCurrencies.length) ? T('prices in another currency') : null].filter(Boolean).join(', '); box.appendChild(el('p', 'hint', T('Cost unknown: {why}', { why: why || '-' }) + (c.knownPart ? ' | ' + T('Known part only (not a total): {n}', { n: c.knownPart }) : ''))); }
          const rows = set.cards.map((card, i) => { const o = input(card.owned, T('empty = unknown'), 6); const p = input(card.price, '', 7); const cu = input(card.currency || '', 'EUR', 4); const nm = input(card.name, T('Card'), 18); const r = el('p', null); [nm, o, p, cu].forEach((n) => r.appendChild(n)); box.appendChild(r); return { o, p, cu, nm, card }; });
          box.appendChild(btn(T('Save counts'), async () => {
            const cards = rows.map((r, i) => { const u = { index: i, name: r.nm.value, owned: num(r.o.value) }; const pv = num(r.p.value); u.price = pv; if (pv !== null) { u.currency = r.cu.value; if (r.card.price === pv && r.card.currency === r.cu.value.toUpperCase()) { delete u.price; delete u.currency; } } return u; });
            await api.post('cards', { key: set.key, cards }); say(T('Saved.')); await draw();
          }));
          const lv = input(set.badgeLevel, T('Badge level (empty = unknown)'), 8);
          box.appendChild(lv); box.appendChild(btn(T('Save level'), async () => { await api.post('level', { key: set.key, level: num(lv.value) }); say(T('Saved.')); await draw(); }));
          box.appendChild(btn(T('Delete set'), async () => { await api.post('set/delete', { key: set.key }); say(T('Deleted.')); await draw(); }));
          box.appendChild(btn(T('History'), async () => { const h = await api.post('history', { key: set.key }); out.textContent = ''; out.appendChild(el('h3', null, T('History') + ' ' + set.key)); out.appendChild(el('p', 'hint', h.note)); h.entries.forEach((e) => out.appendChild(el('p', null, new Date(e.t).toISOString().slice(0, 16).replace('T', ' ') + ' | ' + e.haveTypes + ' | ' + (e.complete === null ? '?' : (e.complete ? 'complete' : 'missing ' + e.missingTypes))))); }));
          const wt = input(set.watch ? set.watch.target : '', T('Target total'), 8); const wc = input(set.watch ? set.watch.currency : '', 'EUR', 4);
          box.appendChild(wt); box.appendChild(wc);
          box.appendChild(btn(T('Watch'), async () => { const r = await api.post('watch', { watch: { key: set.key, target: num(wt.value), currency: wc.value } }); say(r.result.state + ': ' + r.result.reason); await draw(); }));
          if (set.watch) { box.appendChild(btn(T('Stop watching'), async () => { await api.post('watch/delete', { key: set.key }); await draw(); })); box.appendChild(el('p', 'hint', T(set.watch.result.state) + ': ' + set.watch.result.reason)); }
          top.appendChild(box);
        });

        const add = el('div', 'mtools'); const a1 = input('', T('AppID'), 10); const a2 = input('', T('Name'), 20); const a3 = input('5', T('Cards in the set'), 4); const fl = el('input'); fl.type = 'checkbox';
        const fw = el('label', null, T('Foil')); fw.insertBefore(fl, fw.firstChild);
        [a1, a2, a3, fw].forEach((n) => add.appendChild(n));
        add.appendChild(btn(T('Save set'), async () => { await api.post('set', { appid: num(a1.value), name: a2.value, size: num(a3.value), kind: fl.checked ? 'foil' : 'regular' }); say(T('Saved.')); await draw(); }));
        top.appendChild(el('h4', null, T('Add or change a set'))); top.appendChild(add);

        top.appendChild(el('h3', null, T('Import'))); top.appendChild(el('p', 'hint', T('CSV columns: appid, kind, set, size, card, owned, price, currency, source, date. One row per card.')));
        const ta = el('textarea'); ta.rows = 5; ta.placeholder = T('CSV or JSON of your own list'); ta.spellcheck = false; top.appendChild(ta);
        top.appendChild(btn(T('Import CSV'), async () => { const r = await api.post('import', { format: 'csv', text: ta.value }); say(T('Saved.') + ' ' + r.note); ta.value = ''; await draw(); }));
        top.appendChild(btn(T('Import JSON'), async () => { const r = await api.post('import', { format: 'json', text: ta.value }); say(T('Saved.') + ' ' + r.note); ta.value = ''; await draw(); }));
        top.appendChild(btn(T('Export CSV'), async () => { download('CSV', (await api.post('export', { format: 'csv' })).text); }));
        top.appendChild(btn(T('Export JSON'), async () => { download('JSON', (await api.post('export', { format: 'json' })).text); }));

        top.appendChild(el('h3', null, T('XP plan'))); top.appendChild(el('p', 'hint', s.assumptionNote));
        const xa = input(s.assumptions.xpPerLevel, T('XP per level'), 6); const xb = input(s.assumptions.regularMaxLevel, T('Max regular level'), 4); const xc = input(s.assumptions.foilMaxLevel, T('Max foil level'), 4);
        [xa, xb, xc].forEach((n) => top.appendChild(n));
        top.appendChild(btn(T('Save assumptions'), async () => { await api.post('assumptions', { assumptions: { xpPerLevel: num(xa.value), regularMaxLevel: num(xb.value), foilMaxLevel: num(xc.value) } }); say(T('Saved.')); await draw(); }));
        const tx = input('500', T('Target XP'), 8); const tc = input('EUR', T('Currency'), 4); top.appendChild(tx); top.appendChild(tc);
        top.appendChild(btn(T('Make plan'), async () => {
          const p = await api.post('plan', { targetXp: num(tx.value), currency: tc.value }); out.textContent = '';
          out.appendChild(el('h3', null, T('XP plan') + ' (' + T('Estimate') + ')')); out.appendChild(el('p', 'hint', p.note));
          out.appendChild(el('p', null, (p.reached ? T('Reached') : T('Not reached')) + ': ' + p.xp + ' XP, ' + p.totalCost + ' ' + p.currency));
          if (p.steps.length) out.appendChild(el('h4', null, T('Steps'))); p.steps.forEach((x) => out.appendChild(el('p', null, x.name + ' (' + x.key + ') -> level ' + x.toLevel + ' | +' + x.xp + ' XP | ' + x.cost + ' ' + p.currency + ' | ' + x.cardsToBuy + ' card(s)')));
          if (p.excluded.length) out.appendChild(el('h4', null, T('Left out'))); p.excluded.forEach((x) => out.appendChild(el('p', 'hint', (x.name || x.key) + ': ' + x.reason)));
        }));

        top.appendChild(el('h3', null, T('Boosters'))); top.appendChild(el('p', 'hint', T('A register of what you own. It does not create, open, buy or sell packs.')));
        if (!s.boosters.length) top.appendChild(el('p', null, T('No boosters registered.')));
        s.boosters.forEach((b) => { const p = el('p', null, b.date + ' | AppID ' + b.appid + ' | x' + b.qty + (b.costAmount !== null ? ' | ' + b.costAmount + ' ' + b.costCurrency : '') + (b.note ? ' | ' + b.note : '') + ' '); p.appendChild(btn(T('Delete'), async () => { await api.post('boosters/delete', { id: b.id }); await draw(); })); top.appendChild(p); });
        s.boosterSummary.forEach((r) => top.appendChild(el('p', 'hint', 'AppID ' + r.appid + ': ' + r.qty + ' | ' + Object.keys(r.costs).map((k) => r.costs[k] + ' ' + k).join(', ') + (r.uncostedQty ? ' (' + r.uncostedQty + ' without cost)' : ''))));
        const bf = el('div', 'mtools'); const b1 = input('', T('AppID'), 10); const b2 = input(new Date().toISOString().slice(0, 10), T('Date'), 10); const b3 = input('1', T('Quantity'), 4); const b4 = input('', T('Cost (optional)'), 8); const b5 = input('', 'EUR', 4); const b6 = input('', T('Note'), 20);
        [b1, b2, b3, b4, b5, b6].forEach((n) => bf.appendChild(n));
        bf.appendChild(btn(T('Add booster entry'), async () => { const bo = { appid: num(b1.value), date: b2.value, qty: num(b3.value), note: b6.value }; if (b4.value.trim()) { bo.costAmount = num(b4.value); bo.costCurrency = b5.value; } await api.post('boosters/add', { booster: bo }); say(T('Saved.')); await draw(); }));
        top.appendChild(bf);

        top.appendChild(el('h3', null, T('Report'))); top.appendChild(btn(T('Make report'), async () => { download(T('Report'), (await api.post('report', { format: 'json' })).text); }));
      }
      draw().catch((e) => say(e.message, true));
    }
  });
})();
