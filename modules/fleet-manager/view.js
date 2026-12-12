/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
// View of the Fleet Manager page. Runs in the VSA Core panel page and talks only to the panel's own address. All text is set with textContent.
(function () {
  'use strict';
  const PL = {
  "A register of your installations that you keep by hand. Core cannot pair with, read from or command another installation, so everything here is what you entered. Nothing is run on any device.": "Rejestr Twoich instalacji prowadzony ręcznie. Core nie potrafi łączyć się z inną instalacją, jej czytać ani nią sterować, więc wszystko tu jest tym, co wpisałeś. Nic nie jest uruchamiane na żadnym urządzeniu.",
  "Devices": "Urządzenia",
  "No devices.": "Brak urządzeń.",
  "Name": "Nazwa",
  "Role": "Rola",
  "Version (e.g. 0.98.0)": "Wersja (np. 0.98.0)",
  "Last seen (YYYY-MM-DD)": "Ostatnio widziane (RRRR-MM-DD)",
  "Note": "Notatka",
  "Add": "Dodaj",
  "Saved.": "Zapisano.",
  "desktop": "komputer",
  "vps": "VPS",
  "docker": "Docker",
  "other": "inne",
  "New key": "Nowy klucz",
  "Shown once. Copy it now; only a hash is kept.": "Pokazany raz. Skopiuj teraz; zachowywany jest tylko skrót.",
  "Revoke": "Unieważnij",
  "revoked": "unieważnione",
  "has a key": "ma klucz",
  "no key": "brak klucza",
  "Delete": "Usuń",
  "Deleted.": "Usunięto.",
  "Add snapshot (JSON: version, modules, settings)": "Dodaj zrzut (JSON: version, modules, settings)",
  "Label": "Etykieta",
  "Save snapshot": "Zapisz zrzut",
  "snapshots": "zrzutów",
  "Compare": "Porównaj",
  "First device": "Pierwsze urządzenie",
  "Second device": "Drugie urządzenie",
  "Update plan": "Plan aktualizacji",
  "Target version": "Wersja docelowa",
  "Show plan": "Pokaż plan",
  "Export CSV": "Eksportuj CSV",
  "same": "bez różnic",
  "Revoked reason": "Powód unieważnienia"
};
  window.vsaCore.registerModule({
    id: 'fleet-manager',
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

      async function draw() {
        const st = await api.get('state'); top.textContent = ''; out.textContent = '';
        top.appendChild(p(T('A register of your installations that you keep by hand. Core cannot pair with, read from or command another installation, so everything here is what you entered. Nothing is run on any device.'), 'hint'));
        st.notes.forEach((n) => top.appendChild(p(n, 'hint')));
        const nm = input('', T('Name'), 14); const rl = select(st.roles, (r) => T(r)); const vs = input('', T('Version (e.g. 0.98.0)'), 10); const ls = input('', T('Last seen (YYYY-MM-DD)'), 12); const nt = input('', T('Note'), 24);
        top.appendChild(row(nm, rl, vs, ls, nt, btn(T('Add'), async () => { await api.post('save', { name: nm.value, role: rl.value, version: vs.value || null, lastSeen: ls.value || null, note: nt.value }); say(T('Saved.')); await draw(); })));
        top.appendChild(el('h3', null, T('Devices')));
        if (!st.devices.length) top.appendChild(p(T('No devices.')));
        st.devices.forEach((d) => {
          top.appendChild(row(p(d.name + ' | ' + T(d.role) + ' | ' + (d.version || '?') + ' | ' + (d.lastSeen || '?') + ' | ' + (d.revoked ? T('revoked') : d.hasKey ? T('has a key') : T('no key')) + ' | ' + d.snapshots.length + ' ' + T('snapshots')),
            btn(T('New key'), async () => { const r = await api.post('key/create', { id: d.id, confirm: d.hasKey }); show(T('New key'), r.key + '\n' + T('Shown once. Copy it now; only a hash is kept.')); }),
            btn(T('Revoke'), async () => { await api.post('revoke', { id: d.id, confirm: true, reason: '' }); await draw(); }),
            btn(T('Delete'), async () => { await api.post('delete', { id: d.id, confirm: true }); say(T('Deleted.')); await draw(); })));
          if (!d.revoked) { const ta = area(T('Add snapshot (JSON: version, modules, settings)'), 2); const lb = input('', T('Label'), 14); top.appendChild(ta); top.appendChild(row(lb, btn(T('Save snapshot'), async () => { const r = await api.post('snapshot/add', { id: d.id, text: ta.value, label: lb.value }); say(T('Saved.') + (r.droppedSettings ? ' (' + r.droppedSettings + ' private-looking settings dropped)' : '')); await draw(); }))); }
        });
        const withSnap = st.devices.filter((d) => d.snapshots.length);
        if (withSnap.length >= 1) {
          const a = select(withSnap.map((d) => d.id), (id) => withSnap.find((d) => d.id === id).name); const b = select(withSnap.map((d) => d.id), (id) => withSnap.find((d) => d.id === id).name); if (withSnap.length > 1) b.selectedIndex = 1;
          top.appendChild(row(a, b, btn(T('Compare'), async () => { const r = await api.post('compare', { first: { id: a.value }, second: { id: b.value } }); const f = r.diff; const lines = []; if (f.version) lines.push('version: ' + f.version.join(' -> ')); f.modules.forEach((m) => lines.push('module ' + m.id + ': ' + m.change)); f.settings.forEach((s) => lines.push('setting ' + s.key + ': ' + s.change + (s.change === 'differs' ? ' (' + s.first + ' -> ' + s.second + ')' : ''))); show(r.first + ' vs ' + r.second, lines.join('\n') || T('same')); })));
        }
        const tv = input('', T('Target version'), 10);
        top.appendChild(row(tv, btn(T('Show plan'), async () => { const r = await api.post('plan', { target: tv.value }); show(T('Update plan'), r.plan.map((x) => x.name + ': ' + x.state + (x.steps.length ? '\n  - ' + x.steps.join('\n  - ') : '')).join('\n') + '\n' + r.note); }), btn(T('Export CSV'), async () => { show('fleet.csv', (await api.post('export', {})).text); })));
      }

      draw().catch((e) => say(e.message, true));
    }
  });
})();
