/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
// View of the Resource History page. Runs in the VSA Core panel page and talks only to the panel's own address. All text is set with textContent.
(function () {
  'use strict';

  const PL = {
    'History of the machine that runs VSA Core: memory, CPU, load and uptime of the whole host. It does not show how much VSA Core itself uses.': 'Historia maszyny, na której działa VSA Core: pamięć, CPU, obciążenie i uptime całego hosta. Nie pokazuje, ile zużywa sam VSA Core.',
    '1 hour': '1 godzina', '24 hours': '24 godziny', '7 days': '7 dni', '30 days': '30 dni', 'Loading.': 'Wczytywanie.',
    'Memory used': 'Pamięć zajęta', 'Memory free': 'Pamięć wolna', 'Uptime': 'Uptime', 'CPU now': 'CPU teraz', 'Load average (1 min)': 'Obciążenie (1 min)', 'not available': 'niedostępne',
    'Memory used (%)': 'Pamięć zajęta (%)', 'CPU (%)': 'CPU (%)', 'Load average (1 min)': 'Obciążenie (1 min)',
    'Gaps in the chart are time with no measurement: VSA Core, this module or the machine was not running. They are not zero.': 'Przerwy na wykresie to czas bez pomiaru: VSA Core, ten moduł lub maszyna nie działały. To nie jest zero.',
    'CPU is computed from the difference between two readings of the CPU time, not from the load average.': 'CPU jest liczone z różnicy dwóch odczytów czasu procesora, nie z obciążenia (load average).',
    'This system does not report: {list}.': 'Ten system nie podaje: {list}.', 'load average': 'obciążenia (load average)', 'CPU use': 'zużycia CPU', 'memory': 'pamięci',
    'Collecting is off.': 'Zbieranie jest wyłączone.', 'No samples yet. The first one is stored two seconds after start.': 'Brak próbek. Pierwsza zapisuje się dwie sekundy po starcie.',
    'Thresholds': 'Progi', 'Warn when memory used is above (%)': 'Ostrzegaj, gdy pamięć zajęta przekracza (%)', 'Warn when CPU is above (%)': 'Ostrzegaj, gdy CPU przekracza (%)', 'Warn when load (1 min) is above': 'Ostrzegaj, gdy obciążenie (1 min) przekracza',
    'Empty means off.': 'Puste oznacza wyłączone.', 'Collect samples': 'Zbieraj próbki', 'Interval (seconds, 30-600)': 'Interwał (sekundy, 30-600)', 'Keep for (days, 7-30)': 'Przechowuj (dni, 7-30)', 'Save': 'Zapisz', 'Saved.': 'Zapisano.',
    'Above the limit': 'Powyżej limitu', 'Nothing went above your limits in this range.': 'Nic nie przekroczyło twoich limitów w tym zakresie.', 'Set a threshold below to see when it was exceeded.': 'Ustaw próg poniżej, aby zobaczyć, kiedy został przekroczony.',
    '{what} above {limit} from {from} to {to}, peak {peak}': '{what} powyżej {limit} od {from} do {to}, szczyt {peak}', 'memory used': 'pamięć zajęta', 'CPU': 'CPU', 'load': 'obciążenie',
    'Program memory (MB)': 'Pamięć programu (MB)', 'Data disk used (%)': 'Dysk danych zajęty (%)', 'Container memory (MB)': 'Pamięć kontenera (MB)',
    'Program memory and CPU are those of the VSA Core process only; the disk is the volume of the data folder. Figures per module are not available.': 'Pamięć i CPU programu dotyczą tylko procesu VSA Core; dysk to wolumen folderu danych. Wartości per moduł nie są dostępne.',
    'Warn when the data disk is used above (%)': 'Ostrzegaj, gdy dysk danych jest zajęty powyżej (%)', 'Warn when program memory is above (MB)': 'Ostrzegaj, gdy pamięć programu przekracza (MB)', 'data disk used': 'dysk danych zajęty', 'program memory': 'pamięć programu',
    'Numbers for a hosting decision (this range)': 'Liczby do decyzji o hostingu (ten zakres)', 'Copy as text': 'Kopiuj jako tekst', 'Copied.': 'Skopiowano.',
    'Host: {platform}, {cpus} CPU core(s), {mem} of memory.': 'Host: {platform}, rdzeni CPU: {cpus}, pamięci: {mem}.', 'The samples file had a damaged line; it was skipped.': 'W pliku z próbkami była uszkodzona linia; pominięto ją.'
  };

  window.vsaCore.registerModule({
    id: 'resource-history',
    translations: { pl: PL },
    render(container, api) {
      const el = api.el;
      const T = (k, v) => api.t(k, v);
      const fmt = (ms) => new Date(ms).toLocaleString(api.language(), { timeZone: api.timeZone() || undefined, dateStyle: 'short', timeStyle: 'short' });
      const gb = (b) => (b === null || b === undefined ? T('not available') : (b / 1073741824).toFixed(2) + ' GB');
      container.appendChild(el('p', 'hint', T('History of the machine that runs VSA Core: memory, CPU, load and uptime of the whole host. It does not show how much VSA Core itself uses.')));
      const bar = el('div', 'mtools'); const msg = el('p', 'note', ''); const body = el('div', ''); const setBox = el('div', '');
      [bar, msg, body, setBox].forEach((n) => container.appendChild(n));
      let range = '24h'; let data = null; let state = null; let busy = false;
      const button = (label, fn, primary) => { const b = el('button', primary ? 'primary' : null, label); b.type = 'button'; b.addEventListener('click', fn); return b; };
      const say = (text, bad) => { msg.textContent = text || ''; msg.className = 'note' + (bad ? ' bad' : (text ? ' ok' : '')); };

      function drawBar() {
        bar.textContent = '';
        const sel = el('select'); [['1h', T('1 hour')], ['24h', T('24 hours')], ['7d', T('7 days')], ['30d', T('30 days')]].forEach(([v, l]) => { const o = el('option', null, l); o.value = v; sel.appendChild(o); });
        sel.value = range; sel.addEventListener('change', () => { range = sel.value; load(); }); bar.appendChild(sel);
      }
      async function load() {
        if (busy) return; busy = true;
        try { [data, state] = await Promise.all([api.post('report', { range }), api.get('state')]); draw(); } catch (e) { say(e.message, true); } finally { busy = false; }
      }
      function kpi(parent, value, label) { const d = el('div'); d.appendChild(el('strong', null, value)); d.appendChild(el('span', null, label)); parent.appendChild(d); }
      const labelsOf = () => data.memory.stamps.map((s) => new Date(s).toLocaleString(api.language(), { timeZone: api.timeZone() || undefined, ...(range === '1h' || range === '24h' ? { hour: '2-digit', minute: '2-digit' } : { day: '2-digit', month: '2-digit' }) }));
      const what = (k) => ({ mu: T('memory used'), cpu: T('CPU'), l1: T('load'), du: T('data disk used'), rs: T('program memory') }[k]);

      function draw() {
        drawBar(); body.textContent = ''; say('');
        if (data.damaged) body.appendChild(el('p', 'note', T('The samples file had a damaged line; it was skipped.')));
        if (!data.collecting) body.appendChild(el('p', 'note', T('Collecting is off.')));
        if (!data.latest) body.appendChild(el('p', 'note', T('No samples yet. The first one is stored two seconds after start.')));
        else {
          const l = data.latest;
          const k = el('div', 'mkpi');
          kpi(k, l.mu === null ? T('not available') : l.mu + '%', T('Memory used'));
          kpi(k, gb(l.mf), T('Memory free'));
          kpi(k, l.cpu === null ? T('not available') : l.cpu + '%', T('CPU now'));
          kpi(k, l.up === null ? T('not available') : api.duration(l.up * 1000), T('Uptime'));
          kpi(k, l.l1 === null ? T('not available') : String(l.l1), T('Load average (1 min)'));
          body.appendChild(k);
          if (data.unavailable.length) body.appendChild(el('p', 'hint', T('This system does not report: {list}.', { list: data.unavailable.map((u) => T(u === 'load' ? 'load average' : u === 'cpu' ? 'CPU use' : 'memory')).join(', ') })));
        }
        if (state) body.appendChild(el('p', 'hint', T('Host: {platform}, {cpus} CPU core(s), {mem} of memory.', { platform: state.platform + (state.arch ? '/' + state.arch : ''), cpus: state.cpus === null ? '?' : state.cpus, mem: gb(state.totalBytes) })));
        const labels = labelsOf();
        api.lineChart(body, { labels, series: [{ name: T('Memory used (%)'), values: data.memory.values }, { name: T('CPU (%)'), values: data.cpu.values }], height: 200, max: 100, unit: '%', label: T('Memory used (%)') });
        if (data.load.values.some((v) => v !== null)) api.lineChart(body, { labels, series: [{ name: T('Load average (1 min)'), values: data.load.values }], height: 140, unit: '', label: T('Load average (1 min)') });
        if (data.hostFigures) {
          const extra = [{ name: T('Program memory (MB)'), values: data.coreMemory.values }];
          if (data.containerMemory.values.some((v) => v !== null)) extra.push({ name: T('Container memory (MB)'), values: data.containerMemory.values });
          api.lineChart(body, { labels, series: extra, height: 140, unit: '', label: T('Program memory (MB)') });
          if (data.diskUsed.values.some((v) => v !== null)) api.lineChart(body, { labels, series: [{ name: T('Data disk used (%)'), values: data.diskUsed.values }], height: 140, max: 100, unit: '%', label: T('Data disk used (%)') });
          body.appendChild(el('p', 'hint', T('Program memory and CPU are those of the VSA Core process only; the disk is the volume of the data folder. Figures per module are not available.')));
        }
        body.appendChild(el('p', 'hint', T('Gaps in the chart are time with no measurement: VSA Core, this module or the machine was not running. They are not zero.')));
        body.appendChild(el('p', 'hint', T('CPU is computed from the difference between two readings of the CPU time, not from the load average.')));

        body.appendChild(el('h3', null, T('Above the limit')));
        const set = data.thresholds;
        if (Object.values(set).every((v) => v === null)) body.appendChild(el('p', 'note', T('Set a threshold below to see when it was exceeded.')));
        else if (!data.breaches.length) body.appendChild(el('p', 'note ok', T('Nothing went above your limits in this range.')));
        data.breaches.forEach((b) => body.appendChild(el('p', 'note bad', T('{what} above {limit} from {from} to {to}, peak {peak}', { what: what(b.key), limit: b.limit, from: fmt(b.from), to: fmt(b.to), peak: b.peak }))));
        body.appendChild(el('h3', null, T('Numbers for a hosting decision (this range)')));
        body.appendChild(button(T('Copy as text'), async () => {
          try { const adv = await api.post('advisor-data', { range }); await navigator.clipboard.writeText(JSON.stringify(adv, null, 2)); say(T('Copied.')); } catch (e) { say(e.message, true); }
        }));
        drawSettings();
      }

      function drawSettings() {
        setBox.textContent = '';
        if (!state) return;
        setBox.appendChild(el('h3', null, T('Thresholds')));
        setBox.appendChild(el('p', 'hint', T('Empty means off.')));
        const num = (v) => { const i = el('input'); i.type = 'text'; i.inputMode = 'decimal'; i.maxLength = 6; i.value = v === null || v === undefined ? '' : String(v); return i; };
        const row = el('div', 'mrow');
        const field = (label, input) => { const l = el('label', null, label); l.appendChild(input); row.appendChild(l); return input; };
        const mem = field(T('Warn when memory used is above (%)'), num(state.settings.thresholds.memUsedPct));
        const cpu = field(T('Warn when CPU is above (%)'), num(state.settings.thresholds.cpuPct));
        const load = field(T('Warn when load (1 min) is above'), num(state.settings.thresholds.load1));
        const disk = field(T('Warn when the data disk is used above (%)'), num(state.settings.thresholds.diskUsedPct));
        const rss = field(T('Warn when program memory is above (MB)'), num(state.settings.thresholds.coreRssMB));
        const every = field(T('Interval (seconds, 30-600)'), num(state.settings.sampleSeconds));
        const days = field(T('Keep for (days, 7-30)'), num(state.settings.retentionDays));
        setBox.appendChild(row);
        const on = el('label', 'mtag'); const cb = el('input'); cb.type = 'checkbox'; cb.checked = state.settings.enabled; on.appendChild(cb); on.appendChild(document.createTextNode(' ' + T('Collect samples'))); setBox.appendChild(on);
        const parse = (i) => (i.value.trim() === '' ? null : Number(i.value.replace(',', '.')));
        setBox.appendChild(button(T('Save'), async () => {
          try { await api.post('settings', { enabled: cb.checked, sampleSeconds: parse(every), retentionDays: parse(days), thresholds: { memUsedPct: parse(mem), cpuPct: parse(cpu), load1: parse(load), diskUsedPct: parse(disk), coreRssMB: parse(rss) } }); say(T('Saved.')); await load(); } catch (e) { say(e.message, true); }
        }, true));
      }

      say(T('Loading.'));
      load();
      const timer = setInterval(() => { if (api.visible()) load(); }, 60000);
      api.onLanguageChange(() => { if (data) draw(); });
      container.addEventListener('vsa-gone', () => clearInterval(timer));
    }
  });
})();
