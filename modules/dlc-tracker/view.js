/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
// View of the DLC & Ownership Tracker page. Runs in the VSA Core panel page and talks only to the panel's own address. All text is set with textContent.
(function () {
  'use strict';

  const PL = {
    'A list of the games and add-ons you say you own. An empty answer means not known, and it is never shown as not owned. Nothing is read from Steam.': 'Lista gier i dodatków, które według ciebie posiadasz. Pusta odpowiedź oznacza „nieznane” i nigdy nie jest pokazywana jako „nie posiadam”. Nic nie jest czytane ze Steama.',
    'Games': 'Gry', 'No entries yet.': 'Brak wpisów.', 'Add or change an entry': 'Dodaj lub zmień wpis', 'AppID': 'AppID', 'Name': 'Nazwa', 'Type': 'Rodzaj', 'game': 'gra', 'dlc': 'dodatek',
    'Game AppID (for an add-on)': 'AppID gry (dla dodatku)', 'Owned': 'Posiadane', 'yes': 'tak', 'no': 'nie', 'not known': 'nieznane', 'PackageIDs (separated by ;)': 'PackageID (rozdzielone ;)', 'Note': 'Notatka', 'Save': 'Zapisz', 'Delete': 'Usuń',
    'Not owned': 'Nieposiadane', 'Not known': 'Nieznane', 'Owned add-ons': 'Posiadane dodatki', 'add-ons entered': 'wpisanych dodatków', 'Add-ons without a game in the list': 'Dodatki bez gry na liście',
    'Import': 'Import', 'CSV or JSON': 'CSV lub JSON', 'Import CSV': 'Importuj CSV', 'Import JSON': 'Importuj JSON', 'Export CSV': 'Eksportuj CSV', 'Export JSON': 'Eksportuj JSON',
    'CSV columns: appid, type, name, parent, owned, packages, note.': 'Kolumny CSV: appid, type, name, parent, owned, packages, note.',
    'History': 'Historia', 'Saved.': 'Zapisano.', 'Deleted.': 'Usunięto.', 'The file had damaged entries; they were skipped.': 'W pliku były uszkodzone wpisy; pominięto je.', 'Totals': 'Razem'
  };

  window.vsaCore.registerModule({
    id: 'dlc-tracker',
    translations: { pl: PL },
    render(container, api) {
      const el = api.el; const T = (k, v) => api.t(k, v);
      container.appendChild(el('p', 'hint', T('A list of the games and add-ons you say you own. An empty answer means not known, and it is never shown as not owned. Nothing is read from Steam.')));
      const msg = el('p', 'note', ''); const top = el('div', ''); const out = el('div', '');
      [msg, top, out].forEach((n) => container.appendChild(n));
      const say = (t, bad) => { msg.textContent = t || ''; msg.className = 'note' + (bad ? ' bad' : (t ? ' ok' : '')); };
      const input = (value, ph, w) => { const i = el('input'); if (value !== undefined && value !== null) i.value = value; if (ph) i.placeholder = ph; if (w) i.size = w; return i; };
      const btn = (label, fn) => { const b = el('button', null, label); b.type = 'button'; b.addEventListener('click', async () => { try { await fn(); } catch (e) { say(e.message, true); } }); return b; };
      const ownedText = (o) => (o === true ? T('yes') : (o === false ? T('no') : T('not known')));
      const show = (name, text) => { const a = el('textarea'); a.rows = 8; a.readOnly = true; a.value = text; out.textContent = ''; out.appendChild(el('h3', null, name)); out.appendChild(a); };
      const line = (d) => d.appid + ' ' + (d.name || '') + (d.packages.length ? ' | package ' + d.packages.join(', ') : '');

      async function draw() {
        const s = await api.get('state'); top.textContent = '';
        if (s.damaged) top.appendChild(el('p', 'note bad', T('The file had damaged entries; they were skipped.')));
        s.notes.forEach((n) => top.appendChild(el('p', 'hint', n)));
        const t = s.overview.totals;
        top.appendChild(el('p', null, T('Totals') + ': ' + t.games + ' ' + T('game') + ', ' + t.dlc + ' ' + T('dlc') + ' | ' + T('yes') + ' ' + t.owned + ' | ' + T('no') + ' ' + t.notOwned + ' | ' + T('not known') + ' ' + t.unknown));

        top.appendChild(el('h3', null, T('Games')));
        if (!s.overview.rows.length) top.appendChild(el('p', null, T('No entries yet.')));
        s.overview.rows.forEach((g) => {
          const box = el('details', 'card'); box.appendChild(el('summary', null, (g.name || 'AppID ' + g.appid) + ' | ' + g.appid + ' | ' + ownedText(g.owned) + ' | ' + g.dlcKnown + ' ' + T('add-ons entered')));
          if (g.note) box.appendChild(el('p', 'hint', g.note));
          [['Not owned', g.notOwned], ['Not known', g.unknown], ['Owned add-ons', g.ownedList]].forEach(([label, list]) => { if (list.length) { box.appendChild(el('h4', null, T(label) + ' (' + list.length + ')')); list.forEach((d) => box.appendChild(el('p', null, line(d)))); } });
          box.appendChild(btn(T('History'), async () => { const h = await api.post('history', { appid: g.appid }); out.textContent = ''; out.appendChild(el('h3', null, T('History') + ' ' + g.appid)); out.appendChild(el('p', 'hint', h.note)); h.entries.forEach((e) => out.appendChild(el('p', null, new Date(e.t).toISOString().slice(0, 16).replace('T', ' ') + ' | ' + e.appid + ' | ' + ownedText(e.from) + ' -> ' + ownedText(e.to) + ' | ' + e.source))); }));
          box.appendChild(btn(T('Delete'), async () => { await api.post('entry/delete', { appid: g.appid }); say(T('Deleted.')); await draw(); }));
          top.appendChild(box);
        });
        if (s.overview.orphans.length) {
          top.appendChild(el('h4', null, T('Add-ons without a game in the list')));
          s.overview.orphans.forEach((o) => top.appendChild(el('p', 'hint', 'AppID ' + o.parent + ': ' + o.dlc.map((d) => d.appid).join(', '))));
        }

        top.appendChild(el('h4', null, T('Add or change an entry')));
        const f = el('div', 'mtools'); const a1 = input('', T('AppID'), 10); const a2 = input('', T('Name'), 22);
        const ty = el('select'); ['game', 'dlc'].forEach((v) => { const o = el('option', null, T(v)); o.value = v; ty.appendChild(o); });
        const pa = input('', T('Game AppID (for an add-on)'), 12);
        const ow = el('select'); [['', 'not known'], ['yes', 'yes'], ['no', 'no']].forEach(([v, l]) => { const o = el('option', null, T(l)); o.value = v; ow.appendChild(o); });
        const pk = input('', T('PackageIDs (separated by ;)'), 16); const nt = input('', T('Note'), 24);
        [a1, a2, ty, pa, ow, pk, nt].forEach((n) => f.appendChild(n));
        f.appendChild(btn(T('Save'), async () => { await api.post('entry', { appid: a1.value, name: a2.value, type: ty.value, parent: pa.value, owned: ow.value, packages: pk.value, note: nt.value }); say(T('Saved.')); await draw(); }));
        top.appendChild(f);

        top.appendChild(el('h3', null, T('Import'))); top.appendChild(el('p', 'hint', T('CSV columns: appid, type, name, parent, owned, packages, note.')));
        const ta = el('textarea'); ta.rows = 5; ta.placeholder = T('CSV or JSON'); ta.spellcheck = false; top.appendChild(ta);
        top.appendChild(btn(T('Import CSV'), async () => { const r = await api.post('import', { format: 'csv', text: ta.value }); say(T('Saved.') + ' ' + r.note); ta.value = ''; await draw(); }));
        top.appendChild(btn(T('Import JSON'), async () => { const r = await api.post('import', { format: 'json', text: ta.value }); say(T('Saved.') + ' ' + r.note); ta.value = ''; await draw(); }));
        top.appendChild(btn(T('Export CSV'), async () => { show('CSV', (await api.post('export', { format: 'csv' })).text); }));
        top.appendChild(btn(T('Export JSON'), async () => { show('JSON', (await api.post('export', { format: 'json' })).text); }));
      }
      draw().catch((e) => say(e.message, true));
    }
  });
})();
