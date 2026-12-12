/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
// View of the Game Save Manager page. Runs in the VSA Core panel page and talks only to the panel's own address. All text is set with textContent.
(function () {
  'use strict';
  const PL = {
  "Snapshots of save-game folders you shared with modules. The folders are only read; restoring writes into this module's own folder, never into the game folder.": "Migawki folderów z zapisami gier, które udostępniłeś modułom. Foldery są tylko czytane; przywracanie zapisuje do własnego folderu modułu, nigdy do folderu gry.",
  "Profiles": "Profile",
  "No profiles yet.": "Brak profili.",
  "Shared folders": "Udostępnione foldery",
  "none - run: vsa-idle file-root add NAME FOLDER": "brak - uruchom: vsa-idle file-root add NAZWA FOLDER",
  "Name": "Nazwa",
  "AppID (optional)": "AppID (opcjonalnie)",
  "System": "System",
  "Folder": "Folder",
  "Path inside the folder": "Ścieżka w folderze",
  "Note": "Notatka",
  "Save profile": "Zapisz profil",
  "Preview files": "Podgląd plików",
  "Take snapshot": "Zrób migawkę",
  "Passphrase (optional, 8+ characters)": "Hasło (opcjonalne, min. 8 znaków)",
  "Snapshots": "Migawki",
  "files": "plików",
  "sealed": "zaszyfrowana",
  "Verify": "Sprawdź",
  "Plan restore": "Plan przywrócenia",
  "Restore to my own folder": "Przywróć do własnego folderu",
  "I have read the conflicts": "Przeczytałem konflikty",
  "Delete snapshot": "Usuń migawkę",
  "Delete profile and its snapshots": "Usuń profil i jego migawki",
  "Saved.": "Zapisano.",
  "Deleted.": "Usunięto.",
  "Checksums match.": "Sumy kontrolne się zgadzają.",
  "Conflicts": "Konflikty",
  "Summary": "Podsumowanie",
  "Limit reached": "Osiągnięto limit"
};
  window.vsaCore.registerModule({
    id: 'game-save-manager',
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

      container.insertBefore(p(T('Snapshots of save-game folders you shared with modules. The folders are only read; restoring writes into this module\'s own folder, never into the game folder.'), 'hint'), container.firstChild);
      const kb = (b) => (b === null ? '?' : (b / 1024 < 1024 ? Math.round(b / 1024) + ' KB' : (b / 1048576).toFixed(1) + ' MB'));
      async function draw() {
        const s = await api.get('state'); top.textContent = '';
        if (s.damaged) top.appendChild(p('!', 'note bad'));
        s.notes.forEach((n) => top.appendChild(p(n, 'hint')));
        top.appendChild(p(T('Shared folders') + ': ' + (s.roots.length ? s.roots.join(', ') : T('none - run: vsa-idle file-root add NAME FOLDER'))));
        top.appendChild(el('h3', null, T('Profiles')));
        if (!s.profiles.length) top.appendChild(p(T('No profiles yet.')));
        s.profiles.forEach((pr) => {
          const box = el('details', 'card'); box.appendChild(el('summary', null, pr.name + ' | ' + pr.system + ' | ' + pr.root + '/' + pr.path + ' | ' + T('Snapshots') + ': ' + pr.snapshots.length));
          const pass = input('', T('Passphrase (optional, 8+ characters)'), 24); pass.type = 'password'; pass.autocomplete = 'off';
          box.appendChild(btn(T('Preview files'), async () => { const r = await api.post('preview', { id: pr.id }); out.textContent = ''; out.appendChild(el('h3', null, pr.name)); out.appendChild(p(r.note, 'hint')); if (r.truncated) out.appendChild(p(T('Limit reached') + ': ' + r.truncated, 'note bad')); r.files.forEach((f) => out.appendChild(p(f.path + ' | ' + kb(f.size) + ' | ' + dt(f.mtimeMs)))); }));
          box.appendChild(pass); box.appendChild(btn(T('Take snapshot'), async () => { const r = await api.post('snapshot', { id: pr.id, passphrase: pass.value }); pass.value = ''; say(T('Saved.') + ' ' + r.note); await draw(); }));
          pr.snapshots.forEach((sn) => {
            const line = p((sn.damaged ? '! ' : '') + sn.id + ' | ' + dt(sn.takenAt) + ' | ' + sn.fileCount + ' ' + T('files') + ' | ' + kb(sn.totalBytes) + (sn.sealed ? ' | ' + T('sealed') : '') + ' ');
            line.appendChild(btn(T('Verify'), async () => { const r = await api.post('verify', { id: pr.id, snapshot: sn.id, passphrase: pass.value }); say(r.ok ? T('Checksums match.') : r.problems.join('; '), !r.ok); }));
            line.appendChild(btn(T('Plan restore'), async () => { const r = await api.post('plan', { id: pr.id, snapshot: sn.id, passphrase: pass.value }); out.textContent = ''; out.appendChild(el('h3', null, T('Plan restore') + ' ' + sn.id)); out.appendChild(p(r.note, 'hint')); out.appendChild(p(T('Summary') + ': ' + JSON.stringify(r.summary))); if (r.conflicts) out.appendChild(p(T('Conflicts') + ': ' + r.conflicts, 'note bad')); r.rows.forEach((x) => out.appendChild(p(x.path + ' | ' + x.state + ' | ' + x.action))); }));
            const ack = el('input'); ack.type = 'checkbox'; const al = el('label', null, T('I have read the conflicts')); al.insertBefore(ack, al.firstChild);
            line.appendChild(al); line.appendChild(btn(T('Restore to my own folder'), async () => { const r = await api.post('restore', { id: pr.id, snapshot: sn.id, passphrase: pass.value, confirm: true, acknowledgeConflicts: ack.checked }); say(r.restoredTo + ': ' + r.note); }));
            line.appendChild(btn(T('Delete snapshot'), async () => { await api.post('snapshot/delete', { id: pr.id, snapshot: sn.id, confirm: true }); say(T('Deleted.')); await draw(); }));
            box.appendChild(line);
          });
          box.appendChild(btn(T('Delete profile and its snapshots'), async () => { await api.post('profile/delete', { id: pr.id, confirm: true }); say(T('Deleted.')); await draw(); }));
          top.appendChild(box);
        });
        const nm = input('', T('Name'), 20); const ap = input('', T('AppID (optional)'), 10); const sy = select(s.systems); const rt = select(s.roots.length ? s.roots : ['']); const pa = input('', T('Path inside the folder'), 24); const nt = input('', T('Note'), 20);
        top.appendChild(row(nm, ap, sy, rt, pa, nt, btn(T('Save profile'), async () => { await api.post('profile', { name: nm.value, appid: ap.value, system: sy.value, root: rt.value, path: pa.value, note: nt.value }); say(T('Saved.')); await draw(); })));
      }

      draw().catch((e) => say(e.message, true));
    }
  });
})();
