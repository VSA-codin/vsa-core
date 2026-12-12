/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
// View of the Account Diary page. Runs in the VSA Core panel page and talks only to the panel's own address. All text is set with textContent.
(function () {
  'use strict';

  const PL = {
    'Coverage: {pct}% of the range was observed; the rest is unknown, not offline.': 'Pokrycie: {pct}% zakresu było obserwowane; reszta jest nieznana, nie offline.',
    'Notes': 'Notatki', 'Add a note': 'Dodaj notatkę', 'Category': 'Kategoria', 'Note (up to 200 characters)': 'Notatka (do 200 znaków)', 'Remove': 'Usuń', 'Note saved.': 'Zapisano notatkę.',
    'login': 'logowanie', 'network': 'sieć', 'steam-outage': 'awaria Steam', 'host': 'host', 'maintenance': 'prace', 'Patterns': 'Wzorce',
    'Problems began most often around {hour}:00 UTC ({count} of {of}). This describes what was seen; it predicts nothing.': 'Problemy zaczynały się najczęściej około {hour}:00 UTC ({count} z {of}). To opis tego, co zaobserwowano; niczego nie przewiduje.',
    'A local diary of the status VSA Core reports for each account. Time when nobody was watching (VSA or this module was stopped) is shown as a gap and is never counted as offline.': 'Lokalny dziennik statusów, które VSA Core zgłasza dla każdego konta. Czas, w którym nikt nie obserwował (VSA lub ten moduł był wyłączony), jest pokazany jako przerwa i nigdy nie liczy się jako offline.',
    '24 hours': '24 godziny', '7 days': '7 dni', '30 days': '30 dni', '90 days': '90 dni', 'Show only problems': 'Pokaż tylko problemy', 'Export CSV': 'Eksportuj CSV', 'Loading.': 'Wczytywanie.',
    'This module was not granted accountStatusRead. Add "grant": ["accountStatusRead"] to its entry in config.json (or run: vsa-idle module enable account-diary) and restart.': 'Moduł nie ma uprawnienia accountStatusRead. Dodaj "grant": ["accountStatusRead"] we wpisie modułu w config.json (albo uruchom: vsa-idle module enable account-diary) i zrestartuj.',
    'Nothing recorded yet. The first status is stored a few seconds after start.': 'Nic jeszcze nie zapisano. Pierwszy status zapisuje się kilka sekund po starcie.',
    'online': 'online', 'problem': 'problem', 'other': 'inne', 'not reported': 'nie zgłoszone', 'not observed': 'bez obserwacji',
    'Account': 'Konto', 'Now': 'Teraz', 'Observed uptime': 'Uptime obserwowany', 'Disconnects': 'Rozłączenia', 'Longest problem': 'Najdłuższy problem', 'Observed time': 'Czas obserwacji', 'Not observed': 'Bez obserwacji',
    'since {when}': 'od {when}', 'unknown': 'brak danych', 'No problems in this range.': 'Brak problemów w tym zakresie.',
    'Gaps in observation: {n}': 'Przerwy w obserwacji: {n}', 'Recent events': 'Ostatnie zdarzenia', 'first look': 'pierwszy odczyt',
    'reconnecting': 'ponowne łączenie', 'blocked': 'zablokowane', 'needs-login': 'wymaga logowania', 'queued': 'w kolejce', 'connecting': 'łączenie', 'paused': 'wstrzymane', 'stopped': 'zatrzymane', 'absent': 'nie zgłoszone', 'unobserved': 'bez obserwacji',
    'Account {id}': 'Konto {id}', '{n} min': '{n} min', '{n} h {m} min': '{n} h {m} min'
  };

  window.vsaCore.registerModule({
    id: 'account-diary',
    translations: { pl: PL },
    render(container, api) {
      const el = api.el;
      const T = (k, v) => api.t(k, v);
      const fmt = (ms) => new Date(ms).toLocaleString(api.language(), { timeZone: api.timeZone() || undefined, dateStyle: 'short', timeStyle: 'short' });
      const dur = (ms) => (ms > 0 ? api.duration(ms) : '0');
      container.appendChild(el('p', 'hint', T('A local diary of the status VSA Core reports for each account. Time when nobody was watching (VSA or this module was stopped) is shown as a gap and is never counted as offline.')));
      const bar = el('div', 'mtools'); const msg = el('p', 'note', ''); const body = el('div', '');
      [bar, msg, body].forEach((n) => container.appendChild(n));
      let range = '7d'; let onlyProblems = false; let data = null; let busy = false;
      const name = (a) => a.label || T('Account {id}', { id: a.accountId.slice(0, 4) });
      const NS = 'http://www.w3.org/2000/svg';

      function drawBar() {
        bar.textContent = '';
        const sel = el('select'); [['24h', T('24 hours')], ['7d', T('7 days')], ['30d', T('30 days')], ['90d', T('90 days')]].forEach(([v, l]) => { const o = el('option', null, l); o.value = v; sel.appendChild(o); });
        sel.value = range; sel.addEventListener('change', () => { range = sel.value; load(); }); bar.appendChild(sel);
        const label = el('label', 'mtag'); const cb = el('input'); cb.type = 'checkbox'; cb.checked = onlyProblems;
        cb.addEventListener('change', () => { onlyProblems = cb.checked; draw(); });
        label.appendChild(cb); label.appendChild(document.createTextNode(' ' + T('Show only problems'))); bar.appendChild(label);
        const b = el('button', null, T('Export CSV')); b.type = 'button';
        b.addEventListener('click', async () => { try { const o = await api.post('export', { range }); api.download('account-diary-' + range + '.csv', o.text, 'text/csv'); } catch (e) { msg.textContent = e.message; msg.className = 'note bad'; } });
        bar.appendChild(b);
      }

      async function load() {
        if (busy) return; busy = true;
        try { data = await api.post('report', { range }); draw(); } catch (e) { msg.textContent = e.message; msg.className = 'note bad'; } finally { busy = false; }
      }

      function timeline(parent, a) {
        const span = data.to - data.from || 1;
        const svg = document.createElementNS(NS, 'svg');
        svg.setAttribute('viewBox', '0 0 1000 34'); svg.setAttribute('class', 'mtl'); svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('role', 'img');
        svg.setAttribute('aria-label', name(a));
        a.segments.forEach((s) => {
          const r = document.createElementNS(NS, 'rect');
          r.setAttribute('x', String(((s.from - data.from) / span) * 1000)); r.setAttribute('y', '2');
          r.setAttribute('width', String(Math.max(1.5, ((s.to - s.from) / span) * 1000))); r.setAttribute('height', '30');
          r.setAttribute('class', s.cls);
          const title = document.createElementNS(NS, 'title'); title.textContent = T(s.status) + ' · ' + fmt(s.from) + ' → ' + fmt(s.to);
          r.appendChild(title); svg.appendChild(r);
        });
        parent.appendChild(svg);
      }

      function kpi(parent, value, label) { const d = el('div'); d.appendChild(el('strong', null, value)); d.appendChild(el('span', null, label)); parent.appendChild(d); }

      function draw() {
        drawBar(); body.textContent = ''; msg.textContent = '';
        if (data.needsGrant) { body.appendChild(el('p', 'note bad', T('This module was not granted accountStatusRead. Add "grant": ["accountStatusRead"] to its entry in config.json (or run: vsa-idle module enable account-diary) and restart.'))); return; }
        if (!data.accounts.length) { body.appendChild(el('p', 'note', T('Nothing recorded yet. The first status is stored a few seconds after start.'))); return; }
        const key = el('div', 'mkey'); [['', T('online')], ['problem', T('problem')], ['neutral', T('other')], ['absent', T('not reported')], ['unobserved', T('not observed')]].forEach(([c, l]) => key.appendChild(el('span', c, l)));
        body.appendChild(key);
        if (data.gaps.length) body.appendChild(el('p', 'hint', T('Gaps in observation: {n}', { n: data.gaps.length })));
        const shown = data.accounts.filter((a) => !onlyProblems || a.disconnects > 0 || a.totals.problemMs > 0);
        if (onlyProblems && !shown.length) body.appendChild(el('p', 'note ok', T('No problems in this range.')));
        shown.forEach((a) => {
          const card = el('article', 'lane full');
          const head = el('header', 'lane-head'); head.appendChild(el('h3', null, name(a))); card.appendChild(head);
          timeline(card, a);
          const k = el('div', 'mkpi');
          kpi(k, T(a.current || 'unknown') + (a.currentSince ? ' · ' + T('since {when}', { when: fmt(a.currentSince) }) : ''), T('Now'));
          kpi(k, a.uptimePct === null ? T('unknown') : a.uptimePct + '%', T('Observed uptime'));
          kpi(k, String(a.disconnects), T('Disconnects'));
          kpi(k, dur(a.longestProblemMs), T('Longest problem'));
          kpi(k, dur(a.totals.observedMs), T('Observed time'));
          kpi(k, dur(a.totals.unobservedMs), T('Not observed'));
          card.appendChild(k);
          if (a.coveragePct !== null && a.coveragePct !== undefined) card.appendChild(el('p', 'hint', T('Coverage: {pct}% of the range was observed; the rest is unknown, not offline.', { pct: a.coveragePct })));
          (data.patterns || []).filter((p) => p.accountId === a.accountId).forEach((p) => card.appendChild(el('p', 'note', T('Problems began most often around {hour}:00 UTC ({count} of {of}). This describes what was seen; it predicts nothing.', { hour: p.hour, count: p.count, of: p.of }))));
          card.appendChild(el('h4', null, T('Notes')));
          (a.notes || []).slice().reverse().forEach((n) => {
            const r = el('div', 'mtools');
            r.appendChild(el('span', null, fmt(n.at) + ' · ' + T(n.category) + ' · ' + n.text));
            const rm = el('button', null, T('Remove')); rm.type = 'button';
            rm.addEventListener('click', async () => { try { await api.post('note-remove', { id: n.id }); await load(); } catch (e) { msg.textContent = e.message; msg.className = 'note bad'; } });
            r.appendChild(rm); card.appendChild(r);
          });
          const form = el('div', 'mrow');
          const cat = el('select'); (data.categories || []).forEach((c) => { const o = el('option', null, T(c)); o.value = c; cat.appendChild(o); });
          const txt = el('input'); txt.type = 'text'; txt.maxLength = 200;
          const l1 = el('label', null, T('Category')); l1.appendChild(cat); const l2 = el('label', null, T('Note (up to 200 characters)')); l2.appendChild(txt);
          form.appendChild(l1); form.appendChild(l2);
          const add = el('button', 'primary', T('Add a note')); add.type = 'button';
          add.addEventListener('click', async () => { try { await api.post('note', { accountId: a.accountId, category: cat.value, text: txt.value }); await load(); msg.textContent = T('Note saved.'); msg.className = 'note ok'; } catch (e) { msg.textContent = e.message; msg.className = 'note bad'; } });
          card.appendChild(form); card.appendChild(add);
          if (a.events.length) {
            card.appendChild(el('h4', null, T('Recent events')));
            const w = el('div', 'mtable-wrap'); const t = el('table', 'mtable');
            a.events.slice().reverse().slice(0, 12).forEach((e) => { const tr = el('tr'); tr.appendChild(el('td', null, fmt(e.t))); tr.appendChild(el('td', null, T(e.status) + (e.resumed ? ' (' + T('first look') + ')' : ''))); t.appendChild(tr); });
            w.appendChild(t); card.appendChild(w);
          }
          body.appendChild(card);
        });
      }

      msg.textContent = T('Loading.');
      load();
      const timer = setInterval(() => { if (api.visible()) load(); }, 30000);
      api.onLanguageChange(() => { if (data) draw(); });
      container.addEventListener('vsa-gone', () => clearInterval(timer));
    }
  });
})();
