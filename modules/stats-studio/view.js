/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
// View of the Stats Studio page. Runs in the VSA Core panel page and talks only to the panel's own address. All text is set with textContent.
(function () {
  'use strict';

  const PL = {
    'Dashboards and reports': 'Pulpity i raporty', 'Dashboard name': 'Nazwa pulpitu', 'Widget': 'Widżet', 'Measurement': 'Pomiar', 'Days': 'Dni', 'Goal (hours)': 'Cel (godziny)', 'Add widget': 'Dodaj widżet',
    'Save dashboard': 'Zapisz pulpit', 'Show': 'Pokaż', 'Delete': 'Usuń', 'Saved.': 'Zapisano.', 'No dashboards yet.': 'Brak pulpitów.', 'Widgets in this dashboard: {n}': 'Widżety w tym pulpicie: {n}',
    'total': 'suma', 'daily': 'dziennie', 'weekday': 'dzień tygodnia', 'accounts': 'konta', 'goal': 'cel',
    'Last complete week': 'Ostatni pełny tydzień', 'Last complete month': 'Ostatni pełny miesiąc', 'No complete period in the last 90 days.': 'Brak pełnego okresu w ostatnich 90 dniach.',
    'Report for sharing': 'Raport do udostępnienia', 'Download report': 'Pobierz raport', 'Template': 'Szablon', 'Unit: {unit}. Source: {source}. Days: {zone}. Limits: {limits}': 'Jednostka: {unit}. Źródło: {source}. Dni: {zone}. Ograniczenia: {limits}',
    '{label}: {value} ({measured} of {days} days measured)': '{label}: {value} (zmierzone dni: {measured} z {days})', 'Goal {pct}% ({actual} of {target} h). {note}': 'Cel {pct}% ({actual} z {target} h). {note}',
    'Reports over the counters VSA Core keeps on this machine. Game minutes add up the minutes of every game: two games for ten minutes are twenty game minutes. This is not Steam playtime.': 'Raporty z liczników, które VSA Core prowadzi na tej maszynie. Minuty gier sumują minuty każdej gry: dwie gry przez dziesięć minut to dwadzieścia minut gier. To nie jest czas gry ze Steam.',
    'Range': 'Zakres', '{n} days': '{n} dni', 'Compare with the previous period': 'Porównaj z poprzednim okresem', 'none': 'brak', 'day': 'dzień do dnia', 'week': 'tydzień do tygodnia', 'month': 'miesiąc do miesiąca',
    'Online minutes': 'Minuty online', 'Game minutes': 'Minuty gier', 'Average per measured day': 'Średnia na dzień z pomiarem', 'Online (min)': 'Online (min)', 'Games (game min)': 'Gry (min gier)',
    'Daily chart': 'Wykres dzienny', 'Series': 'Seria', 'Both': 'Obie',
    '{n} of {m} days have no measurement (VSA was off or the panel was not running). They are not counted as zero.': '{n} z {m} dni nie ma pomiaru (VSA był wyłączony albo panel nie działał). Nie są liczone jako zero.',
    'Accounts': 'Konta', 'Account': 'Konto', 'Click a column to sort.': 'Kliknij kolumnę, aby posortować.', 'No account has counters in this range.': 'Żadne konto nie ma liczników w tym zakresie.',
    'Average per weekday': 'Średnio w dniu tygodnia', 'Sun': 'Nd', 'Mon': 'Pn', 'Tue': 'Wt', 'Wed': 'Śr', 'Thu': 'Cz', 'Fri': 'Pt', 'Sat': 'So',
    'Time of day is not recorded: VSA Core keeps whole days only.': 'Pora dnia nie jest zapisywana: VSA Core przechowuje tylko całe dni.',
    'Comparison': 'Porównanie', 'This period': 'Ten okres', 'Previous period': 'Poprzedni okres', 'Change': 'Zmiana', 'Not enough history for this comparison yet.': 'Za mało historii dla tego porównania.',
    'Measured days differ between the periods ({a} and {b}); compare the per-day values.': 'Liczba dni z pomiarem różni się między okresami ({a} i {b}); porównuj wartości na dzień.',
    'Per measured day': 'Na dzień z pomiarem', 'Export CSV': 'Eksportuj CSV', 'Export JSON': 'Eksportuj JSON', 'Loading.': 'Wczytywanie.', 'No measurements yet.': 'Brak pomiarów.',
    'no data': 'brak danych', 'The panel statistics are off: turn the web panel on to collect counters.': 'Statystyki panelu są wyłączone: włącz panel WWW, aby zbierać liczniki.'
  };
  const WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  window.vsaCore.registerModule({
    id: 'stats-studio',
    translations: { pl: PL },
    render(container, api) {
      const el = api.el;
      const T = (k, v) => api.t(k, v);
      container.appendChild(el('p', 'hint', T('Reports over the counters VSA Core keeps on this machine. Game minutes add up the minutes of every game: two games for ten minutes are twenty game minutes. This is not Steam playtime.')));
      const bar = el('div', 'mtools');
      const msg = el('p', 'note', '');
      const body = el('div', '');
      [bar, msg, body].forEach((n) => container.appendChild(n));
      let days = 14; let compare = ''; let series = 'both'; let sortKey = 'gameMinutes'; let sortDir = -1; let data = null;
      const button = (label, fn, primary) => { const b = el('button', primary ? 'primary' : null, label); b.type = 'button'; b.addEventListener('click', fn); return b; };
      const hours = (m) => (m === null || m === undefined ? T('no data') : (m >= 120 ? (m / 60).toFixed(1) + ' h' : m + ' min'));
      const pct = (c) => (c.abs === null ? T('no data') : (c.abs > 0 ? '+' : '') + c.abs + ' min' + (c.pct === null ? '' : ' (' + (c.abs > 0 ? '+' : '') + c.pct + '%)'));
      const dayLabel = (d) => d.slice(5).replace('-', '/');

      function drawBar() {
        bar.textContent = '';
        const seg = el('div', 'seg-control small'); seg.setAttribute('role', 'radiogroup'); seg.setAttribute('aria-label', T('Range'));
        [7, 14, 30, 90].forEach((n) => {
          const label = el('label'); const input = el('input'); input.type = 'radio'; input.name = 'ss-range'; input.checked = n === days;
          input.addEventListener('change', () => { days = n; load(); });
          label.appendChild(input); label.appendChild(el('span', null, T('{n} days', { n }))); seg.appendChild(label);
        });
        bar.appendChild(seg);
        const cmp = el('select'); cmp.setAttribute('aria-label', T('Compare with the previous period'));
        [['', T('none')], ['day', T('day')], ['week', T('week')], ['month', T('month')]].forEach(([v, l]) => { const o = el('option', null, v ? T('Compare with the previous period') + ': ' + l : T('Compare with the previous period') + ': ' + l); o.value = v; cmp.appendChild(o); });
        cmp.value = compare; cmp.addEventListener('change', () => { compare = cmp.value; load(); });
        bar.appendChild(cmp);
        bar.appendChild(button(T('Export CSV'), () => exportAs('csv')));
        bar.appendChild(button(T('Export JSON'), () => exportAs('json')));
      }

      async function exportAs(format) {
        try {
          const out = await api.post('export', { days, compare: compare || undefined, format, timeZone: api.timeZone() || 'UTC' });
          api.download('vsa-stats-' + days + 'd.' + format, out.text, format === 'csv' ? 'text/csv' : 'application/json');
        } catch (e) { msg.textContent = e.message; msg.className = 'note bad'; }
      }

      async function load() {
        msg.textContent = ''; msg.className = 'note';
        try { data = await api.post('report', { days, compare: compare || undefined }); draw(); } catch (e) { drawBar(); body.textContent = ''; msg.textContent = e.message; msg.className = 'note bad'; }
      }

      function kpi(parent, value, label) { const d = el('div'); d.appendChild(el('strong', null, value)); d.appendChild(el('span', null, label)); parent.appendChild(d); }

      function draw() {
        drawBar();
        body.textContent = '';
        const w = data.window;
        if (!w.measuredDays) { body.appendChild(el('p', 'note', T('No measurements yet.'))); return; }
        const k = el('div', 'mkpi');
        kpi(k, hours(w.onlineMinutes), T('Online minutes'));
        kpi(k, hours(w.gameMinutes), T('Game minutes'));
        kpi(k, hours(w.avgOnlinePerMeasuredDay) + ' / ' + hours(w.avgGamePerMeasuredDay), T('Average per measured day'));
        body.appendChild(k);
        if (w.missingDays > 0) body.appendChild(el('p', 'note', T('{n} of {m} days have no measurement (VSA was off or the panel was not running). They are not counted as zero.', { n: w.missingDays, m: w.days })));

        body.appendChild(el('h3', null, T('Daily chart')));
        const pick = el('select'); pick.setAttribute('aria-label', T('Series'));
        [['both', T('Both')], ['online', T('Online (min)')], ['games', T('Games (game min)')]].forEach(([v, l]) => { const o = el('option', null, l); o.value = v; pick.appendChild(o); });
        pick.value = series; pick.addEventListener('change', () => { series = pick.value; draw(); });
        body.appendChild(pick);
        const labels = data.days.map((d) => dayLabel(d.day));
        const s = [];
        if (series !== 'games') s.push({ name: T('Online (min)'), values: data.days.map((d) => (d.measured ? d.onlineMinutes : null)) });
        if (series !== 'online') s.push({ name: T('Games (game min)'), values: data.days.map((d) => (d.measured ? d.gameMinutes : null)) });
        api.barChart(body, { labels, series: s, height: 200, unit: 'min', label: T('Daily chart') });

        if (data.comparison) {
          body.appendChild(el('h3', null, T('Comparison')));
          const c = data.comparison;
          if (!c.available) body.appendChild(el('p', 'note', T('Not enough history for this comparison yet.')));
          else {
            const wrap = el('div', 'mtable-wrap'); const t = el('table', 'mtable');
            const head = el('tr'); ['', T('This period'), T('Previous period'), T('Change')].forEach((h) => head.appendChild(el('th', null, h))); t.appendChild(head);
            const row = (label, a, b, ch) => { const tr = el('tr'); tr.appendChild(el('td', null, label)); tr.appendChild(el('td', null, hours(a))); tr.appendChild(el('td', null, hours(b))); tr.appendChild(el('td', null, pct(ch))); t.appendChild(tr); };
            row(T('Online minutes'), c.current.onlineMinutes, c.previous.onlineMinutes, c.online);
            row(T('Game minutes'), c.current.gameMinutes, c.previous.gameMinutes, c.games);
            row(T('Online minutes') + ' · ' + T('Per measured day'), c.current.avgOnlinePerMeasuredDay, c.previous.avgOnlinePerMeasuredDay, c.onlinePerDay);
            row(T('Game minutes') + ' · ' + T('Per measured day'), c.current.avgGamePerMeasuredDay, c.previous.avgGamePerMeasuredDay, c.gamesPerDay);
            wrap.appendChild(t); body.appendChild(wrap);
            if (!c.comparable) body.appendChild(el('p', 'hint', T('Measured days differ between the periods ({a} and {b}); compare the per-day values.', { a: c.current.measuredDays, b: c.previous.measuredDays })));
          }
        }

        body.appendChild(el('h3', null, T('Accounts')));
        if (!data.accounts.length) body.appendChild(el('p', 'note', T('No account has counters in this range.')));
        else {
          const wrap = el('div', 'mtable-wrap'); const t = el('table', 'mtable');
          const head = el('tr');
          [['account', T('Account')], ['onlineMinutes', T('Online minutes')], ['gameMinutes', T('Game minutes')]].forEach(([key, label]) => {
            const th = el('th', key === 'account' ? null : 'num'); const b = el('button', null, label + (sortKey === key ? (sortDir < 0 ? ' ↓' : ' ↑') : '')); b.type = 'button';
            b.addEventListener('click', () => { if (sortKey === key) sortDir = -sortDir; else { sortKey = key; sortDir = key === 'account' ? 1 : -1; } draw(); });
            th.appendChild(b); head.appendChild(th);
          });
          t.appendChild(head);
          data.accounts.slice().sort((a, b) => (sortKey === 'account' ? String(a.account).localeCompare(String(b.account)) * sortDir : (a[sortKey] - b[sortKey]) * sortDir)).forEach((a) => {
            const tr = el('tr'); tr.appendChild(el('td', null, a.account)); tr.appendChild(el('td', 'num', hours(a.onlineMinutes))); tr.appendChild(el('td', 'num', hours(a.gameMinutes))); t.appendChild(tr);
          });
          wrap.appendChild(t); body.appendChild(wrap);
          body.appendChild(el('p', 'hint', T('Click a column to sort.')));
        }

        body.appendChild(el('h3', null, T('Average per weekday')));
        api.barChart(body, { labels: WEEK.map((d) => T(d)), series: [{ name: T('Online (min)'), values: data.weekdays.map((x) => x.avgOnline) }, { name: T('Games (game min)'), values: data.weekdays.map((x) => x.avgGames) }], height: 160, unit: 'min', label: T('Average per weekday') });
        body.appendChild(el('p', 'hint', T('Time of day is not recorded: VSA Core keeps whole days only.')));
      }

      // ---- dashboards, goals, period reports, shareable text (spec 23.2) ----
      const studioBox = el('div', ''); container.appendChild(studioBox);
      async function drawStudio() {
        studioBox.textContent = '';
        studioBox.appendChild(el('h3', null, T('Dashboards and reports')));
        let cat; let list;
        try { [cat, list] = await Promise.all([api.post('measurements', {}), api.post('dashboards', {})]); } catch (e) { studioBox.appendChild(el('p', 'note bad', e.message)); return; }
        const labelled = (text, input) => { const l = el('label', null, text); l.appendChild(input); return l; };
        const sel = (values, text) => { const x = el('select'); values.forEach((v) => { const o = el('option', null, text ? text(v) : String(v)); o.value = String(v); x.appendChild(o); }); return x; };
        const out = el('div', '');
        const widgets = [];
        const row = el('div', 'mrow');
        const name = el('input'); name.type = 'text'; name.maxLength = 40;
        const type = sel(cat.widgets, (v) => T(v)); const measure = sel(Object.keys(cat.measurements), (v) => cat.measurements[v].label); const range = sel(cat.ranges);
        const target = el('input'); target.type = 'text'; target.inputMode = 'decimal'; target.maxLength = 6;
        [[T('Dashboard name'), name], [T('Widget'), type], [T('Measurement'), measure], [T('Days'), range], [T('Goal (hours)'), target]].forEach(([l, i]) => row.appendChild(labelled(l, i)));
        studioBox.appendChild(row);
        const count = el('p', 'hint', T('Widgets in this dashboard: {n}', { n: 0 }));
        const tools = el('div', 'mtools');
        tools.appendChild(button(T('Add widget'), () => {
          const w = { type: type.value, measure: measure.value, days: Number(range.value) };
          if (w.type === 'goal') w.targetHours = Number(target.value.replace(',', '.'));
          widgets.push(w); count.textContent = T('Widgets in this dashboard: {n}', { n: widgets.length });
        }));
        tools.appendChild(button(T('Save dashboard'), async () => { try { await api.post('dashboard', { dashboard: { name: name.value, widgets } }); out.textContent = T('Saved.'); await drawStudio(); } catch (e) { out.textContent = e.message; } }, true));
        studioBox.appendChild(tools); studioBox.appendChild(count);
        if (!list.dashboards.length) studioBox.appendChild(el('p', 'note', T('No dashboards yet.')));
        list.dashboards.forEach((d) => {
          const r = el('div', 'mtools'); r.appendChild(el('strong', null, d.name));
          r.appendChild(button(T('Show'), async () => {
            out.textContent = '';
            try {
              const res = await api.post('dashboard/render', { id: d.id });
              res.widgets.forEach((w) => {
                const line = w.type === 'goal' ? T('Goal {pct}% ({actual} of {target} h). {note}', { pct: w.percent, actual: w.actualHours, target: w.targetHours, note: w.note || '' })
                  : (w.type === 'total' ? T('{label}: {value} ({measured} of {days} days measured)', { label: w.info.label, value: w.value, measured: w.measuredDays, days: w.days })
                    : T(w.type) + ': ' + w.info.label + ' (' + w.days + ')' + (w.rows ? ' ' + w.rows.map((x) => x.account + ' ' + x.value + ' (' + x.sharePercent + '%)').join(', ') : ''));
                out.appendChild(el('p', 'note', line));
                out.appendChild(el('p', 'hint', T('Unit: {unit}. Source: {source}. Days: {zone}. Limits: {limits}', { unit: w.info.unit, source: w.info.source, zone: w.info.timeZone, limits: w.info.limits })));
              });
            } catch (e) { out.textContent = e.message; }
          }));
          r.appendChild(button(T('Delete'), async () => { try { await api.post('dashboard/delete', { id: d.id }); await drawStudio(); } catch (e) { out.textContent = e.message; } }));
          studioBox.appendChild(r);
        });
        ['week', 'month'].forEach((kind) => studioBox.appendChild(button(T(kind === 'week' ? 'Last complete week' : 'Last complete month'), async () => {
          out.textContent = '';
          try {
            const r = await api.post('period-report', { kind });
            if (!r.available) { out.appendChild(el('p', 'note', T('No complete period in the last 90 days.'))); return; }
            out.appendChild(el('p', 'note', r.period.from + ' – ' + r.period.to + ': ' + T('Online minutes') + ' ' + r.period.online.value + ', ' + T('Game minutes') + ' ' + r.period.games.value + (r.previous ? ' (prev. ' + r.previous.online.value + ' / ' + r.previous.games.value + ')' : '')));
            out.appendChild(el('p', 'hint', r.note));
          } catch (e) { out.textContent = e.message; }
        })));
        studioBox.appendChild(el('h4', null, T('Report for sharing')));
        const tpl = sel(cat.templates.map((t) => t.id), (id) => cat.templates.find((t) => t.id === id).label);
        const sr = el('div', 'mrow'); sr.appendChild(labelled(T('Template'), tpl)); studioBox.appendChild(sr);
        studioBox.appendChild(button(T('Download report'), async () => { try { const r = await api.post('shareable', { template: tpl.value, days }); api.download('vsa-report.md', r.text, 'text/markdown'); } catch (e) { out.textContent = e.message; } }));
        studioBox.appendChild(out);
      }
      drawStudio();

      msg.textContent = T('Loading.');
      load().then(() => { if (data) msg.textContent = ''; });
    }
  });
})();
