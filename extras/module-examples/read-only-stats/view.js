(function () {
  'use strict';
  // Level 2 page: numbers from its own server.js, written with textContent.
  window.vsaCore.registerModule({
    id: 'read-only-stats',
    render(container, api) {
      const el = api.el;
      const p = el('p', 'hint', ''); const list = el('div'); container.appendChild(p); container.appendChild(list);
      api.get('state').then((s) => {
        p.textContent = s.accounts === null ? 'accountStatusRead was not granted.' : s.accounts + ' account(s), ' + s.withProblem + ' with a problem. Online minutes, last 7 days: ' + (s.onlineMinutes === null ? 'not granted' : s.onlineMinutes);
        s.days.forEach((d) => list.appendChild(el('div', null, d.day + '  ' + d.onlineMinutes + ' min')));
      }).catch((e) => { p.textContent = e.message; });
    }
  });
})();
