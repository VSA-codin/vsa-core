/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
// View of the Presets page. Runs in the VSA Core panel page and talks only to the panel's own address. All text is set with textContent.
(function () {
  'use strict';

  const PL = {
    'Time windows': 'Okna czasowe', 'A window says when a preset is meant for a target. Nothing is applied: when a window starts, import that preset yourself.': 'Okno mówi, kiedy preset jest przeznaczony dla celu. Nic nie jest stosowane: gdy okno się zaczyna, zaimportuj preset samodzielnie.', 'Time zone': 'Strefa czasowa', 'Set time zone': 'Ustaw strefę', 'No windows yet.': 'Brak okien.', 'in force now': 'obowiązuje teraz', 'next change': 'następna zmiana', 'Two windows for the same target overlap: {a} and {b}.': 'Dwa okna dla tego samego celu nakładają się: {a} i {b}.', 'From': 'Od', 'To': 'Do', 'Add window': 'Dodaj okno',
    'Export as a pack': 'Eksportuj jako paczkę', 'Pack name': 'Nazwa paczki', 'Pack version (e.g. 1.0.0)': 'Wersja paczki (np. 1.0.0)', 'Author': 'Autor', 'Pack description': 'Opis paczki', 'Pack exported.': 'Wyeksportowano paczkę.', 'Choose at least one of your presets.': 'Wybierz co najmniej jeden swój preset.',
    'Preset pack': 'Paczka presetów', 'Paste the text of a preset pack. Nothing is downloaded or applied; you choose which presets to import.': 'Wklej tekst paczki presetów. Nic nie jest pobierane ani stosowane; sam wybierasz, które presety zaimportować.',
    'Inspect pack': 'Sprawdź paczkę', 'Import chosen': 'Importuj wybrane', 'Hash matches the file.': 'Hash zgadza się z plikiem.', 'Hash does NOT match: the file was changed or damaged.': 'Hash NIE zgadza się: plik został zmieniony lub uszkodzony.',
    'The file has no hash.': 'Plik nie ma hasha.', 'Pack {name} {version} by {author}': 'Paczka {name} {version}, autor {author}', 'Changes: {list}': 'Zmienia: {list}', 'Imported {n} from the pack.': 'Zaimportowano z paczki: {n}.',
    'Compatible with this version of VSA Core.': 'Zgodna z tą wersją VSA Core.', 'Not compatible with this version of VSA Core.': 'Niezgodna z tą wersją VSA Core.',
    'Rotation presets are suggestions. Nothing here changes your settings: pick a preset, read the preview, and paste the snippet into config.json yourself. The numbers in the examples are not tuned for any machine.': 'Presety rotacji to propozycje. Nic tu nie zmienia twoich ustawień: wybierz preset, przejrzyj podgląd i wklej fragment do config.json samodzielnie. Liczby w przykładach nie są dostrojone do żadnej maszyny.',
    'Loading.': 'Wczytywanie.',
    'New preset': 'Nowy preset', 'Import': 'Import', 'Export all': 'Eksportuj wszystkie', 'Examples': 'Przykłady', 'My presets': 'Moje presety',
    'No presets of your own yet. Copy an example or create a new preset.': 'Nie masz jeszcze własnych presetów. Skopiuj przykład albo utwórz nowy.',
    'Show snippet': 'Pokaż fragment', 'Copy': 'Kopiuj', 'Edit': 'Edytuj', 'Delete': 'Usuń', 'Export': 'Eksportuj', 'Save': 'Zapisz', 'Cancel': 'Anuluj', 'Close': 'Zamknij',
    'Name': 'Nazwa', 'Description': 'Opis', 'Category': 'Kategoria', 'Tags (comma separated)': 'Tagi (po przecinku)', 'Author': 'Autor',
    'Idle mode': 'Tryb idlowania', 'unchanged': 'bez zmian', 'whole library (all)': 'cała biblioteka (all)', 'only chosen games (selected)': 'tylko wybrane gry (selected)',
    'Selected AppIDs': 'Wybrane AppID', 'Excluded AppIDs': 'Wykluczone AppID', 'Games at once (1-32)': 'Gier naraz (1-32)', 'Rotate every (hours, 0.5-168)': 'Rotacja co (godziny, 0,5-168)',
    'Active from (HH:MM)': 'Aktywny od (GG:MM)', 'Active to (HH:MM)': 'Aktywny do (GG:MM)', 'Card farming': 'Farmienie kart', 'on': 'włączone', 'off': 'wyłączone',
    'Farm games at once (1-32)': 'Farmionych gier naraz (1-32)', 'Recheck every (minutes, 5-360)': 'Sprawdzaj co (minuty, 5-360)',
    'Leave a field empty to keep it out of the preset.': 'Zostaw pole puste, żeby nie umieszczać go w presecie.',
    'Saved.': 'Zapisano.', 'Deleted.': 'Usunięto.', 'Copied.': 'Skopiowano.', 'Could not copy.': 'Nie udało się skopiować.', 'Could not read the presets.': 'Nie udało się odczytać presetów.',
    'Differences from your starting settings': 'Różnice względem twoich ustawień wyjściowych', 'No differences.': 'Brak różnic.', 'now': 'teraz', 'not set': 'nie ustawiono',
    'Settings you start from (JSON, optional)': 'Ustawienia wyjściowe (JSON, opcjonalnie)', 'Paste the "idle" and "farm" parts of your config.json to see what a preset would change.': 'Wklej części "idle" i "farm" z config.json, aby zobaczyć, co zmieni preset.',
    'Save starting settings': 'Zapisz ustawienia wyjściowe', 'Paste preset JSON here': 'Wklej tu JSON presetów', 'Import presets': 'Importuj presety',
    'Imported: {n}.': 'Zaimportowano: {n}.', 'Skipped #{n}: {why}': 'Pominięto #{n}: {why}', 'Delete "{name}"?': 'Usunąć „{name}”?',
    'The presets file was damaged and has been set aside; the library starts empty.': 'Plik z presetami był uszkodzony i został odłożony na bok; biblioteka startuje pusta.',
    'Snippet for config.json': 'Fragment do config.json', 'Merge this into config.json yourself, then restart vsa-idle. This module never writes that file.': 'Wklej to samodzielnie do config.json i zrestartuj vsa-idle. Ten moduł nigdy nie zapisuje tego pliku.',
    'Targets': 'Cele', 'Give a preset a target. Nothing is applied: this is a plan you can read, simulate and turn into a groups file.': 'Przypisz preset do celu. Nic nie jest stosowane: to plan, który możesz przeczytać, zasymulować i zamienić w plik grup.',
    'Target: group:NAME or account:ID': 'Cel: group:NAZWA lub account:ID', 'Preset': 'Preset', 'Assign': 'Przypisz', 'Remove': 'Usuń', 'Assigned.': 'Przypisano.', 'No assignments yet.': 'Brak przypisań.',
    'Conflicts': 'Konflikty', 'No conflicts.': 'Brak konfliktów.', 'Simulate': 'Symuluj', 'Games in the library': 'Gier w bibliotece', 'Groups file': 'Plik grup', 'Group name': 'Nazwa grupy',
    'Save a groups file': 'Zapisz plik grup', 'Not set on a group: {list}': 'Nie ustawione w grupie: {list}', 'Run: vsa-idle groups import --file FILE. The program shows the differences first and writes only with --yes.': 'Uruchom: vsa-idle groups import --file PLIK. Program najpierw pokazuje różnice i zapisuje tylko z --yes.',
    '{games} games, {batches} batches of {batch}, full cycle {hours} h, {active} active h per day': '{games} gier, {batches} partii po {batch}, pełny cykl {hours} h, {active} h aktywnych dziennie',
    'Download': 'Pobierz', 'Duplicate': 'Duplikuj', 'general': 'ogólne', 'light': 'lekkie', 'schedule': 'harmonogram', 'selection': 'wybór gier', 'farming': 'farmienie', 'custom': 'własne'
  };

  window.vsaCore.registerModule({
    id: 'rotation-presets',
    translations: { pl: PL },
    render(container, api) {
      const el = api.el;
      const T = (k, v) => api.t(k, v);
      container.appendChild(el('p', 'hint', T('Rotation presets are suggestions. Nothing here changes your settings: pick a preset, read the preview, and paste the snippet into config.json yourself. The numbers in the examples are not tuned for any machine.')));
      const bar = el('div', 'mtools');
      const msg = el('p', 'note', '');
      const libBox = el('div', '');
      const editBox = el('div', '');
      const snipBox = el('div', '');
      const baseBox = el('div', '');
      const importBox = el('div', '');
      const assignBox = el('div', '');
      const packBox = el('div', '');
      [bar, msg, snipBox, editBox, libBox, assignBox, packBox, baseBox, importBox].forEach((n) => container.appendChild(n));

      let data = null;
      const say = (text, bad) => { msg.textContent = text || ''; msg.className = 'note' + (bad ? ' bad' : (text ? ' ok' : '')); };
      const button = (label, onClick, primary) => { const b = el('button', primary ? 'primary' : null, label); b.type = 'button'; b.addEventListener('click', onClick); return b; };
      const fail = (e) => say(e && e.message ? e.message : T('Could not read the presets.'), true);

      async function load() {
        try { data = await api.get('state'); } catch (e) { fail(e); return; }
        draw();
      }

      const exportBox = el('div', ''); container.appendChild(exportBox);
      function drawBar() {
        bar.textContent = '';
        bar.appendChild(button(T('New preset'), () => openEditor(null), true));
        bar.appendChild(button(T('Import'), () => { importBox.scrollIntoView({ block: 'nearest' }); }));
        bar.appendChild(button(T('Export as a pack'), async () => {
          exportBox.textContent = ''; const mine = data.presets || []; if (!mine.length) { say(T('Choose at least one of your presets.')); return; }
          const boxes = mine.map((p) => { const cb = el('input'); cb.type = 'checkbox'; const lab = el('label', null, p.name); lab.insertBefore(cb, lab.firstChild); exportBox.appendChild(lab); return [p.id, cb]; });
          const f = {}; [['name', T('Pack name'), 60], ['version', T('Pack version (e.g. 1.0.0)'), 14], ['author', T('Author'), 60], ['description', T('Pack description'), 200]].forEach(([k, l, m]) => { const i = el('input'); i.type = 'text'; i.maxLength = m; if (k === 'version') i.value = '1.0.0'; f[k] = i; const lab = el('label', null, l); lab.appendChild(i); exportBox.appendChild(lab); });
          exportBox.appendChild(button(T('Export'), async () => { try { const ids = boxes.filter(([, cb]) => cb.checked).map(([id]) => id); if (!ids.length) { say(T('Choose at least one of your presets.')); return; } const meta = {}; for (const k of Object.keys(f)) if (f[k].value.trim()) meta[k] = f[k].value.trim(); const out = await api.post('pack/export', { ids, meta }); api.download((meta.name || 'preset-pack').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30) + '.json', out.text, 'application/json'); say(T('Pack exported.')); } catch (e) { fail(e); } }));
        }));
        bar.appendChild(button(T('Export all'), async () => {
          try { const out = await api.post('export', {}); api.download('vsa-presets.json', out.text, 'application/json'); } catch (e) { fail(e); }
        }));
      }

      function card(p, mine) {
        const c = el('article', 'lane full');
        const head = el('header', 'lane-head');
        head.appendChild(el('h3', null, p.name));
        c.appendChild(head);
        const meta = el('p', 'hint', T(p.category) + (p.author ? ' · ' + p.author : ''));
        c.appendChild(meta);
        if (p.description) c.appendChild(el('p', null, p.description));
        const tags = el('p', '');
        p.tags.forEach((tg) => tags.appendChild(el('span', 'mtag', tg)));
        c.appendChild(tags);
        c.appendChild(el('div', 'mcode', JSON.stringify(p.settings)));
        const row = el('div', 'mtools');
        row.appendChild(button(T('Show snippet'), () => showSnippet(p), true));
        row.appendChild(button(T('Duplicate'), async () => { try { await api.post('preset/duplicate', { id: p.id }); say(T('Saved.')); await load(); } catch (e) { fail(e); } }));
        row.appendChild(button(T('Export'), async () => { try { const out = await api.post('export', { id: p.id }); api.download('preset-' + p.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30) + '.json', out.text, 'application/json'); } catch (e) { fail(e); } }));
        if (mine) {
          row.appendChild(button(T('Edit'), () => openEditor(p)));
          row.appendChild(button(T('Delete'), async () => { if (!(await api.confirm(T('Delete "{name}"?', { name: p.name })))) return; try { await api.post('preset/delete', { id: p.id }); say(T('Deleted.')); await load(); } catch (e) { fail(e); } }));
        }
        c.appendChild(row);
        return c;
      }

      function draw() {
        drawBar();
        libBox.textContent = '';
        if (data.damaged) libBox.appendChild(el('p', 'note bad', T('The presets file was damaged and has been set aside; the library starts empty.')));
        libBox.appendChild(el('h3', null, T('My presets')));
        if (data.presets.length === 0) libBox.appendChild(el('p', 'note', T('No presets of your own yet. Copy an example or create a new preset.')));
        data.presets.forEach((p) => libBox.appendChild(card(p, true)));
        libBox.appendChild(el('h3', null, T('Examples')));
        data.builtins.forEach((p) => libBox.appendChild(card(p, false)));
        drawAssign();
        drawPack();
        drawBase();
        drawImport();
      }

      // ---- targets, simulation and groups file (spec 23.4) ----
      function drawPack() {
        packBox.textContent = '';
        packBox.appendChild(el('h3', null, T('Preset pack')));
        packBox.appendChild(el('p', 'hint', T('Paste the text of a preset pack. Nothing is downloaded or applied; you choose which presets to import.')));
        const ta = el('textarea'); ta.rows = 5; ta.maxLength = 262144; packBox.appendChild(ta);
        const out = el('div', '');
        packBox.appendChild(button(T('Inspect pack'), async () => {
          out.textContent = '';
          try {
            const r = await api.post('pack/inspect', { text: ta.value });
            out.appendChild(el('p', 'note', T('Pack {name} {version} by {author}', { name: r.meta.name, version: r.meta.version, author: r.meta.author })));
            out.appendChild(el('p', r.hashMatches === false ? 'note bad' : 'note', r.hashMatches === null ? T('The file has no hash.') : (r.hashMatches ? T('Hash matches the file.') : T('Hash does NOT match: the file was changed or damaged.'))));
            out.appendChild(el('p', 'hint', r.note));
            const boxes = [];
            r.items.forEach((it) => {
              const row = el('label', 'mtag'); const cb = el('input'); cb.type = 'checkbox'; cb.disabled = !it.ok; row.appendChild(cb);
              row.appendChild(document.createTextNode(' ' + (it.ok ? it.name + ' – ' + T('Changes: {list}', { list: it.modifies.join(', ') }) : '#' + (it.index + 1) + ': ' + it.reason)));
              out.appendChild(row); boxes.push([it.index, cb]);
            });
            out.appendChild(button(T('Import chosen'), async () => {
              try { const done = await api.post('pack/import', { text: ta.value, accept: boxes.filter(([, cb]) => cb.checked).map(([i]) => i) }); say(T('Imported {n} from the pack.', { n: done.imported })); await load(); } catch (e) { fail(e); }
            }, true));
          } catch (e) { fail(e); }
        }));
        packBox.appendChild(out);
      }

      async function drawAssign() {
        assignBox.textContent = '';
        assignBox.appendChild(el('h3', null, T('Targets')));
        assignBox.appendChild(el('p', 'hint', T('Give a preset a target. Nothing is applied: this is a plan you can read, simulate and turn into a groups file.')));
        const all = data.presets.concat(data.builtins);
        const select = () => { const sel = el('select'); all.forEach((p) => { const o = el('option', null, p.name); o.value = p.id; sel.appendChild(o); }); return sel; };
        const labelled = (text, input) => { const l = el('label', null, text); l.appendChild(input); return l; };
        const row = el('div', 'mrow');
        const target = el('input'); target.type = 'text'; target.maxLength = 40; target.placeholder = 'group:Main';
        const pick = select();
        row.appendChild(labelled(T('Target: group:NAME or account:ID'), target)); row.appendChild(labelled(T('Preset'), pick));
        assignBox.appendChild(row);
        const tools = el('div', 'mtools');
        tools.appendChild(button(T('Assign'), async () => { try { await api.post('assign', { target: target.value.trim(), presetId: pick.value }); say(T('Assigned.')); await load(); } catch (e) { fail(e); } }, true));
        assignBox.appendChild(tools);
        let list = { assignments: data.assignments || [], conflicts: [] };
        try { list = await api.post('assignments', {}); } catch (e) { fail(e); }
        if (!list.assignments.length) assignBox.appendChild(el('p', 'note', T('No assignments yet.')));
        list.assignments.forEach((a) => {
          const r = el('div', 'mtools');
          const p = all.find((x) => x.id === a.presetId);
          r.appendChild(el('span', null, a.target + ' → ' + (p ? p.name : '?')));
          r.appendChild(button(T('Remove'), async () => { try { await api.post('unassign', { target: a.target }); await load(); } catch (e) { fail(e); } }));
          assignBox.appendChild(r);
        });
        assignBox.appendChild(el('h4', null, T('Conflicts')));
        if (!list.conflicts.length) assignBox.appendChild(el('p', 'note ok', T('No conflicts.')));
        list.conflicts.forEach((c) => assignBox.appendChild(el('p', 'note bad', c.detail)));

        const sim = el('div', 'mrow');
        const simPick = select(); const games = el('input'); games.type = 'text'; games.inputMode = 'numeric'; games.maxLength = 5; games.value = '100';
        sim.appendChild(labelled(T('Preset'), simPick)); sim.appendChild(labelled(T('Games in the library'), games));
        assignBox.appendChild(sim);
        const out = el('div', '');
        const t2 = el('div', 'mtools');
        t2.appendChild(button(T('Simulate'), async () => {
          out.textContent = '';
          try {
            const r = await api.post('simulate', { id: simPick.value, games: Number(games.value) });
            out.appendChild(el('p', 'note', T('{games} games, {batches} batches of {batch}, full cycle {hours} h, {active} active h per day', { games: r.games, batches: r.batches, batch: r.batchSize, hours: Math.round(r.cycleHours * 10) / 10, active: r.activeHoursPerDay })));
            r.advice.forEach((a) => out.appendChild(el('p', 'note bad', a)));
            out.appendChild(el('p', 'hint', r.note));
          } catch (e) { fail(e); }
        }, true));
        assignBox.appendChild(t2); assignBox.appendChild(out);

        assignBox.appendChild(el('h4', null, T('Groups file')));
        const gname = el('input'); gname.type = 'text'; gname.maxLength = 24; gname.placeholder = 'Main';
        const gpick = select();
        const g1 = el('div', 'mrow'); g1.appendChild(labelled(T('Group name'), gname)); g1.appendChild(labelled(T('Preset'), gpick)); assignBox.appendChild(g1);
        const gout = el('div', ''); const t3 = el('div', 'mtools');
        t3.appendChild(button(T('Save a groups file'), async () => {
          gout.textContent = '';
          try {
            const r = await api.post('group-document', { id: gpick.value, name: gname.value.trim() });
            api.download('vsa-groups.json', r.text, 'application/json');
            if (r.dropped.length) gout.appendChild(el('p', 'note bad', T('Not set on a group: {list}', { list: r.dropped.join('; ') })));
            gout.appendChild(el('p', 'hint', T('Run: vsa-idle groups import --file FILE. The program shows the differences first and writes only with --yes.')));
          } catch (e) { fail(e); }
        }));
        assignBox.appendChild(t3); assignBox.appendChild(gout);
        await renderSchedule(all, select, labelled);
      }

      // Time windows (spec 23.4): when each preset is meant to be in force. A plan and a preview; nothing is applied.
      async function renderSchedule(all, select, labelled) {
        const box = el('div', '');
        assignBox.appendChild(el('h4', null, T('Time windows')));
        assignBox.appendChild(el('p', 'hint', T('A window says when a preset is meant for a target. Nothing is applied: when a window starts, import that preset yourself.')));
        assignBox.appendChild(box);
        let sc = null;
        try { sc = await api.post('schedule', {}); } catch (e) { fail(e); return; }
        const draw = (s) => {
          box.textContent = '';
          const zone = el('input'); zone.type = 'text'; zone.maxLength = 60; zone.value = s.timeZone;
          const z = el('div', 'mrow'); z.appendChild(labelled(T('Time zone'), zone)); box.appendChild(z);
          const zt = el('div', 'mtools'); zt.appendChild(button(T('Set time zone'), async () => { try { draw(await api.post('schedule/zone', { timeZone: zone.value.trim() })); } catch (e) { fail(e); } })); box.appendChild(zt);
          if (!s.windows.length) box.appendChild(el('p', 'note', T('No windows yet.')));
          s.windows.forEach((w) => {
            const r = el('div', 'mtools'); const p = all.find((x) => x.id === w.presetId);
            const cur = s.now.byTarget[w.target]; const nx = s.next[w.target];
            r.appendChild(el('span', null, w.target + ' → ' + (p ? p.name : '?') + ': ' + w.text + (w.label ? ' (' + w.label + ')' : '') + (cur && cur.windowId === w.id ? ' ● ' + T('in force now') : '') + (nx ? ' · ' + T('next change') + ': ' + new Date(nx.at).toLocaleString() : '')));
            r.appendChild(button(T('Remove'), async () => { try { draw(await api.post('schedule/delete', { id: w.id })); } catch (e) { fail(e); } }));
            box.appendChild(r);
          });
          s.overlaps.forEach((o) => box.appendChild(el('p', 'note bad', T('Two windows for the same target overlap: {a} and {b}.', { a: o[0], b: o[1] }))));
          const target = el('input'); target.type = 'text'; target.maxLength = 40; target.placeholder = 'group:Main';
          const pick = select();
          const from = el('input'); from.type = 'text'; from.maxLength = 5; from.value = '22:00';
          const to = el('input'); to.type = 'text'; to.maxLength = 5; to.value = '06:00';
          const days = el('div', 'mtools'); const boxes = [];
          ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].forEach((d, i) => { const c = el('input'); c.type = 'checkbox'; c.checked = i >= 1 && i <= 5; boxes.push(c); const l = el('label', null, d); l.insertBefore(c, l.firstChild); days.appendChild(l); });
          const f = el('div', 'mrow'); f.appendChild(labelled(T('Target: group:NAME or account:ID'), target)); f.appendChild(labelled(T('Preset'), pick)); f.appendChild(labelled(T('From'), from)); f.appendChild(labelled(T('To'), to));
          box.appendChild(f); box.appendChild(days);
          const ft = el('div', 'mtools');
          ft.appendChild(button(T('Add window'), async () => { try { draw(await api.post('schedule/save', { window: { presetId: pick.value, target: target.value.trim(), days: boxes.map((c, i) => (c.checked ? i : -1)).filter((i) => i >= 0), from: from.value.trim(), to: to.value.trim() } })); say(T('Saved.')); } catch (e) { fail(e); } }, true));
          box.appendChild(ft);
        };
        draw(sc);
      }

      async function showSnippet(p) {
        snipBox.textContent = '';
        try {
          const out = await api.post('snippet', { id: p.id });
          const box = el('article', 'lane full');
          const head = el('header', 'lane-head');
          head.appendChild(el('h3', null, T('Snippet for config.json') + ': ' + p.name));
          box.appendChild(head);
          box.appendChild(el('p', 'hint', T('Merge this into config.json yourself, then restart vsa-idle. This module never writes that file.')));
          box.appendChild(el('h4', null, T('Differences from your starting settings')));
          if (out.rows.length === 0) box.appendChild(el('p', 'note', T('No differences.')));
          else {
            const wrap = el('div', 'mtable-wrap');
            const table = el('table', 'mtable');
            out.rows.forEach((r) => {
              const tr = el('tr');
              tr.appendChild(el('td', null, r.path));
              tr.appendChild(el('td', null, r.from === null ? T('not set') : JSON.stringify(r.from)));
              tr.appendChild(el('td', null, '→ ' + JSON.stringify(r.to)));
              table.appendChild(tr);
            });
            wrap.appendChild(table);
            box.appendChild(wrap);
          }
          box.appendChild(el('div', 'mcode', out.text));
          const row = el('div', 'mtools');
          row.appendChild(button(T('Copy'), async () => say((await api.copy(out.text)) ? T('Copied.') : T('Could not copy.'))));
          row.appendChild(button(T('Download'), () => api.download('config-snippet.json', out.text, 'application/json')));
          row.appendChild(button(T('Close'), () => { snipBox.textContent = ''; }));
          box.appendChild(row);
          snipBox.appendChild(box);
          box.scrollIntoView({ block: 'nearest' });
        } catch (e) { fail(e); }
      }

      function field(parent, label, input) { const l = el('label', null, label); l.appendChild(input); parent.appendChild(l); return input; }
      const textInput = (value, max) => { const i = el('input'); i.type = 'text'; i.maxLength = max || 80; i.value = value === undefined || value === null ? '' : String(value); return i; };
      const listOf = (value) => String(value).split(/[\s,;]+/).filter(Boolean).map(Number);

      function openEditor(p) {
        editBox.textContent = '';
        const idle = (p && p.settings.idle) || {};
        const farm = (p && p.settings.farm) || {};
        const box = el('article', 'lane full');
        const head = el('header', 'lane-head');
        head.appendChild(el('h3', null, p ? T('Edit') + ': ' + p.name : T('New preset')));
        box.appendChild(head);
        const r1 = el('div', 'mrow');
        const name = field(r1, T('Name'), textInput(p && p.name, 60));
        const cat = el('select'); ['general', 'light', 'schedule', 'selection', 'farming', 'custom'].forEach((c) => { const o = el('option', null, T(c)); o.value = c; cat.appendChild(o); });
        cat.value = p ? p.category : 'custom'; field(r1, T('Category'), cat);
        const author = field(r1, T('Author'), textInput(p && p.author, 40));
        const tags = field(r1, T('Tags (comma separated)'), textInput(p && p.tags.join(', '), 120));
        box.appendChild(r1);
        const desc = el('textarea'); desc.rows = 2; desc.maxLength = 300; desc.value = p ? p.description : '';
        box.appendChild(el('div', 'mrow')); field(box.lastChild, T('Description'), desc);
        box.appendChild(el('p', 'hint', T('Leave a field empty to keep it out of the preset.')));
        const r2 = el('div', 'mrow');
        const mode = el('select'); [['', T('unchanged')], ['all', T('whole library (all)')], ['selected', T('only chosen games (selected)')]].forEach(([v, l]) => { const o = el('option', null, l); o.value = v; mode.appendChild(o); });
        mode.value = idle.mode || ''; field(r2, T('Idle mode'), mode);
        const sel = field(r2, T('Selected AppIDs'), textInput(idle.selectedApps ? idle.selectedApps.join(', ') : '', 4000));
        const exc = field(r2, T('Excluded AppIDs'), textInput(idle.excludeApps ? idle.excludeApps.join(', ') : '', 4000));
        const batch = field(r2, T('Games at once (1-32)'), textInput(idle.batchSize, 3));
        const rot = field(r2, T('Rotate every (hours, 0.5-168)'), textInput(idle.rotateHours, 6));
        const from = field(r2, T('Active from (HH:MM)'), textInput(idle.activeHours && idle.activeHours.from, 5));
        const to = field(r2, T('Active to (HH:MM)'), textInput(idle.activeHours && idle.activeHours.to, 5));
        const fe = el('select'); [['', T('unchanged')], ['true', T('on')], ['false', T('off')]].forEach(([v, l]) => { const o = el('option', null, l); o.value = v; fe.appendChild(o); });
        fe.value = farm.enabled === undefined ? '' : String(farm.enabled); field(r2, T('Card farming'), fe);
        const fs = field(r2, T('Farm games at once (1-32)'), textInput(farm.simultaneous, 3));
        const fr = field(r2, T('Recheck every (minutes, 5-360)'), textInput(farm.recheckMinutes, 5));
        box.appendChild(r2);

        const build = () => {
          const settings = {}; const i = {}; const f = {};
          if (mode.value) i.mode = mode.value;
          if (sel.value.trim()) i.selectedApps = listOf(sel.value);
          if (exc.value.trim()) i.excludeApps = listOf(exc.value);
          if (batch.value.trim()) i.batchSize = Number(batch.value);
          if (rot.value.trim()) i.rotateHours = Number(rot.value);
          if (from.value.trim() || to.value.trim()) i.activeHours = { from: from.value.trim(), to: to.value.trim() };
          if (fe.value) f.enabled = fe.value === 'true';
          if (fs.value.trim()) f.simultaneous = Number(fs.value);
          if (fr.value.trim()) f.recheckMinutes = Number(fr.value);
          if (Object.keys(i).length) settings.idle = i;
          if (Object.keys(f).length) settings.farm = f;
          return { name: name.value, description: desc.value, category: cat.value, author: author.value, tags: tags.value.split(',').map((x) => x.trim()).filter(Boolean), settings };
        };
        const row = el('div', 'mtools');
        row.appendChild(button(T('Save'), async () => {
          try { await api.post('preset', { id: p ? p.id : undefined, preset: build() }); editBox.textContent = ''; say(T('Saved.')); await load(); } catch (e) { fail(e); }
        }, true));
        row.appendChild(button(T('Cancel'), () => { editBox.textContent = ''; }));
        box.appendChild(row);
        editBox.appendChild(box);
        box.scrollIntoView({ block: 'nearest' });
      }

      function drawBase() {
        baseBox.textContent = '';
        baseBox.appendChild(el('h3', null, T('Settings you start from (JSON, optional)')));
        baseBox.appendChild(el('p', 'hint', T('Paste the "idle" and "farm" parts of your config.json to see what a preset would change.')));
        const ta = el('textarea'); ta.rows = 5; ta.value = Object.keys(data.base).length ? JSON.stringify(data.base, null, 2) : '';
        baseBox.appendChild(ta);
        const row = el('div', 'mtools');
        row.appendChild(button(T('Save starting settings'), async () => {
          try { await api.post('base', { settings: ta.value.trim() ? JSON.parse(ta.value) : {} }); say(T('Saved.')); await load(); } catch (e) { fail(e); }
        }));
        baseBox.appendChild(row);
      }

      function drawImport() {
        importBox.textContent = '';
        importBox.appendChild(el('h3', null, T('Import')));
        const ta = el('textarea'); ta.rows = 5; ta.placeholder = T('Paste preset JSON here'); ta.maxLength = 262144;
        importBox.appendChild(ta);
        const out = el('div', '');
        const row = el('div', 'mtools');
        row.appendChild(button(T('Import presets'), async () => {
          out.textContent = '';
          try {
            const res = await api.post('import', { text: ta.value });
            say(T('Imported: {n}.', { n: res.imported }));
            res.rejected.forEach((r) => out.appendChild(el('p', 'note bad', T('Skipped #{n}: {why}', { n: r.n, why: r.reason }))));
            if (res.imported) { ta.value = ''; await load(); }
          } catch (e) { fail(e); }
        }, true));
        importBox.appendChild(row);
        importBox.appendChild(out);
      }

      say(T('Loading.'));
      load().then(() => { if (data) say(''); });
    }
  });
})();
