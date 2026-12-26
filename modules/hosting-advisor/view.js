/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
// View of the Hosting Advisor page. Runs in the VSA Core panel page and talks only to the panel's own address. All text is set with textContent.
(function () {
  'use strict';
  const PL = {
  "What the measurements of this machine say about how many accounts it can carry. Ranges, not promises; it only watches and never runs a test load.": "Co mówią pomiary tej maszyny o tym, ile kont udźwignie. Zakresy, nie obietnice; moduł tylko obserwuje i nigdy nie uruchamia obciążenia testowego.",
  "Samples": "Próbki",
  "Not enough data": "Za mało danych",
  "Memory of the machine used (%)": "Użyta pamięć maszyny (%)",
  "Memory of VSA Core (MB)": "Pamięć VSA Core (MB)",
  "CPU (%)": "CPU (%)",
  "Load per core": "Obciążenie na rdzeń",
  "Cost of one account (MB)": "Koszt jednego konta (MB)",
  "Base cost of the program (MB)": "Koszt bazowy programu (MB)",
  "Other programs (MB, upper)": "Inne programy (MB, górna granica)",
  "Profiles": "Profile",
  "Memory budget (MB)": "Budżet pamięci (MB)",
  "Accounts that fit": "Mieści się kont",
  "Suggested batch size": "Sugerowany batchSize",
  "Scenarios": "Scenariusze",
  "Memory used (%)": "Użyta pamięć (%)",
  "Take a sample now": "Pobierz próbkę teraz",
  "Sampling every (seconds)": "Próbkowanie co (sekundy)",
  "Switch on": "Włącz",
  "Save": "Zapisz",
  "Saved.": "Zapisano.",
  "Last problem": "Ostatni problem",
  "to": "do"
};
  window.vsaCore.registerModule({
    id: 'hosting-advisor',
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

      container.insertBefore(p(T('What the measurements of this machine say about how many accounts it can carry. Ranges, not promises; it only watches and never runs a test load.'), 'hint'), container.firstChild);
      const rng = (a, b) => (a === null || a === undefined ? '?' : (b === null || b === undefined ? '>= ' + a : a + ' ' + T('to') + ' ' + b));
      async function draw() {
        const s = await api.get('state'); top.textContent = ''; const a = s.analysis;
        s.notes.forEach((n) => top.appendChild(p(n, 'hint'))); if (s.lastError) top.appendChild(p(T('Last problem') + ': ' + s.lastError, 'note bad'));
        top.appendChild(p(T('Samples') + ': ' + a.sampleCount + ' (' + a.sinceDays + ' d)'));
        a.notes.forEach((n) => top.appendChild(p(n, 'hint')));
        if (!a.enough) top.appendChild(p(T('Not enough data'), 'note bad'));
        else {
          top.appendChild(p(T('Memory of the machine used (%)') + ': p50 ' + a.memory.usedPct.p50 + ', p95 ' + a.memory.usedPct.p95 + ', max ' + a.memory.usedPct.max + ' / ' + a.memory.totalMB + ' MB'));
          top.appendChild(p(T('Memory of VSA Core (MB)') + ': p50 ' + a.memory.vsaRssMB.p50 + ', p95 ' + a.memory.vsaRssMB.p95 + ', max ' + a.memory.vsaRssMB.max));
          top.appendChild(p(T('CPU (%)') + ': p50 ' + a.cpu.cpuPct.p50 + ', p95 ' + a.cpu.cpuPct.p95 + ' | ' + T('Load per core') + ': p50 ' + a.cpu.loadPerCore.p50 + ', p95 ' + a.cpu.loadPerCore.p95));
          if (a.perAccount) { top.appendChild(p(T('Cost of one account (MB)') + ': ' + (a.perAccount.method === 'regression' ? rng(a.perAccount.lowMB, a.perAccount.highMB) : '<= ' + a.perAccount.highMB) + ' (' + a.perAccount.method + ')')); top.appendChild(p(a.perAccount.basis, 'hint')); if (a.perAccount.baseMB !== null) top.appendChild(p(T('Base cost of the program (MB)') + ': ' + a.perAccount.baseMB)); }
          if (a.otherMB !== null) top.appendChild(p(T('Other programs (MB, upper)') + ': ' + a.otherMB));
          list(T('Profiles'), a.profiles, (x) => p(x.title + ': ' + T('Memory budget (MB)') + ' ' + x.budgetMB + (x.maxAccounts ? ' | ' + T('Accounts that fit') + ' ' + rng(x.maxAccounts.low, x.maxAccounts.high) : '') + (x.batchSize ? ' | ' + T('Suggested batch size') + ' ' + x.batchSize.suggested : '') + ' (' + x.note + ')'));
          list(T('Scenarios'), a.scenarios, (x) => p(x.accounts + ' | ' + T('Memory used (%)') + ' ' + rng(x.memUsedPct[0], x.memUsedPct[1]) + ' (' + x.note + ')'));
        }
        top.appendChild(btn(T('Take a sample now'), async () => { await api.post('sample', {}); await draw(); }));
        const iv = input(s.settings.sampleSeconds, T('Sampling every (seconds)'), 6); const en = el('input'); en.type = 'checkbox'; en.checked = s.settings.enabled; const lab = el('label', null, T('Switch on')); lab.insertBefore(en, lab.firstChild);
        top.appendChild(row(iv, lab, btn(T('Save'), async () => { await api.post('settings', { settings: { sampleSeconds: num(iv.value), enabled: en.checked } }); say(T('Saved.')); await draw(); })));
      }

      draw().catch((e) => say(e.message, true));
    }
  });
})();
