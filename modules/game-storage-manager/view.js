/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
// View of the Game Storage Manager page. Runs in the VSA Core panel page and talks only to the panel's own address. All text is set with textContent.
(function () {
  'use strict';
  const PL = {
  "Where the space goes in the library folders you shared with modules. Read only: nothing here deletes, moves or changes a file.": "Gdzie idzie miejsce w folderach bibliotek, które udostępniłeś modułom. Tylko odczyt: nic tu nie usuwa, nie przenosi ani nie zmienia plików.",
  "Shared folders": "Udostępnione foldery",
  "none - run: vsa-idle file-root add NAME FOLDER": "brak - uruchom: vsa-idle file-root add NAZWA FOLDER",
  "Folder": "Folder",
  "Path inside the folder (optional)": "Ścieżka w folderze (opcjonalnie)",
  "Scan": "Skanuj",
  "Free space": "Wolne miejsce",
  "Total": "Razem",
  "at least": "co najmniej",
  "files": "plików",
  "Biggest folders": "Największe katalogi",
  "Types of files": "Rodzaje plików",
  "Largest files": "Największe pliki",
  "Large and not modified for a long time (to look at, not to delete here)": "Duże i dawno niezmieniane (do obejrzenia, nie do usuwania tutaj)",
  "Change since the last scan": "Zmiana od ostatniego skanu",
  "The scan was cut short by a limit": "Skan przerwany limitem",
  "History": "Historia",
  "Report": "Raport",
  "Not modified for (days)": "Niezmieniane od (dni)",
  "Minimum size (MB)": "Minimalny rozmiar (MB)",
  "Save": "Zapisz",
  "Saved.": "Zapisano.",
  "hidden": "ukryte"
};
  window.vsaCore.registerModule({
    id: 'game-storage-manager',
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

      container.insertBefore(p(T('Where the space goes in the library folders you shared with modules. Read only: nothing here deletes, moves or changes a file.'), 'hint'), container.firstChild);
      const sz = (b) => (b === null || b === undefined ? '?' : (b < 1048576 ? Math.round(b / 1024) + ' KB' : (b < 1073741824 ? (b / 1048576).toFixed(1) + ' MB' : (b / 1073741824).toFixed(2) + ' GB')));
      function showScan(r) {
        out.textContent = ''; const s = r.summary;
        out.appendChild(el('h3', null, r.key)); if (s.truncated) out.appendChild(p(T('The scan was cut short by a limit') + ': ' + s.truncated, 'note bad'));
        out.appendChild(p(T('Total') + ': ' + (s.totalIsAtLeast ? T('at least') + ' ' : '') + sz(s.totalBytes) + ' | ' + s.files + ' ' + T('files') + (s.hiddenSecrets.files ? ' | ' + T('hidden') + ': ' + s.hiddenSecrets.files : '')));
        if (r.growth) { out.appendChild(el('h4', null, T('Change since the last scan') + (r.previousAt ? ' (' + dt(r.previousAt) + ')' : ''))); if (!r.growth.comparable) out.appendChild(p(r.growth.reason, 'hint')); else { out.appendChild(p(sz(r.growth.totalDelta))); r.growth.rows.forEach((x) => out.appendChild(p(x.name + ': ' + (x.delta === null ? 'new ' : (x.delta > 0 ? '+' : '')) + sz(x.delta === null ? x.bytes : x.delta)))); } }
        out.appendChild(el('h4', null, T('Biggest folders'))); s.children.slice(0, 20).forEach((c) => out.appendChild(p(c.name + ': ' + sz(c.bytes) + ' (' + c.pct + '%) | ' + c.files + ' ' + T('files'))));
        out.appendChild(el('h4', null, T('Types of files'))); s.extensions.forEach((x) => out.appendChild(p(x.ext + ': ' + sz(x.bytes) + ' | ' + x.files)));
        out.appendChild(el('h4', null, T('Largest files'))); s.largest.forEach((x) => out.appendChild(p(x.path + ': ' + sz(x.size) + ' | ' + day(x.mtimeMs))));
        out.appendChild(el('h4', null, T('Large and not modified for a long time (to look at, not to delete here)'))); out.appendChild(p(s.candidates.note, 'hint')); s.candidates.items.forEach((x) => out.appendChild(p(x.path + ': ' + sz(x.size) + ' | ' + day(x.mtimeMs))));
        out.appendChild(btn(T('Report'), async () => { show(T('Report'), (await api.post('report', { key: r.key })).text); }));
      }
      async function draw() {
        const s = await api.get('state'); top.textContent = '';
        s.notes.forEach((n) => top.appendChild(p(n, 'hint')));
        top.appendChild(p(T('Shared folders') + ': ' + (s.roots.length ? s.roots.join(', ') : T('none - run: vsa-idle file-root add NAME FOLDER'))));
        if (s.disk) top.appendChild(p(T('Free space') + ': ' + sz(s.disk.freeBytes) + ' / ' + sz(s.disk.totalBytes) + ' (' + s.disk.volume + ')'));
        const rt = select(s.roots.length ? s.roots : ['']); const pa = input('', T('Path inside the folder (optional)'), 24);
        top.appendChild(row(rt, pa, btn(T('Scan'), async () => { say('...'); const r = await api.post('scan', { root: rt.value, path: pa.value }); say(''); showScan(r); })));
        top.appendChild(btn(T('History'), async () => { const h = await api.post('history', {}); out.textContent = ''; out.appendChild(el('h3', null, T('History'))); out.appendChild(p(h.note, 'hint')); h.entries.forEach((e) => out.appendChild(p(dt(e.t) + ' | ' + e.key + ' | ' + (e.complete ? '' : T('at least') + ' ') + sz(e.totalBytes)))); }));
        const sd = input(s.settings.staleDays, T('Not modified for (days)'), 6); const mb = input(s.settings.minCandidateMB, T('Minimum size (MB)'), 6);
        top.appendChild(row(sd, mb, btn(T('Save'), async () => { await api.post('settings', { settings: { staleDays: num(sd.value), minCandidateMB: num(mb.value) } }); say(T('Saved.')); await draw(); })));
      }

      draw().catch((e) => say(e.message, true));
    }
  });
})();
