/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
// View of the Farm Intelligence page. Runs in the VSA Core panel page and talks only to the panel's own address. All text is set with textContent.
(function () {
  'use strict';

  const PL = {
    'One page over what VSA Core measured about farming, account status and this machine. It only looks: it cannot change farming, an account or a setting.': 'Jedna strona z tym, co VSA Core zmierzył o farmieniu, stanie kont i tej maszynie. Tylko patrzy: nie zmienia farmienia, kont ani ustawień.',
    '7 days': '7 dni', '30 days': '30 dni', '90 days': '90 dni', 'Look now': 'Sprawdź teraz', 'Export CSV (series)': 'Eksportuj CSV (serie)', 'Export CSV (accounts)': 'Eksportuj CSV (konta)', 'Export JSON': 'Eksportuj JSON',
    'Group (empty = all accounts)': 'Grupa (puste = wszystkie konta)', 'Group report': 'Raport grupy', 'Account report': 'Raport konta',
    'Reliability of this view': 'Wiarygodność tego widoku', 'ok': 'ok', 'partial': 'częściowa', 'stale': 'nieaktualna', 'no-data': 'brak danych',
    'Last look {n} min ago': 'Ostatni odczyt {n} min temu', 'Observed {pct}% of the range': 'Obserwowano {pct}% zakresu', 'Not observed (this page was not running): {list}': 'Nieobserwowane (strona nie działała): {list}',
    'Card drops left (total)': 'Pozostałe dropy kart (suma)', 'Valid readings (%)': 'Poprawne odczyty (%)', 'Problem events': 'Zdarzenia problemowe', 'Host memory used (%)': 'Pamięć hosta użyta (%)', 'Host load': 'Obciążenie hosta',
    'Gaps are missing data, never zero.': 'Przerwy to brak danych, nigdy zero.',
    'Accounts': 'Konta', 'Account': 'Konto', 'Drops left': 'Dropy', 'Valid / failed readings': 'Poprawne / nieudane odczyty', 'Observed decrease': 'Zaobserwowany spadek', 'Reliability': 'Wiarygodność', 'Status': 'Status',
    'good': 'dobra', 'failing': 'błędy', 'unknown': 'brak danych', 'Games': 'Gry', 'Game': 'Gra', 'Accounts with it': 'Konta z grą', 'Remaining': 'Pozostało', 'Left the list': 'Zniknęło z listy',
    'Trouble and host load': 'Problemy a obciążenie hosta', 'Events {n}, with a host sample nearby {m}. At the time of events the host was busy {a}% of the time; overall {b}% of samples.': 'Zdarzeń {n}, z próbką hosta w pobliżu {m}. W chwili zdarzeń host był obciążony w {a}% przypadków; ogółem w {b}% próbek.',
    'Total drops left is shown only when every account has a valid reading.': 'Suma dropów jest pokazana tylko wtedy, gdy każde konto ma poprawny odczyt.',
    'Nothing yet.': 'Jeszcze nic.', 'Working.': 'Pracuję.', 'Stored {n} new record(s).': 'Zapisano nowych rekordów: {n}.', 'Wait a minute before looking again.': 'Odczekaj minutę przed kolejnym sprawdzeniem.',
    'not granted': 'brak uprawnienia', 'Access: farm {f}, status {s}, host {r}.': 'Dostęp: farmienie {f}, status {s}, host {r}.'
  };

  window.vsaCore.registerModule({
    id: 'farm-intelligence',
    translations: { pl: PL },
    render(container, api) {
      const el = api.el; const T = (k, v) => api.t(k, v);
      container.appendChild(el('p', 'hint', T('One page over what VSA Core measured about farming, account status and this machine. It only looks: it cannot change farming, an account or a setting.')));
      const bar = el('div', 'mtools'); const msg = el('p', 'note', ''); const body = el('div', '');
      [bar, msg, body].forEach((n) => container.appendChild(n));
      let range = '7d'; let group = [];
      const say = (t, bad) => { msg.textContent = t || ''; msg.className = 'note' + (bad ? ' bad' : (t ? ' ok' : '')); };
      const btn = (label, fn) => { const b = el('button', null, label); b.type = 'button'; b.addEventListener('click', async () => { try { await fn(); } catch (e) { say(e.message, true); } }); return b; };
      const when = (t) => (t ? new Date(t).toISOString().slice(0, 16).replace('T', ' ') : '-');
      const q = () => Object.assign({ range }, group.length ? { accounts: group } : {});

      async function draw() {
        const o = await api.post('overview', q()); const st = await api.get('state');
        bar.textContent = '';
        const sel = el('select'); [['7d', T('7 days')], ['30d', T('30 days')], ['90d', T('90 days')]].forEach(([v, l]) => { const op = el('option', null, l); op.value = v; sel.appendChild(op); }); sel.value = range;
        sel.addEventListener('change', () => { range = sel.value; draw().catch((e) => say(e.message, true)); }); bar.appendChild(sel);
        bar.appendChild(btn(T('Look now'), async () => { try { const r = await api.post('sample', {}); say(T('Stored {n} new record(s).', { n: r.stored })); await draw(); } catch (e) { say(e.status === 429 ? T('Wait a minute before looking again.') : e.message, true); } }));
        bar.appendChild(btn(T('Export CSV (series)'), async () => { const r = await api.post('export', Object.assign(q(), { format: 'csv', what: 'series' })); api.download('farm-intelligence-series-' + range + '.csv', r.text, 'text/csv'); }));
        bar.appendChild(btn(T('Export CSV (accounts)'), async () => { const r = await api.post('export', Object.assign(q(), { format: 'csv', what: 'accounts' })); api.download('farm-intelligence-accounts-' + range + '.csv', r.text, 'text/csv'); }));
        bar.appendChild(btn(T('Export JSON'), async () => { const r = await api.post('export', Object.assign(q(), { format: 'json' })); api.download('farm-intelligence-' + range + '.json', r.text, 'application/json'); }));
        body.textContent = '';
        body.appendChild(el('p', 'hint', o.origin));
        body.appendChild(el('p', 'hint', T('Access: farm {f}, status {s}, host {r}.', { f: st.grants.farm === 'not-granted' ? T('not granted') : st.grants.farm, s: st.grants.status === 'not-granted' ? T('not granted') : st.grants.status, r: st.grants.resource === 'not-granted' ? T('not granted') : st.grants.resource })));
        const rel = o.reliability;
        body.appendChild(el('h3', null, T('Reliability of this view') + ': ' + T(rel.level)));
        if (rel.ageMinutes !== null) body.appendChild(el('p', null, T('Last look {n} min ago', { n: rel.ageMinutes })));
        if (o.observation.coveragePct !== null) body.appendChild(el('p', null, T('Observed {pct}% of the range', { pct: o.observation.coveragePct })));
        if (o.observation.gaps.length) body.appendChild(el('p', 'hint', T('Not observed (this page was not running): {list}', { list: o.observation.gaps.slice(-6).map((g) => when(g.from) + ' - ' + when(g.to)).join('; ') })));
        rel.reasons.forEach((r) => body.appendChild(el('p', 'hint', r)));
        if (!o.hasData) { body.appendChild(el('p', null, T('Nothing yet.'))); return; }

        const labels = o.series.map((b) => new Date(b.to).toISOString().slice(5, 10));
        body.appendChild(el('p', 'hint', T('Gaps are missing data, never zero.')));
        const chart = (name, key, unit) => { if (o.series.some((b) => b[key] !== null)) api.lineChart(body, { labels, series: [{ name, values: o.series.map((b) => b[key]) }], height: 160, unit, label: name }); };
        chart(T('Card drops left (total)'), 'dropsLeftTotal', ''); chart(T('Valid readings (%)'), 'validReadPct', '%'); chart(T('Problem events'), 'problems', ''); chart(T('Host memory used (%)'), 'memUsedPct', '%'); chart(T('Host load'), 'load1', '');
        body.appendChild(el('p', 'hint', o.totals.dropsLeft === null ? T('Total drops left is shown only when every account has a valid reading.') : (T('Card drops left (total)') + ': ' + o.totals.dropsLeft)));
        body.appendChild(el('p', 'hint', o.totals.observedDecreaseNote));

        body.appendChild(el('h3', null, T('Accounts')));
        const pick = new Set(group);
        o.accounts.forEach((a) => {
          const row = el('p', null, ''); const cb = el('input'); cb.type = 'checkbox'; cb.checked = pick.has(a.accountId); cb.title = T('Group (empty = all accounts)');
          cb.addEventListener('change', () => { if (cb.checked) pick.add(a.accountId); else pick.delete(a.accountId); group = [...pick]; });
          row.appendChild(cb);
          row.appendChild(el('span', null, ' ' + (a.label || a.accountId) + ' | ' + T('Drops left') + ': ' + (a.dropsLeft === null ? T('unknown') : a.dropsLeft) + ' | ' + T('Valid / failed readings') + ': ' + a.readings.valid + ' / ' + a.readings.failed + ' | ' + T('Observed decrease') + ': ' + a.observedDecrease + ' | ' + T('Reliability') + ': ' + T(a.reliability) + (a.status ? ' | ' + T('Status') + ': ' + a.status : '') + ' '));
          row.appendChild(btn(T('Account report'), async () => { const r = await api.post('report', Object.assign(q(), { kind: 'account', id: a.accountId, format: 'json' })); api.download('farm-account-' + a.accountId.slice(0, 6) + '-' + range + '.json', r.text, 'application/json'); }));
          body.appendChild(row);
          a.errors.forEach((e) => body.appendChild(el('p', 'hint', '    ' + e.count + ' x ' + e.text)));
        });
        body.appendChild(btn(T('Group report'), async () => { const r = await api.post('report', Object.assign(q(), { kind: 'group', accounts: group, format: 'json' })); api.download('farm-group-' + range + '.json', r.text, 'application/json'); }));

        if (o.games.length) {
          body.appendChild(el('h3', null, T('Games')));
          o.games.slice(0, 40).forEach((g) => body.appendChild(el('p', null, 'AppID ' + g.appid + ' | ' + T('Accounts with it') + ': ' + g.accounts + ' | ' + T('Remaining') + ': ' + g.dropsRemaining + (g.unknown ? ' (+' + g.unknown + ' ?)' : '') + ' | ' + T('Observed decrease') + ': ' + g.observedDecrease + ' | ' + T('Left the list') + ': ' + g.leftList)));
        }
        const c = o.correlation;
        body.appendChild(el('h3', null, T('Trouble and host load')));
        body.appendChild(el('p', 'hint', c.enough ? T('Events {n}, with a host sample nearby {m}. At the time of events the host was busy {a}% of the time; overall {b}% of samples.', { n: c.events, m: c.withSample, a: c.highAtEventPct, b: c.highShareOfSamplesPct }) : c.note));
        if (c.enough) body.appendChild(el('p', 'hint', c.note));
      }
      draw().catch((e) => say(e.message, true));
    }
  });
})();
