/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
// View of the News Watch page. Runs in the VSA Core panel page and talks only to the panel's own address. All text is set with textContent;
// post texts are plain text, links point to Steam pages only.
(function () {
  'use strict';

  const PL = {
    'Add a reminder': 'Dodaj przypomnienie', 'Post id (gid)': 'Id wpisu (gid)', 'Remind at': 'Przypomnij o', 'Note (optional)': 'Notatka (opcjonalnie)', 'Save reminder': 'Zapisz przypomnienie', 'Reminder saved.': 'Zapisano przypomnienie.',
    'Category': 'Kategoria', 'Filters and groups': 'Filtry i grupy', 'Words to include (comma separated)': 'Słowa do uwzględnienia (po przecinku)', 'Words to exclude (comma separated)': 'Słowa do wykluczenia (po przecinku)',
    'Save filter': 'Zapisz filtr', 'Saved.': 'Zapisano.', 'Group name': 'Nazwa grupy', 'AppIDs (comma separated)': 'AppID (po przecinku)', 'Save group': 'Zapisz grupę', 'Delete': 'Usuń',
    'Change history': 'Historia zmian', 'Show history': 'Pokaż historię', 'Calendar': 'Kalendarz', 'Show calendar': 'Pokaż kalendarz', 'Reminders due: {n}': 'Przypomnienia do zrealizowania: {n}', 'Dismiss': 'Odrzuć',
    'new': 'nowy', 'title-changed': 'zmieniony tytuł', 'text-changed': 'zmieniony tekst', 'update': 'aktualizacja', 'event': 'wydarzenie', 'release': 'wydanie', 'community': 'społeczność', 'other': 'inne',
    'News and update posts of the games you list. Public Steam data only; nothing about your accounts. New posts show here only, there are no notifications.': 'Aktualności i wpisy o aktualizacjach gier z twojej listy. Tylko publiczne dane Steam; nic o twoich kontach. Nowe wpisy pokazują się tylko tutaj, bez powiadomień.',
    'AppID of a game to follow': 'AppID gry do obserwowania', 'Name (optional)': 'Nazwa (opcjonalnie)', 'Follow': 'Obserwuj', 'Refresh': 'Odśwież', 'Mark all as read': 'Oznacz wszystko jako przeczytane', 'Loading.': 'Wczytywanie.',
    'Followed games': 'Obserwowane gry', 'No games followed yet.': 'Nie obserwujesz jeszcze żadnej gry.', 'Stop following': 'Przestań obserwować', 'new': 'nowe', 'Last refresh: {when}': 'Ostatnie odświeżenie: {when}', 'not refreshed yet': 'jeszcze nie odświeżano',
    'Last refresh failed ({why}). Older posts are kept.': 'Ostatnie odświeżenie nie powiodło się ({why}). Starsze wpisy zostały zachowane.',
    'Posts': 'Wpisy', 'All posts': 'Wszystkie wpisy', 'Unread': 'Nieprzeczytane', 'No posts to show.': 'Brak wpisów do pokazania.', 'Mark as read': 'Oznacz jako przeczytane', 'Open on Steam': 'Otwórz w Steam', 'External source: {host}': 'Źródło zewnętrzne: {host}',
    'Refresh every (hours)': 'Odświeżaj co (godziny)', 'Save': 'Zapisz', 'Saved.': 'Zapisano.', 'Check the source': 'Sprawdź źródło',
    'Refreshed {n} game(s).': 'Odświeżono gier: {n}.', 'Skipped: a game is refreshed at most every {n} minutes.': 'Pominięto: gra jest odświeżana najwyżej co {n} minut.',
    'Steam asked to slow down. Followed posts stay available; trying again later.': 'Steam prosi o zwolnienie. Zapisane wpisy są dostępne; spróbuję ponownie później.',
    'The news file was damaged and has been set aside.': 'Plik z wiadomościami był uszkodzony i został odłożony na bok.'
  };

  window.vsaCore.registerModule({
    id: 'steam-news-watch',
    translations: { pl: PL },
    // runs when the panel loads, before the page is opened: puts the number of new posts next to the menu entry
    start(api) {
      const tick = async () => { try { const s = await api.get('state'); api.badge(s.unread); } catch (e) { /* the badge is optional */ } };
      setTimeout(tick, 4000);
      setInterval(tick, 5 * 60000);
    },
    render(container, api) {
      const el = api.el;
      const T = (k, v) => api.t(k, v);
      const fmt = (ms) => new Date(ms).toLocaleString(api.language(), { timeZone: api.timeZone() || undefined, dateStyle: 'medium', timeStyle: 'short' });
      container.appendChild(el('p', 'hint', T('News and update posts of the games you list. Public Steam data only; nothing about your accounts. New posts show here only, there are no notifications.')));
      const form = el('form', 'mtools');
      const id = el('input'); id.type = 'text'; id.inputMode = 'numeric'; id.maxLength = 10; id.placeholder = T('AppID of a game to follow'); id.setAttribute('aria-label', T('AppID of a game to follow'));
      const nm = el('input'); nm.type = 'text'; nm.maxLength = 80; nm.placeholder = T('Name (optional)'); nm.setAttribute('aria-label', T('Name (optional)'));
      const go = el('button', 'primary', T('Follow')); go.type = 'submit';
      [id, nm, go].forEach((n) => form.appendChild(n));
      const msg = el('p', 'note', ''); const apps = el('div', ''); const posts = el('div', ''); const foot = el('div', '');
      [form, msg, apps, posts, foot].forEach((n) => container.appendChild(n));
      let state = null; let filter = 'all';
      const say = (text, bad) => { msg.textContent = text || ''; msg.className = 'note' + (bad ? ' bad' : (text ? ' ok' : '')); };
      const button = (label, fn, primary) => { const b = el('button', primary ? 'primary' : null, label); b.type = 'button'; b.addEventListener('click', fn); return b; };
      const fail = (e) => say(e && e.message ? e.message : '', true);
      const nameOf = (a) => a.name || ('AppID ' + a.appid);

      async function load() { try { state = await api.get('state'); api.badge(state.unread); draw(); } catch (e) { fail(e); } }
      function report(out) {
        const results = out.results || (out.refreshed ? [out.refreshed] : []);
        if (results.some((r) => r.status === 429)) say(T('Steam asked to slow down. Followed posts stay available; trying again later.'), true);
        else if (results.length && results.every((r) => r.skipped)) say(T('Skipped: a game is refreshed at most every {n} minutes.', { n: state ? state.limits.cooldownMinutes : 30 }));
        else if (results.length) say(T('Refreshed {n} game(s).', { n: results.filter((r) => !r.skipped && !r.error).length }));
      }

      function draw() {
        apps.textContent = ''; posts.textContent = ''; foot.textContent = '';
        if (state.damaged) apps.appendChild(el('p', 'note', T('The news file was damaged and has been set aside.')));
        const bar = el('div', 'mtools');
        bar.appendChild(button(T('Refresh'), async () => { try { const out = await api.post('refresh', {}); state = out; report(out); draw(); api.badge(state.unread); } catch (e) { fail(e); } }));
        bar.appendChild(button(T('Mark all as read'), async () => { try { state = await api.post('read', { all: true }); draw(); api.badge(state.unread); } catch (e) { fail(e); } }));
        apps.appendChild(bar);
        apps.appendChild(el('h3', null, T('Followed games')));
        if (!state.apps.length) apps.appendChild(el('p', 'note', T('No games followed yet.')));
        state.apps.forEach((a) => {
          const row = el('article', 'lane full');
          const head = el('header', 'lane-head'); head.appendChild(api.art(a.appid, nameOf(a), 'sm')); head.appendChild(el('h3', null, nameOf(a) + ' · ' + a.appid + (a.unread ? ' · ' + a.unread + ' ' + T('new') : ''))); row.appendChild(head);
          row.appendChild(el('p', 'hint', a.fetchedAt ? T('Last refresh: {when}', { when: fmt(a.fetchedAt) }) : T('not refreshed yet')));
          if (a.error) row.appendChild(el('p', 'note bad', T('Last refresh failed ({why}). Older posts are kept.', { why: a.error })));
          row.appendChild(button(T('Stop following'), async () => { try { state = await api.post('unwatch', { appid: a.appid }); draw(); api.badge(state.unread); } catch (e) { fail(e); } }));
          apps.appendChild(row);
        });

        posts.appendChild(el('h3', null, T('Posts')));
        const feeds = [...new Set(state.items.map((i) => i.feed).filter(Boolean))];
        const sel = el('select'); sel.setAttribute('aria-label', T('Posts'));
        [['all', T('All posts')], ['unread', T('Unread')]].concat(feeds.map((f) => ['feed:' + f, f])).forEach(([v, l]) => { const o = el('option', null, l); o.value = v; sel.appendChild(o); });
        sel.value = filter; sel.addEventListener('change', () => { filter = sel.value; draw(); }); posts.appendChild(sel);
        const shown = state.items.filter((i) => filter === 'all' || (filter === 'unread' && !i.read) || (filter.startsWith('feed:') && i.feed === filter.slice(5)));
        if (!shown.length) posts.appendChild(el('p', 'note', T('No posts to show.')));
        const byApp = new Map(state.apps.map((a) => [a.appid, a]));
        shown.slice(0, 60).forEach((i) => {
          const card = el('article', 'lane full' + (i.read ? '' : ' mail-unread'));
          card.appendChild(el('h4', null, i.title));
          card.appendChild(el('p', 'hint', (byApp.get(i.appid) ? nameOf(byApp.get(i.appid)) : i.appid) + ' · ' + fmt(i.at) + (i.feed ? ' · ' + i.feed : '') + (i.author ? ' · ' + i.author : '') + (i.external && i.externalHost ? ' · ' + T('External source: {host}', { host: i.externalHost }) : '')));
          if (i.text) card.appendChild(el('p', null, i.text));
          const act = el('div', 'mtools');
          const a = el('a', null, T('Open on Steam')); a.href = i.link; a.target = '_blank'; a.rel = 'noopener noreferrer'; act.appendChild(a);
          if (!i.read) act.appendChild(button(T('Mark as read'), async () => { try { state = await api.post('read', { gid: i.gid }); draw(); api.badge(state.unread); } catch (e) { fail(e); } }));
          card.appendChild(act); posts.appendChild(card);
        });

        const row = el('div', 'mrow'); const lab = el('label', null, T('Refresh every (hours)')); const hrs = el('input'); hrs.type = 'text'; hrs.inputMode = 'numeric'; hrs.maxLength = 2; hrs.value = String(state.refreshHours); lab.appendChild(hrs); row.appendChild(lab); foot.appendChild(row);
        const act = el('div', 'mtools');
        act.appendChild(button(T('Save'), async () => { try { state = await api.post('settings', { refreshHours: Number(hrs.value) }); say(T('Saved.')); draw(); } catch (e) { fail(e); } }));
        act.appendChild(button(T('Check the source'), async () => { try { const o = await api.post('check', {}); say(o.message, !o.ok); } catch (e) { fail(e); } }));
        foot.appendChild(act);
      }

      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try { const out = await api.post('watch', { appid: id.value.trim(), name: nm.value }); state = out; id.value = ''; nm.value = ''; report(out); draw(); api.badge(state.unread); } catch (e) { fail(e); }
      });
      // ---- filter, groups, reminders due, history, calendar (spec 23.7) ----
      const extra = el('div', ''); container.appendChild(extra);
      async function drawExtra() {
        extra.textContent = '';
        let st; try { st = await api.get('state'); } catch (e) { return; }
        if (st.dueReminders && st.dueReminders.length) {
          extra.appendChild(el('p', 'note bad', T('Reminders due: {n}', { n: st.dueReminders.length })));
          st.dueReminders.forEach((r) => { const row = el('div', 'mtools'); row.appendChild(el('span', null, (r.title || r.gid) + (r.note ? ' – ' + r.note : ''))); row.appendChild(button(T('Dismiss'), async () => { try { await api.post('remind/dismiss', { gid: r.gid, remindAt: r.remindAt }); await drawExtra(); } catch (e) { fail(e); } })); extra.appendChild(row); });
        }
        extra.appendChild(el('h3', null, T('Filters and groups')));
        const f = st.filter || { include: [], exclude: [], categories: [] };
        const inc = el('input'); inc.type = 'text'; inc.value = f.include.join(', '); const exc = el('input'); exc.type = 'text'; exc.value = f.exclude.join(', ');
        const cats = el('select'); cats.multiple = true; cats.size = st.categories.length; st.categories.forEach((c) => { const o = el('option', null, T(c)); o.value = c; o.selected = f.categories.includes(c); cats.appendChild(o); });
        const row = el('div', 'mrow');
        [[T('Words to include (comma separated)'), inc], [T('Words to exclude (comma separated)'), exc], [T('Category'), cats]].forEach(([l, i]) => { const lab = el('label', null, l); lab.appendChild(i); row.appendChild(lab); });
        extra.appendChild(row);
        const words = (v) => v.split(',').map((x) => x.trim()).filter(Boolean);
        extra.appendChild(button(T('Save filter'), async () => { try { await api.post('filter', { filter: { include: words(inc.value), exclude: words(exc.value), categories: [...cats.selectedOptions].map((o) => o.value) } }); say(T('Saved.')); await load(); await drawExtra(); } catch (e) { fail(e); } }, true));
        (st.groups || []).forEach((g) => { const r = el('div', 'mtools'); r.appendChild(el('span', null, g.name + ': ' + g.appids.join(', '))); r.appendChild(button(T('Delete'), async () => { try { await api.post('group/delete', { id: g.id }); await drawExtra(); } catch (e) { fail(e); } })); extra.appendChild(r); });
        const gn = el('input'); gn.type = 'text'; gn.maxLength = 40; const ga = el('input'); ga.type = 'text';
        const g1 = el('div', 'mrow'); [[T('Group name'), gn], [T('AppIDs (comma separated)'), ga]].forEach(([l, i]) => { const lab = el('label', null, l); lab.appendChild(i); g1.appendChild(lab); }); extra.appendChild(g1);
        extra.appendChild(button(T('Save group'), async () => { try { await api.post('group', { group: { name: gn.value, appids: words(ga.value).map(Number) } }); say(T('Saved.')); await drawExtra(); } catch (e) { fail(e); } }));
        extra.appendChild(el('h3', null, T('Add a reminder')));
        const rg = el('input'); rg.type = 'text'; rg.maxLength = 40; const rt = el('input'); rt.type = 'datetime-local'; const rn = el('input'); rn.type = 'text'; rn.maxLength = 120;
        const r1 = el('div', 'mrow'); [[T('Post id (gid)'), rg], [T('Remind at'), rt], [T('Note (optional)'), rn]].forEach(([l, i]) => { const lab = el('label', null, l); lab.appendChild(i); r1.appendChild(lab); }); extra.appendChild(r1);
        extra.appendChild(button(T('Save reminder'), async () => { try { await api.post('remind', { reminder: { gid: rg.value.trim(), remindAt: new Date(rt.value).getTime(), note: rn.value } }); say(T('Reminder saved.')); await drawExtra(); } catch (e) { fail(e); } }));
        const out = el('div', '');
        extra.appendChild(button(T('Show history'), async () => { out.textContent = ''; try { const r = await api.post('changes', {}); r.changes.slice(0, 30).forEach((c) => out.appendChild(el('p', 'note', new Date(c.t).toLocaleString(api.language(), { timeZone: api.timeZone() || undefined }) + ' · ' + T(c.kind) + ' · ' + c.title))); out.appendChild(el('p', 'hint', r.note)); } catch (e) { fail(e); } }));
        extra.appendChild(button(T('Show calendar'), async () => { out.textContent = ''; try { const r = await api.post('calendar', {}); r.days.slice(0, 30).forEach((d) => out.appendChild(el('p', 'note', d.day + ': ' + d.posts.map((p) => T(p.category) + ' ' + p.title).join(' | ')))); out.appendChild(el('p', 'hint', r.note)); } catch (e) { fail(e); } }));
        extra.appendChild(out);
      }
      drawExtra();
      say(T('Loading.'));
      load().then(() => { if (state) say(''); });
    }
  });
})();
