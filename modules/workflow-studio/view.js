/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
// View of the Workflow Studio page. Runs in the VSA Core panel page and talks only to the panel's own address. All text is set with textContent.
(function () {
  'use strict';
  const PL = {
  "Local workflows: an event, conditions and safe actions. They are checked and simulated here; nothing is applied to your accounts or configuration.": "Lokalne przepływy: zdarzenie, warunki i bezpieczne akcje. Są tu sprawdzane i symulowane; nic nie jest stosowane do twoich kont ani konfiguracji.",
  "Workflows": "Przepływy",
  "No workflows yet.": "Brak przepływów.",
  "Name": "Nazwa",
  "Event": "Zdarzenie",
  "Conditions": "Warunki",
  "Actions": "Akcje",
  "Field": "Pole",
  "Operator": "Operator",
  "Value": "Wartość",
  "Add condition": "Dodaj warunek",
  "Action": "Akcja",
  "Text": "Tekst",
  "Add action": "Dodaj akcję",
  "Max runs per hour": "Maks. uruchomień na godzinę",
  "Check": "Sprawdź",
  "Save workflow": "Zapisz przepływ",
  "Templates": "Szablony",
  "Use": "Użyj",
  "Switch on": "Włącz",
  "Switch off": "Wyłącz",
  "Delete": "Usuń",
  "Simulate": "Symuluj",
  "Simulate and record": "Symuluj i zapisz",
  "Matched": "Pasuje",
  "Not matched": "Nie pasuje",
  "Planned": "Zaplanowane",
  "Run history": "Historia uruchomień",
  "Outbox": "Skrzynka wyjściowa",
  "Approve": "Zatwierdź",
  "Reject": "Odrzuć",
  "Saved.": "Zapisano.",
  "Deleted.": "Usunięto.",
  "Valid.": "Poprawny.",
  "this workflow is switched off": "ten przepływ jest wyłączony",
  "rate limit reached": "osiągnięto limit",
  "Current draft": "Bieżący szkic"
};
  window.vsaCore.registerModule({
    id: 'workflow-studio',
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

      container.insertBefore(p(T('Local workflows: an event, conditions and safe actions. They are checked and simulated here; nothing is applied to your accounts or configuration.'), 'hint'), container.firstChild);
      let draft = { name: '', trigger: { event: '' }, conditions: [], actions: [], rateLimit: { maxPerHour: 6 } };
      async function draw() {
        const s = await api.get('state'); top.textContent = '';
        s.notes.forEach((n) => top.appendChild(p(n, 'hint')));
        top.appendChild(el('h3', null, T('Workflows')));
        if (!s.workflows.length) top.appendChild(p(T('No workflows yet.')));
        s.workflows.forEach((w) => {
          const box = el('details', 'card'); box.appendChild(el('summary', null, w.name + ' | ' + w.trigger.event + ' | ' + (w.enabled ? 'on' : 'off') + ' | ' + w.rate.recent + '/' + w.rateLimit.maxPerHour));
          w.conditions.forEach((c) => box.appendChild(p(c.field + ' ' + c.op + ' ' + JSON.stringify(c.value), 'hint'))); w.actions.forEach((a) => box.appendChild(p(a.type + ': ' + JSON.stringify(a.params), 'hint')));
          const result = el('div', '');
          const sim = (record) => async () => { const r = await api.post('simulate', { id: w.id, record }); result.textContent = ''; result.appendChild(p((r.matched ? T('Matched') : T('Not matched')) + (r.entry.skipped ? ' - ' + T('this workflow is switched off') : '') + (r.entry.rateLimited ? ' - ' + T('rate limit reached') : ''))); r.reasons.forEach((x) => result.appendChild(p(x, 'hint'))); r.planned.forEach((x) => result.appendChild(p(T('Planned') + ': ' + x.type + ' - ' + x.text + (x.needsApproval ? ' (approval)' : '')))); if (record) await 0; };
          box.appendChild(btn(T('Simulate'), sim(false))); box.appendChild(btn(T('Simulate and record'), async () => { await sim(true)(); }));
          box.appendChild(btn(w.enabled ? T('Switch off') : T('Switch on'), async () => { await api.post('enable', { id: w.id, enabled: !w.enabled }); await draw(); }));
          box.appendChild(btn(T('Delete'), async () => { await api.post('delete', { id: w.id }); say(T('Deleted.')); await draw(); }));
          box.appendChild(result); top.appendChild(box);
        });
        top.appendChild(el('h4', null, T('Templates')));
        s.templates.forEach((t) => top.appendChild(row(p(t.title), btn(T('Use'), async () => { draft = JSON.parse(JSON.stringify(t.workflow)); await draw(); }))));
        top.appendChild(el('h3', null, T('Current draft')));
        const nm = input(draft.name, T('Name'), 24); const ev = select([''].concat(s.events.map((e) => e.type))); ev.value = draft.trigger.event; const mx = input(draft.rateLimit.maxPerHour, T('Max runs per hour'), 4);
        top.appendChild(row(nm, ev, mx));
        const sync = () => { draft.name = nm.value; draft.trigger.event = ev.value; draft.rateLimit.maxPerHour = num(mx.value); };
        top.appendChild(el('h4', null, T('Conditions'))); draft.conditions.forEach((c) => top.appendChild(p(c.field + ' ' + c.op + ' ' + JSON.stringify(c.value), 'hint')));
        const cf = input('', T('Field') + ' data.appid', 18); const co = select(s.operators); const cv = input('', T('Value'), 10);
        top.appendChild(row(cf, co, cv, btn(T('Add condition'), async () => { sync(); let v = cv.value; if (/^\d+$/.test(v)) v = Number(v); else if (v === 'true') v = true; else if (v === 'false') v = false; if (co.value === 'in') v = String(cv.value).split(',').map((x) => (/^\d+$/.test(x.trim()) ? Number(x) : x.trim())); draft.conditions.push({ field: cf.value, op: co.value, value: v }); await draw(); })));
        top.appendChild(el('h4', null, T('Actions'))); draft.actions.forEach((a) => top.appendChild(p(a.type + ': ' + JSON.stringify(a.params), 'hint')));
        const at = select(s.actions.map((a) => a.type), (v) => v); const tx = input('', T('Text') + ' {account} {data.appid}', 36);
        top.appendChild(row(at, tx, btn(T('Add action'), async () => { sync(); const def = s.actions.find((a) => a.type === at.value); const params = {}; def.params.forEach((k) => { params[k] = tx.value; }); draft.actions.push({ type: at.value, params }); await draw(); })));
        top.appendChild(btn(T('Check'), async () => { sync(); await api.post('validate', { workflow: draft }); say(T('Valid.')); }));
        top.appendChild(btn(T('Save workflow'), async () => { sync(); await api.post('save', { workflow: draft }); say(T('Saved.')); draft = { name: '', trigger: { event: '' }, conditions: [], actions: [], rateLimit: { maxPerHour: 6 } }; await draw(); }));
        top.appendChild(btn(T('Run history'), async () => { const r = await api.post('runs', {}); out.textContent = ''; out.appendChild(el('h3', null, T('Run history'))); out.appendChild(p(r.note, 'hint')); r.runs.forEach((x) => out.appendChild(p(dt(x.t) + ' | ' + x.name + ' | ' + x.event + ' | ' + (x.matched ? 'matched' : 'no match') + ' | ' + x.mode))); }));
        top.appendChild(btn(T('Outbox'), async () => { const r = await api.post('outbox', {}); out.textContent = ''; out.appendChild(el('h3', null, T('Outbox'))); out.appendChild(p(r.note, 'hint')); r.items.forEach((x) => { const line = p(dt(x.t) + ' | ' + x.type + ' | ' + x.status + ' | ' + JSON.stringify(x.params || x.note || '') + ' '); if (x.status === 'waiting-for-approval' && !x.decided) { line.appendChild(btn(T('Approve'), async () => { await api.post('outbox/decide', { ref: x.ref, decision: 'approved' }); say(T('Saved.')); })); line.appendChild(btn(T('Reject'), async () => { await api.post('outbox/decide', { ref: x.ref, decision: 'rejected' }); say(T('Saved.')); })); } out.appendChild(line); }); }));
      }

      draw().catch((e) => say(e.message, true));
    }
  });
})();
