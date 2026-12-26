(function () {
  'use strict';
  // The page runs in a sandboxed frame: it can only talk to its own server.js through api.get / api.post. Write text with textContent, never HTML.
  window.vsaCore.registerModule({
    id: 'hello-module',
    render(container, api) {
      const p = api.el('p', 'hint', '');
      container.appendChild(p);
      api.get('state').then((s) => { p.textContent = s.message + (s.counter !== undefined ? ' (counter ' + s.counter + ')' : ''); }).catch((e) => { p.textContent = e.message; });
    }
  });
})();
