/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
// View of the Achievement Tracker page. Runs in the VSA Core panel page and talks only to the panel's own address. All text is set with textContent.
(function () {
  'use strict';
  const PL = {
  "Progress of the games you track, from what you typed or imported. Nothing is read from Steam, and nothing is unlocked or changed.": "Postęp śledzonych gier na podstawie tego, co wpisałeś lub zaimportowałeś. Nic nie jest czytane ze Steama i nic nie jest odblokowywane ani zmieniane.",
  "Games": "Gry",
  "No games yet.": "Brak gier.",
  "AppID": "AppID",
  "Name": "Nazwa",
  "Add or change a game": "Dodaj lub zmień grę",
  "Save": "Zapisz",
  "Delete": "Usuń",
  "Goal %": "Cel %",
  "Goal date": "Data celu",
  "Achievement": "Osiągnięcie",
  "Unlocked": "Odblokowane",
  "yes": "tak",
  "no": "nie",
  "not known": "nieznane",
  "Date": "Data",
  "Save achievement": "Zapisz osiągnięcie",
  "Missing": "Brakujące",
  "Not known": "Nieznane",
  "Compare games": "Porównanie gier",
  "Goal": "Cel",
  "reached": "osiągnięty",
  "open": "otwarty",
  "unknown": "nieznany",
  "overdue": "po terminie",
  "still needed": "jeszcze potrzeba",
  "History": "Historia",
  "Import": "Import",
  "CSV or JSON": "CSV lub JSON",
  "Import CSV": "Importuj CSV",
  "Import JSON": "Importuj JSON",
  "Export CSV": "Eksportuj CSV",
  "Export JSON": "Eksportuj JSON",
  "CSV columns: appid, game, achievement, unlocked, date, description.": "Kolumny CSV: appid, game, achievement, unlocked, date, description.",
  "Saved.": "Zapisano.",
  "Deleted.": "Usunięto.",
  "The file had damaged entries; they were skipped.": "W pliku były uszkodzone wpisy; pominięto je."
};
  window.vsaCore.registerModule({
    id: 'achievement-tracker',
    translations: { pl: PL },
    render(container, api) {
      const el = api.el; const T = (k, v) => api.t(k, v);
      const msg = el('p', 'note', ''); const top = el('div', ''); const out = el('div', '');
      [msg, top, out].forEach((n) => container.appendChild(n));
      const say = (t, bad) => { msg.textContent = t || ''; msg.className = 'note' + (bad ? ' bad' : (t ? ' ok' : '')); };
      const input = (value, ph, w) => { const i = el('input'); if (value !== undefined && value !== null) i.value = value; if (ph) i.placeholder = ph; if (w) i.size = w; return i; };
      const area = (ph, rows) => { const a = el('textarea'); a.rows = rows || 5; if (ph) a.placeholder = ph; a.spellcheck = false; return a; };
      const select = (values, labelOf) => { const s = el('select'); values.forEach((v) => { const o = el('option', null, labelOf ? labelOf(v) : v); o.value = v; s.appendChild(o); }); return s; };
      const btn = (label, fn) => { const b = el('button', null, label); b.type = 'button'; b.addEventListener('click', async () => { try { await fn(); } catch (e) { say(e.message, true); } }); return b; };
      const row = (...nodes) => { const d = el('div', 'mtools'); nodes.forEach((n) => d.appendChild(n)); return d; };
      const p = (text, cls) => el('p', cls || null, text);
      const day = (t) => (Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : '-');
      const dt = (t) => (Number.isFinite(t) ? new Date(t).toISOString().slice(0, 16).replace('T', ' ') : '-');
      const num = (v) => (String(v).trim() === '' ? null : Number(String(v).replace(',', '.')));
      const show = (name, text) => { const a = area('', 8); a.readOnly = true; a.value = text; out.textContent = ''; out.appendChild(el('h3', null, name)); out.appendChild(a); };
      const list = (title, items, fn) => { if (!items || !items.length) return; top.appendChild(el('h4', null, title)); items.forEach((x) => top.appendChild(fn(x))); };

      container.insertBefore(p(T('Progress of the games you track, from what you typed or imported. Nothing is read from Steam, and nothing is unlocked or changed.'), 'hint'), container.firstChild);
      const ownedText = (o) => (o === true ? T('yes') : (o === false ? T('no') : T('not known')));
      const pctText = (g) => (g.pct !== null ? g.pct + '%' : (g.pctRange ? g.pctRange[0] + '-' + g.pctRange[1] + '%' : '-'));
      async function draw() {
        const s = await api.get('state'); top.textContent = '';
        if (s.damaged) top.appendChild(p(T('The file had damaged entries; they were skipped.'), 'note bad'));
        s.notes.forEach((n) => top.appendChild(p(n, 'hint')));
        top.appendChild(el('h3', null, T('Games')));
        if (!s.games.length) top.appendChild(p(T('No games yet.')));
        s.games.forEach((g) => {
          const pr = g.progress; const box = el('details', 'card');
          box.appendChild(el('summary', null, (g.name || 'AppID ' + g.appid) + ' | ' + g.appid + ' | ' + pr.unlocked + '/' + pr.total + ' | ' + pctText(pr) + (pr.unknown ? ' | ' + T('Not known') + ': ' + pr.unknown : '')));
          if (g.goalState) box.appendChild(p(T('Goal') + ' ' + g.goal.pct + '%: ' + T(g.goalState.state) + (g.goalState.needed ? ', ' + T('still needed') + ' ' + g.goalState.needed : '') + (g.goalState.overdue ? ' (' + T('overdue') + ')' : '') + (g.goalState.reason ? ' - ' + g.goalState.reason : ''), 'hint'));
          g.achievements.forEach((a) => { const r = p(a.name + ' | ' + ownedText(a.unlocked) + (a.unlockedAt ? ' | ' + day(a.unlockedAt) : '') + (a.source ? ' | ' + a.source : '') + ' '); r.appendChild(btn(T('Delete'), async () => { await api.post('achievement/delete', { appid: g.appid, name: a.name }); await draw(); })); box.appendChild(r); });
          if (pr.missing.length) box.appendChild(p(T('Missing') + ': ' + pr.missing.join(', '), 'hint'));
          const an = input('', T('Achievement'), 20); const au = select(['', 'yes', 'no'], (v) => (v ? T(v) : T('not known'))); const ad = input('', T('Date') + ' 2026-12-05', 12);
          box.appendChild(row(an, au, ad, btn(T('Save achievement'), async () => { await api.post('achievements', { appid: g.appid, achievements: [{ name: an.value, unlocked: au.value, date: ad.value }] }); say(T('Saved.')); await draw(); })));
          const gp = input(g.goal ? g.goal.pct : '', T('Goal %'), 5); const gd = input(g.goal && g.goal.by ? day(g.goal.by) : '', T('Goal date'), 12);
          box.appendChild(row(gp, gd, btn(T('Save'), async () => { await api.post('game', { appid: g.appid, goal: gp.value.trim() ? { pct: num(gp.value), by: gd.value } : null }); say(T('Saved.')); await draw(); })));
          box.appendChild(btn(T('History'), async () => { const h = await api.post('history', { appid: g.appid }); out.textContent = ''; out.appendChild(el('h3', null, T('History') + ' ' + g.appid)); out.appendChild(p(h.note, 'hint')); h.entries.forEach((e) => out.appendChild(p(dt(e.t) + ' | ' + e.unlocked + '/' + e.total + (e.unknown ? ' | ' + T('Not known') + ': ' + e.unknown : '')))); }));
          box.appendChild(btn(T('Delete'), async () => { await api.post('game/delete', { appid: g.appid }); say(T('Deleted.')); await draw(); }));
          top.appendChild(box);
        });
        list(T('Compare games'), s.compare, (c) => p((c.name || 'AppID ' + c.appid) + ': ' + c.unlocked + '/' + c.total + ' | ' + pctText(c)));
        top.appendChild(el('h4', null, T('Add or change a game')));
        const a1 = input('', T('AppID'), 10); const a2 = input('', T('Name'), 22);
        top.appendChild(row(a1, a2, btn(T('Save'), async () => { await api.post('game', { appid: a1.value, name: a2.value }); say(T('Saved.')); await draw(); })));
        top.appendChild(el('h3', null, T('Import'))); top.appendChild(p(T('CSV columns: appid, game, achievement, unlocked, date, description.'), 'hint'));
        const ta = area(T('CSV or JSON'), 5); top.appendChild(ta);
        top.appendChild(btn(T('Import CSV'), async () => { const r = await api.post('import', { format: 'csv', text: ta.value }); say(T('Saved.') + ' ' + r.note); ta.value = ''; await draw(); }));
        top.appendChild(btn(T('Import JSON'), async () => { const r = await api.post('import', { format: 'json', text: ta.value }); say(T('Saved.') + ' ' + r.note); ta.value = ''; await draw(); }));
        top.appendChild(btn(T('Export CSV'), async () => { show('CSV', (await api.post('export', { format: 'csv' })).text); }));
        top.appendChild(btn(T('Export JSON'), async () => { show('JSON', (await api.post('export', { format: 'json' })).text); }));
      }

      draw().catch((e) => say(e.message, true));
    }
  });
})();
