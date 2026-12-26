(function () {
  'use strict';
  // Level 4 page. It never talks to the network itself: Refresh asks its own server.js, which asks the Network Broker. Text is written with textContent.
  window.vsaCore.registerModule({
    id: 'network-enabled',
    render(container, api) {
      const el = api.el;
      const msg = el('p', 'hint', ''); container.appendChild(msg);
      const input = el('input'); input.placeholder = 'AppID'; input.size = 12; container.appendChild(input);
      const out = el('p', null, '');
      const draw = (s) => { out.textContent = s.last ? s.last.appid + ': ' + (s.last.name || 'not found') + (s.last.isFree ? ' (free)' : '') : 'Nothing refreshed yet.'; msg.textContent = s.networkGranted ? (s.pausedUntil ? 'Paused by Core after a rate limit.' : 'Network granted.') : 'The network permission was not granted.'; };
      const b = el('button', null, 'Refresh'); b.type = 'button';
      b.addEventListener('click', () => api.post('refresh', { appid: Number(input.value) }).then(() => api.get('state')).then(draw).catch((e) => { msg.textContent = e.message; }));
      container.appendChild(b); container.appendChild(out);
      api.get('state').then(draw).catch((e) => { msg.textContent = e.message; });
    }
  });
})();
