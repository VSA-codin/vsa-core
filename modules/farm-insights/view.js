/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
// View of the Farm Insights page. Runs in the VSA Core panel page and talks only to the panel's own address. All text is set with textContent.
(function () {
  'use strict';

  const PL = {
    'History of the card drops that VSA Core read from Steam. It shows observed changes in Steam\'s data, not cards in an inventory, and it does not control farming.': 'Historia dropów kart, które VSA Core odczytał ze Steam. Pokazuje zaobserwowane zmiany w danych Steam, a nie karty w ekwipunku, i nie steruje farmieniem.',
    '24 hours': '24 godziny', '7 days': '7 dni', '30 days': '30 dni', 'Look now': 'Sprawdź teraz', 'Export JSON': 'Eksportuj JSON', 'Export CSV': 'Eksportuj CSV', 'Loading.': 'Wczytywanie.',
    'This module was not granted farmRead. Add "grant": ["farmRead"] to its entry in config.json (or run: vsa-idle module enable farm-insights) and restart.': 'Moduł nie ma uprawnienia farmRead. Dodaj "grant": ["farmRead"] we wpisie modułu w config.json (albo uruchom: vsa-idle module enable farm-insights) i zrestartuj.',
    'No data yet. The first reading is stored a few seconds after start, then every {n} min when something changed.': 'Brak danych. Pierwszy odczyt zapisuje się kilka sekund po starcie, potem co {n} min, gdy coś się zmieni.',
    'Card drops left': 'Pozostałe dropy kart', 'Last valid reading': 'Ostatni poprawny odczyt', 'Accounts': 'Konta', 'Readings stored': 'Zapisane odczyty', 'unknown': 'brak danych',
    'Total is shown only where every account has a reading. A gap is a missing reading, never zero.': 'Suma jest pokazana tylko tam, gdzie każde konto ma odczyt. Przerwa to brak odczytu, nigdy zero.',
    'Total': 'Suma', 'Attention': 'Uwaga', 'Nothing unusual in the data.': 'W danych nie ma nic niezwykłego.',
    'No reading from VSA Core since {when} (farming is on).': 'Brak odczytu z VSA Core od {when} (farmienie jest włączone).',
    'VSA Core has not read the badges page yet (farming is on).': 'VSA Core nie odczytał jeszcze strony odznak (farmienie jest włączone).',
    '{n} failed readings in a row since {when}: {error}': '{n} nieudanych odczytów z rzędu od {when}: {error}',
    'Drops rose from {from} to {to} between two readings ({when}). New games or a changed reading can cause this.': 'Dropy wzrosły z {from} do {to} między dwoma odczytami ({when}). Mogą to powodować nowe gry lub zmieniony odczyt.',
    'Drops have stayed at {n} since {when}.': 'Dropy trzymają się na poziomie {n} od {when}.',
    'Parser': 'Parser', 'page may have changed': 'strona mogła się zmienić', 'understood': 'odczytano poprawnie',
    'Completion: {done} of {n} accounts at zero drops, {left} still farming, {unknown} unknown (no valid reading). Games finished in range: {games}.': 'Ukończenie: {done} z {n} kont ma zero dropów, {left} nadal farmi, {unknown} bez danych (brak poprawnego odczytu). Gry ukończone w zakresie: {games}.',
    '{n} account(s) hidden: their last valid reading is older than the freshness filter.': 'Ukryte konta: {n} (ich ostatni poprawny odczyt jest starszy niż filtr świeżości).',
    '{n} failed reading(s) {from} to {to}: {error}': 'Nieudane odczyty: {n}, od {from} do {to}: {error}',
    'Account': 'Konto', 'Mode': 'Tryb', 'Drops left': 'Dropy', 'Change in range': 'Zmiana w zakresie', 'State': 'Stan',
    'farming is off': 'farmienie wyłączone', 'ok': 'ok', 'last reading failed': 'ostatni odczyt nieudany', 'Last read at {when}': 'Ostatni odczyt: {when}',
    'about {h} h at {r} drops/h (from the last 24 h; may be wrong)': 'ok. {h} h przy {r} dropów/h (z ostatnich 24 h; może być błędny)',
    'Games': 'Gry', 'AppID': 'AppID', 'Hours': 'Godziny', 'Status': 'Status', 'farming': 'farmiona', 'waiting': 'oczekuje', 'done': 'zakończona',
    'Account {id}': 'Konto {id}', 'Wait a minute before looking again.': 'Odczekaj minutę przed kolejnym sprawdzeniem.', 'Stored {n} new reading(s).': 'Zapisano nowych odczytów: {n}.', 'Nothing new.': 'Nic nowego.',
    'The history file had a damaged line; it was skipped.': 'W pliku historii była uszkodzona linia; pominięto ją.', 'Could not read the history.': 'Nie udało się odczytać historii.'
  };

  window.vsaCore.registerModule({
    id: 'farm-insights',
    translations: { pl: PL },
    render(container, api) {
      const el = api.el;
      const T = (k, v) => api.t(k, v);
      const fmt = (ms) => new Date(ms).toLocaleString(api.language(), { timeZone: api.timeZone() || undefined, dateStyle: 'short', timeStyle: 'short' });
      const shortDay = (ms, range) => new Date(ms).toLocaleString(api.language(), { timeZone: api.timeZone() || undefined, ...(range === '24h' ? { hour: '2-digit', minute: '2-digit' } : { day: '2-digit', month: '2-digit' }) });
      container.appendChild(el('p', 'hint', T('History of the card drops that VSA Core read from Steam. It shows observed changes in Steam\'s data, not cards in an inventory, and it does not control farming.')));
      const bar = el('div', 'mtools');
      const msg = el('p', 'note', '');
      const body = el('div', '');
      container.appendChild(bar); container.appendChild(msg); container.appendChild(body);
      let range = '7d'; let data = null; let busy = false;
      const say = (text, bad) => { msg.textContent = text || ''; msg.className = 'note' + (bad ? ' bad' : (text ? ' ok' : '')); };
      const button = (label, fn, primary) => { const b = el('button', primary ? 'primary' : null, label); b.type = 'button'; b.addEventListener('click', fn); return b; };
      const name = (a) => a.label || T('Account {id}', { id: a.accountId.slice(0, 4) });

      function drawBar() {
        bar.textContent = '';
        const sel = el('select'); sel.setAttribute('aria-label', T('7 days'));
        [['24h', T('24 hours')], ['7d', T('7 days')], ['30d', T('30 days')]].forEach(([v, l]) => { const o = el('option', null, l); o.value = v; sel.appendChild(o); });
        sel.value = range; sel.addEventListener('change', () => { range = sel.value; load(); });
        bar.appendChild(sel);
        bar.appendChild(button(T('Look now'), async () => {
          try { const r = await api.post('sample', {}); say(r.stored ? T('Stored {n} new reading(s).', { n: r.stored }) : T('Nothing new.')); await load(); } catch (e) { say(e.message, true); }
        }));
        bar.appendChild(button(T('Export JSON'), async () => { try { const o = await api.post('export', { range, format: 'json' }); api.download('farm-insights-' + range + '.json', o.text, 'application/json'); } catch (e) { say(e.message, true); } }));
        bar.appendChild(button(T('Export CSV'), async () => { try { const o = await api.post('export', { range, format: 'csv' }); api.download('farm-insights-' + range + '.csv', o.text, 'text/csv'); } catch (e) { say(e.message, true); } }));
      }

      async function load() {
        if (busy) return;
        busy = true;
        try { data = await api.post('report', { range }); draw(); } catch (e) { say(e.message || T('Could not read the history.'), true); } finally { busy = false; }
      }

      function kpi(parent, value, label) { const d = el('div'); d.appendChild(el('strong', null, value)); d.appendChild(el('span', null, label)); parent.appendChild(d); }

      function anomalyText(a) {
        switch (a.kind) {
          case 'stale': return T('No reading from VSA Core since {when} (farming is on).', { when: fmt(a.since) });
          case 'never-read': return T('VSA Core has not read the badges page yet (farming is on).');
          case 'errors': return T('{n} failed readings in a row since {when}: {error}', { n: a.count, when: fmt(a.since), error: a.error || '' });
          case 'jump': return T('Drops rose from {from} to {to} between two readings ({when}). New games or a changed reading can cause this.', { from: a.from, to: a.to, when: fmt(a.at) });
          case 'stalled': return T('Drops have stayed at {n} since {when}.', { n: a.drops, when: fmt(a.since) });
          default: return a.kind;
        }
      }

      function draw() {
        drawBar();
        body.textContent = '';
        if (data.needsGrant) { body.appendChild(el('p', 'note bad', T('This module was not granted farmRead. Add "grant": ["farmRead"] to its entry in config.json (or run: vsa-idle module enable farm-insights) and restart.'))); return; }
        if (data.damaged) body.appendChild(el('p', 'note', T('The history file had a damaged line; it was skipped.')));
        if (!data.hasData) { body.appendChild(el('p', 'note', T('No data yet. The first reading is stored a few seconds after start, then every {n} min when something changed.', { n: data.sampleMinutes }))); return; }

        const k = el('div', 'mkpi');
        kpi(k, data.totalNow === null ? T('unknown') : String(data.totalNow), T('Card drops left'));
        kpi(k, data.lastValidAt ? fmt(data.lastValidAt) : T('unknown'), T('Last valid reading'));
        kpi(k, String(data.accounts.length), T('Accounts'));
        body.appendChild(k);

        const labels = data.stamps.map((s) => shortDay(s, range));
        const series = [{ name: T('Total'), values: data.total }];
        if (data.series.length > 1 && data.series.length <= 3) data.series.forEach((s) => series.push({ name: s.label || T('Account {id}', { id: s.accountId.slice(0, 4) }), values: s.values }));
        api.lineChart(body, { labels, series, height: 220, unit: '', label: T('Card drops left') });
        body.appendChild(el('p', 'hint', T('Total is shown only where every account has a reading. A gap is a missing reading, never zero.')));

        const all = data.accounts.flatMap((a) => a.anomalies.map((x) => ({ a, x })));
        body.appendChild(el('h3', null, T('Attention')));
        if (!all.length) body.appendChild(el('p', 'note ok', T('Nothing unusual in the data.')));
        all.forEach(({ a, x }) => body.appendChild(el('p', 'note bad', name(a) + ': ' + anomalyText(x))));

        const wrap = el('div', 'mtable-wrap'); const table = el('table', 'mtable');
        const head = el('tr'); [T('Account'), T('Mode'), T('Drops left'), T('Change in range'), T('Parser'), T('State')].forEach((h, i) => head.appendChild(el('th', i === 2 || i === 3 ? 'num' : null, h)));
        table.appendChild(head);
        data.accounts.forEach((a) => {
          const tr = el('tr');
          tr.appendChild(el('td', null, name(a)));
          tr.appendChild(el('td', null, a.farming ? (a.mode || '') : T('farming is off')));
          tr.appendChild(el('td', 'num', a.dropsLeft === null ? T('unknown') : String(a.dropsLeft)));
          tr.appendChild(el('td', 'num', a.observedChange === null ? T('unknown') : (a.observedChange > 0 ? '+' : '') + a.observedChange));
          tr.appendChild(el('td', a.parser && a.parser.structureChangeSuspected ? 'bad' : null, a.parser ? (a.parser.structureChangeSuspected ? T('page may have changed') : T('understood') + (a.validShare !== null ? ' · ' + a.validShare + '%' : '')) : '–'));
          tr.appendChild(el('td', a.lastError ? 'bad' : null, a.lastError ? T('last reading failed') + ': ' + a.lastError : (a.lastCoreReadAt ? T('Last read at {when}', { when: fmt(a.lastCoreReadAt) }) : T('ok'))));
          table.appendChild(tr);
        });
        wrap.appendChild(table); body.appendChild(wrap);

        if (data.completion) {
          const c = data.completion;
          body.appendChild(el('p', 'hint', T('Completion: {done} of {n} accounts at zero drops, {left} still farming, {unknown} unknown (no valid reading). Games finished in range: {games}.', { done: c.done, n: c.accounts, left: c.stillFarming, unknown: c.unknown, games: c.gamesFinishedInRange })));
          if (data.hiddenStale) body.appendChild(el('p', 'hint', T('{n} account(s) hidden: their last valid reading is older than the freshness filter.', { n: data.hiddenStale })));
        }
        data.accounts.forEach((a) => {
          if (!a.errorHistory.length && !a.dropChanges.length) return;
          body.appendChild(el('h4', null, name(a)));
          a.errorHistory.slice(-5).forEach((r) => body.appendChild(el('p', 'note bad', T('{n} failed reading(s) {from} to {to}: {error}', { n: r.count, from: fmt(r.from), to: fmt(r.to), error: r.error }))));
          a.dropChanges.slice(-5).forEach((r) => body.appendChild(el('p', 'note', fmt(r.at) + ': ' + r.from + ' → ' + r.to)));
        });

        body.appendChild(el('h3', null, T('Games')));
        data.accounts.forEach((a) => {
          if (!a.games.length) return;
          body.appendChild(el('h4', null, name(a)));
          const w = el('div', 'mtable-wrap'); const t2 = el('table', 'mtable');
          const h = el('tr'); [T('AppID'), T('Drops left'), T('Hours'), T('Status')].forEach((x, i) => h.appendChild(el('th', i === 1 || i === 2 ? 'num' : null, x))); t2.appendChild(h);
          a.games.slice(0, 60).forEach((g) => {
            const tr = el('tr');
            tr.appendChild(el('td', null, String(g.appid)));
            tr.appendChild(el('td', 'num', String(g.dropsRemaining)));
            tr.appendChild(el('td', 'num', g.hours === null ? '–' : String(g.hours)));
            tr.appendChild(el('td', null, T(g.status) + (g.since ? ' · ' + fmt(g.since) : '')));
            t2.appendChild(tr);
          });
          w.appendChild(t2); body.appendChild(w);
        });
      }

      say(T('Loading.'));
      load().then(() => { if (data) say(''); });
      const timer = setInterval(() => { if (api.visible()) load(); }, 60000);
      api.onLanguageChange(() => { if (data) draw(); });
      container.addEventListener('vsa-gone', () => clearInterval(timer));
    }
  });
})();
