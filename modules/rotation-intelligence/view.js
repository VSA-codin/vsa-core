/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
// View of the Rotation Intelligence page. Runs in the VSA Core panel page and talks only to the panel's own address. All text is set with textContent.
(function () {
  'use strict';

  const PL = {
    'Looks at presets, schedules and exclusion rules and shows what they would mean. It changes nothing: no account, no group, no config.json.': 'Analizuje presety, harmonogramy i reguły wykluczeń i pokazuje, co by oznaczały. Niczego nie zmienia: ani kont, ani grup, ani config.json.',
    'Preset (JSON, same format as on the Presets page)': 'Preset (JSON, taki jak na stronie Presety)', 'Second preset to compare (JSON)': 'Drugi preset do porównania (JSON)',
    'Games in the library': 'Gier w bibliotece', 'Current batch size': 'Obecny rozmiar partii', 'Group name for the export': 'Nazwa grupy do eksportu',
    'Simulate': 'Symuluj', 'Compare': 'Porównaj', 'Recommend': 'Rekomenduj', 'Memory estimate': 'Szacunek pamięci', 'Check exclusions': 'Sprawdź wykluczenia', 'Export for approval': 'Eksport do zatwierdzenia',
    'Result': 'Wynik', 'Nothing yet.': 'Jeszcze nic.', 'Working.': 'Pracuję.', 'Saved.': 'Zapisano.', 'Deleted.': 'Usunięto.',
    'A recommendation is not an order and does not claim a preset is best for your host.': 'Rekomendacja nie jest poleceniem i nie twierdzi, że preset jest najlepszy dla twojego hosta.',
    'Based on: {list}': 'Na podstawie: {list}', 'Proposal only: nothing was applied.': 'Tylko propozycja: nic nie zostało zastosowane.',
    'Schedules': 'Harmonogramy', 'No schedules yet.': 'Brak harmonogramów.', 'Add schedule (uses the preset above)': 'Dodaj harmonogram (używa presetu powyżej)', 'Name': 'Nazwa', 'From': 'Od', 'To': 'Do', 'Target': 'Cel', 'Days': 'Dni',
    'Add schedule': 'Dodaj harmonogram', 'Delete': 'Usuń', 'Conflicts': 'Konflikty', 'No conflicts.': 'Brak konfliktów.', 'Hours a week covered': 'Godzin w tygodniu objętych',
    'Exclusion rules': 'Reguły wykluczeń', 'No rules yet.': 'Brak reguł.', 'Add rule': 'Dodaj regułę', 'AppIDs (comma separated)': 'AppID (po przecinku)', 'Reason (optional)': 'Powód (opcjonalnie)',
    'Schedules are data. Nothing applies them yet: export a proposal and apply it by hand.': 'Harmonogramy to dane. Nic ich jeszcze nie stosuje: wyeksportuj propozycję i zastosuj ją ręcznie.',
    'The file had damaged entries; they were skipped.': 'W pliku były uszkodzone wpisy; pominięto je.', 'verdict': 'werdykt'
  };

  window.vsaCore.registerModule({
    id: 'rotation-intelligence',
    translations: { pl: PL },
    render(container, api) {
      const el = api.el;
      const T = (k, v) => api.t(k, v);
      const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
      container.appendChild(el('p', 'hint', T('Looks at presets, schedules and exclusion rules and shows what they would mean. It changes nothing: no account, no group, no config.json.')));
      const msg = el('p', 'note', ''); const form = el('div', 'mtools'); const out = el('div', ''); const sched = el('div', '');
      [msg, form, out, sched].forEach((n) => container.appendChild(n));
      const say = (text, bad) => { msg.textContent = text || ''; msg.className = 'note' + (bad ? ' bad' : (text ? ' ok' : '')); };
      const field = (label, node) => { const w = el('label', ''); w.appendChild(el('span', null, label)); w.appendChild(node); form.appendChild(w); return node; };
      const area = (label) => { const t = el('textarea'); t.rows = 6; t.spellcheck = false; return field(label, t); };
      const input = (label, value) => { const i = el('input'); i.value = value; return field(label, i); };
      const presetA = area(T('Preset (JSON, same format as on the Presets page)'));
      const presetB = area(T('Second preset to compare (JSON)'));
      const games = input(T('Games in the library'), '100'); const batch = input(T('Current batch size'), '32'); const group = input(T('Group name for the export'), 'rotation');
      const parse = (t, what) => { try { return JSON.parse(t.value); } catch (e) { throw new Error(what + ': ' + e.message); } };
      const line = (text, cls) => { out.appendChild(el('p', cls || null, text)); };
      const rows = (title, list) => { out.appendChild(el('h4', null, title)); (list || []).forEach((r) => line(r)); };

      function show(kind, r) {
        out.textContent = ''; out.appendChild(el('h3', null, T('Result')));
        if (kind === 'simulate') { const s = r.simulation; rows(r.preset, [s.basis + ': ' + s.games + ' game(s), batch ' + s.batchSize + ', every ' + s.rotateHours + ' h, ' + s.batches + ' batch(es), one rotation ' + s.cycleHours + ' h, active ' + s.activeHoursPerDay + ' h/day'].concat(s.advice, [s.note])); }
        else if (kind === 'compare') { rows(r.a + ' / ' + r.b, r.differences.map((d) => d.path + ': ' + JSON.stringify(d.from) + ' -> ' + JSON.stringify(d.to)).concat(['cycle hours ' + r.a_sim.cycleHours + ' -> ' + r.b_sim.cycleHours + ' (' + r.delta.cycleHours + ')', r.note])); }
        else if (kind === 'recommend') {
          line(T('A recommendation is not an order and does not claim a preset is best for your host.'), 'hint');
          if (!r.recommendations.length) line(T('Nothing yet.'));
          r.recommendations.forEach((x) => { line('[' + x.severity + '] ' + x.text); line(T('Based on: {list}', { list: x.because.map((b) => b.source + ' (' + b.value + ')').join('; ') }), 'hint'); });
        } else if (kind === 'load') { const l = r.load; if (!l) line(T('Nothing yet.')); else { line(T('verdict') + ': ' + l.verdict + (l.shareOfLimit !== undefined ? ' (' + Math.round(l.shareOfLimit * 100) + '%)' : '')); l.assumptions.forEach((a) => line(a, 'hint')); } }
        else if (kind === 'exclusions') { rows(r.preset, r.findings.length ? r.findings.map((f) => f.rule + ': ' + f.detail) : [T('No conflicts.')]); }
        else if (kind === 'export') {
          line(T('Proposal only: nothing was applied.'), 'hint'); line('sha256 ' + r.sha256, 'hint'); line(r.note, 'hint');
          const t = el('textarea'); t.rows = 10; t.readOnly = true; t.value = r.text + (r.groupDocument ? '\n--- group document ---\n' + r.groupDocument : ''); out.appendChild(t);
        }
      }
      async function run(kind, route, body) { say(T('Working.')); try { show(kind, await api.post(route, body)); say(''); } catch (e) { say(e.message, true); } }
      const button = (label, fn) => { const b = el('button', null, label); b.type = 'button'; b.addEventListener('click', () => { try { fn(); } catch (e) { say(e.message, true); } }); form.appendChild(b); };
      const num = (i) => Number(i.value);
      button(T('Simulate'), () => run('simulate', 'simulate', { preset: parse(presetA, 'A'), games: num(games) }));
      button(T('Compare'), () => run('compare', 'compare', { a: parse(presetA, 'A'), b: parse(presetB, 'B'), games: num(games) }));
      button(T('Recommend'), () => run('recommend', 'recommend', { preset: parse(presetA, 'A'), games: num(games), currentBatch: num(batch) }));
      button(T('Memory estimate'), () => run('load', 'load', { preset: parse(presetA, 'A'), currentBatch: num(batch) }));
      button(T('Check exclusions'), () => run('exclusions', 'exclusions/check', { preset: parse(presetA, 'A') }));
      button(T('Export for approval'), () => run('export', 'export', { preset: parse(presetA, 'A'), group: group.value.trim() || undefined }));

      async function drawState() {
        const s = await api.get('state'); sched.textContent = '';
        if (s.damaged) sched.appendChild(el('p', 'note bad', T('The file had damaged entries; they were skipped.')));
        sched.appendChild(el('h3', null, T('Schedules'))); sched.appendChild(el('p', 'hint', T('Schedules are data. Nothing applies them yet: export a proposal and apply it by hand.')));
        if (!s.schedules.length) sched.appendChild(el('p', null, T('No schedules yet.')));
        s.schedules.forEach((x) => { const p = el('p', null, x.name + ' | ' + x.days.map((d) => DAYS[d]).join(',') + ' ' + x.from + '-' + x.to + ' | ' + x.target + ' | ' + x.preset.name + ' '); const b = el('button', null, T('Delete')); b.type = 'button'; b.addEventListener('click', async () => { await api.post('schedule/delete', { id: x.id }); say(T('Deleted.')); drawState(); }); p.appendChild(b); sched.appendChild(p); });
        sched.appendChild(el('h4', null, T('Conflicts'))); if (!s.conflicts.length) sched.appendChild(el('p', null, T('No conflicts.'))); s.conflicts.forEach((c) => sched.appendChild(el('p', null, c.detail)));
        s.coverage.forEach((c) => sched.appendChild(el('p', 'hint', c.target + ': ' + T('Hours a week covered') + ' ' + c.hoursPerWeek)));
        const f = el('div', 'mtools');
        const n = el('input'); n.placeholder = T('Name'); const fr = el('input'); fr.value = '22:00'; const to = el('input'); to.value = '07:00'; const tg = el('input'); tg.value = 'group:all';
        const days = DAYS.map((d, i) => { const c = el('input'); c.type = 'checkbox'; c.checked = i < 5; const w = el('label', null, d); w.insertBefore(c, w.firstChild); f.appendChild(w); return c; });
        [[T('Name'), n], [T('From'), fr], [T('To'), to], [T('Target'), tg]].forEach(([l, node]) => { const w = el('label', ''); w.appendChild(el('span', null, l)); w.appendChild(node); f.appendChild(w); });
        const add = el('button', null, T('Add schedule')); add.type = 'button';
        add.addEventListener('click', async () => { try { await api.post('schedule', { schedule: { name: n.value, days: days.map((c, i) => (c.checked ? i : -1)).filter((i) => i >= 0), from: fr.value, to: to.value, target: tg.value, preset: parse(presetA, 'A') } }); say(T('Saved.')); drawState(); } catch (e) { say(e.message, true); } });
        f.appendChild(add); sched.appendChild(f);
        sched.appendChild(el('h3', null, T('Exclusion rules')));
        if (!s.exclusions.length) sched.appendChild(el('p', null, T('No rules yet.')));
        s.exclusions.forEach((x) => { const p = el('p', null, x.name + ' | ' + x.appids.length + ' AppID | ' + x.reason + ' '); const b = el('button', null, T('Delete')); b.type = 'button'; b.addEventListener('click', async () => { await api.post('exclusion/delete', { id: x.id }); say(T('Deleted.')); drawState(); }); p.appendChild(b); sched.appendChild(p); });
        const g = el('div', 'mtools'); const rn = el('input'); rn.placeholder = T('Name'); const ra = el('input'); ra.placeholder = T('AppIDs (comma separated)'); const rr = el('input'); rr.placeholder = T('Reason (optional)');
        [rn, ra, rr].forEach((i) => g.appendChild(i));
        const addR = el('button', null, T('Add rule')); addR.type = 'button';
        addR.addEventListener('click', async () => { try { await api.post('exclusion', { rule: { name: rn.value, appids: ra.value.split(',').map((v) => Number(v.trim())).filter((v) => v), reason: rr.value } }); say(T('Saved.')); drawState(); } catch (e) { say(e.message, true); } });
        g.appendChild(addR); sched.appendChild(g);
      }
      drawState().catch((e) => say(e.message, true));
    }
  });
})();
