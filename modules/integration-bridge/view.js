/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
// View of the Local Integration Bridge page. Runs in the VSA Core panel page and talks only to the panel's own address. All text is set with textContent.
(function () {
  'use strict';
  const PL = {
  "Integrations that sign and verify messages. Nothing is delivered anywhere: Core has no destination broker yet. Integrations start switched off.": "Integracje, które podpisują i weryfikują wiadomości. Nic nie jest nigdzie dostarczane: Core nie ma jeszcze brokera adresatów. Integracje startują wyłączone.",
  "Integrations": "Integracje",
  "No integrations.": "Brak integracji.",
  "Name": "Nazwa",
  "Kind": "Rodzaj",
  "outgoing": "wychodząca",
  "incoming": "przychodząca",
  "Events (comma separated)": "Zdarzenia (po przecinku)",
  "Destination (a label for you, never used)": "Adresat (etykieta dla Ciebie, nieużywana)",
  "Create": "Utwórz",
  "Saved.": "Zapisano.",
  "New secret": "Nowy sekret",
  "Shown once. Copy it now.": "Pokazany raz. Skopiuj teraz.",
  "Switch on": "Włącz",
  "Switch off": "Wyłącz",
  "Delete": "Usuń",
  "Deleted.": "Usunięto.",
  "on": "włączona",
  "off": "wyłączona",
  "no secret": "brak sekretu",
  "has a secret": "ma sekret",
  "Event": "Zdarzenie",
  "Event data (JSON)": "Dane zdarzenia (JSON)",
  "Preview message": "Podgląd wiadomości",
  "Queue (not sent)": "Do kolejki (nie wysyłane)",
  "Verify a message": "Weryfikuj wiadomość",
  "Timestamp": "Znacznik czasu",
  "Nonce": "Nonce",
  "Signature": "Podpis",
  "Body": "Treść",
  "Verify": "Weryfikuj",
  "Valid.": "Poprawna.",
  "Refused": "Odrzucona",
  "History": "Historia",
  "Available events": "Dostępne zdarzenia"
};
  window.vsaCore.registerModule({
    id: 'integration-bridge',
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
        top.appendChild(p(T('Integrations that sign and verify messages. Nothing is delivered anywhere: Core has no destination broker yet. Integrations start switched off.'), 'hint'));
        st.notes.forEach((n) => top.appendChild(p(n, 'hint')));
        top.appendChild(p(T('Available events') + ': ' + st.events.join(', '), 'hint'));
        const nm = input('', T('Name'), 16); const kd = select(st.kinds, (k) => T(k)); const ev = input('', T('Events (comma separated)'), 36); const ds = input('', T('Destination (a label for you, never used)'), 24);
        top.appendChild(row(nm, kd, ev, ds, btn(T('Create'), async () => { await api.post('save', { name: nm.value, kind: kd.value, events: ev.value.split(',').map((x) => x.trim()).filter(Boolean), destination: ds.value }); say(T('Saved.')); await draw(); })));
        top.appendChild(el('h3', null, T('Integrations')));
        if (!st.integrations.length) top.appendChild(p(T('No integrations.')));
        st.integrations.forEach((i) => {
          top.appendChild(row(p(i.name + ' | ' + T(i.kind) + ' | ' + (i.enabled ? T('on') : T('off')) + ' | ' + (i.hasSecret ? T('has a secret') : T('no secret')) + ' | ' + i.events.join(', ')),
            btn(T('New secret'), async () => { const r = await api.post('secret/rotate', { id: i.id, confirm: true }); show(T('New secret'), r.secret + '\n' + T('Shown once. Copy it now.')); }),
            btn(i.enabled ? T('Switch off') : T('Switch on'), async () => { await api.post('enable', i.enabled ? { id: i.id, enabled: false } : { id: i.id, confirm: true }); await draw(); }),
            btn(T('Delete'), async () => { await api.post('delete', { id: i.id, confirm: true }); say(T('Deleted.')); await draw(); })));
          if (i.kind === 'outgoing') {
            const e = select(i.events); const d = input('{}', T('Event data (JSON)'), 28);
            top.appendChild(row(e, d, btn(T('Preview message'), async () => { const r = await api.post('preview', { id: i.id, event: e.value, data: JSON.parse(d.value) }); show(T('Preview message'), r.body + '\n' + JSON.stringify(r.headers, null, 2) + '\n' + r.note); }),
              btn(T('Queue (not sent)'), async () => { const r = await api.post('queue', { id: i.id, event: e.value, data: JSON.parse(d.value) }); show(T('Queue (not sent)'), r.reason); })));
          } else {
            const ts = input('', T('Timestamp'), 12); const nn = input('', T('Nonce'), 20); const sg = input('', T('Signature'), 24); const bd = area(T('Body'), 2);
            top.appendChild(row(ts, nn, sg)); top.appendChild(bd);
            top.appendChild(btn(T('Verify'), async () => { const r = await api.post('verify', { id: i.id, timestamp: ts.value, nonce: nn.value, signature: sg.value, body: bd.value }); say(r.ok ? T('Valid.') : T('Refused') + ': ' + r.reason, !r.ok); }));
          }
        });
        top.appendChild(btn(T('History'), async () => { const r = await api.post('history', {}); show(T('History'), r.history.map((h) => dt(h.at) + ' | ' + h.kind + (h.event ? ' | ' + h.event : '') + (h.status ? ' | ' + h.status : '') + (h.ok === undefined ? '' : ' | ' + (h.ok ? 'ok' : 'refused: ' + h.reason))).join('\n')); }));
      }

      draw().catch((e) => say(e.message, true));
    }
  });
})();
