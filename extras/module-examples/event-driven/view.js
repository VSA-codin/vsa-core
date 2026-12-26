(function () {
  'use strict';
  // Level 3 page: the newest public events, read when you press Reload. Nothing is pushed into the page.
  window.vsaCore.registerModule({
    id: 'event-driven',
    render(container, api) {
      const el = api.el;
      const p = el('p', 'hint', ''); const list = el('div');
      const draw = (s) => { p.textContent = s.granted ? s.recent.length + ' recent public event(s).' : 'The events permission was not granted.'; list.textContent = ''; s.recent.forEach((e) => list.appendChild(el('div', null, e.at + '  ' + e.type + '  (' + e.source + ')'))); };
      const b = el('button', null, 'Reload'); b.type = 'button';
      b.addEventListener('click', () => api.get('state').then(draw).catch((e) => { p.textContent = e.message; }));
      container.appendChild(p); container.appendChild(b); container.appendChild(list);
      api.get('state').then(draw).catch((e) => { p.textContent = e.message; });
    }
  });
})();
