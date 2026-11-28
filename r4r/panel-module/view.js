/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
// View of the R4R bot page. Runs in the VSA Core panel page; talks only to the panel's own address.
// Text is always set with textContent, never as HTML.
(function () {
  'use strict';

  window.vsaCore.registerModule({
    id: 'r4r',
    // Texts in the languages of the panel. English is the source; the panel's own translations are used for the rest
    // (for example "Paused", "Resume", "Pause"). Translations were written without a native-speaker review.
    translations: {
    "pl": {
      "Loading.": "Wczytywanie.",
      "Running": "Działa",
      "The next hourly run does nothing until you resume.": "Następne cogodzinne uruchomienie nic nie zrobi, dopóki nie wznowisz.",
      "The bot runs every hour and comments on accounts that are ready ({n} h between comments).": "Bot działa co godzinę i komentuje z kont, które są gotowe ({n} godz. odstępu między komentarzami).",
      "No saved accounts.": "Brak zapisanych kont.",
      "Add accounts with the bot menu, then they show up here.": "Dodaj konta w menu bota, a pojawią się tutaj.",
      "Let the bot comment with {name}": "Pozwól botowi komentować z konta {name}",
      "never commented": "jeszcze nie komentowało",
      "less than an hour ago": "mniej niż godzinę temu",
      "{n} h ago": "{n} godz. temu",
      "{n} days ago": "{n} dni temu",
      "Guard stored": "Guard zapisany",
      "Account": "Konto",
      "Last comment": "Ostatni komentarz",
      "Steam Guard": "Steam Guard",
      "Next comment": "Następny komentarz",
      "No Guard secret": "Brak sekretu Guard",
      "Switched off": "Wyłączone",
      "Ready": "Gotowe",
      "Cooling down": "Odpoczywa",
      "Ready in {time}": "Gotowe za {time}",
      "Authenticator data stored on the server: shared secret {a}, identity secret {b}, revocation code {c}": "Dane uwierzytelniacza zapisane na serwerze: shared secret {a}, identity secret {b}, kod odwołania {c}",
      "yes": "tak",
      "no": "nie",
      "Steam Guard codes, and setting up Steam Guard, are on the 2FA page (turn it on with \"vsa-idle module enable twofa\"). Changes apply from the next hourly run; a run that is already going is not stopped.": "Kody Steam Guard i zakładanie Steam Guard są na stronie 2FA (włącz ją poleceniem „vsa-idle module enable twofa”). Zmiany działają od następnego godzinnego uruchomienia; trwające uruchomienie nie jest przerywane.",
      "Comment history": "Historia komentarzy",
      "Comments posted per day and by which account.": "Komentarze wysłane danego dnia i z którego konta.",
      "No comments have been recorded yet. The history starts with the first run after this update.": "Nie zapisano jeszcze żadnych komentarzy. Historia zaczyna się od pierwszego uruchomienia po tej aktualizacji.",
      "{n} posted": "wysłano: {n}",
      "{n} not posted by the comment filter": "odrzucone przez filtr: {n}",
      "{n} failed": "błędy: {n}",
      "Total per account": "Razem na konto",
      "Could not read the history.": "Nie udało się odczytać historii."
    },
    "de": {
      "Loading.": "Lädt.",
      "Running": "Läuft",
      "The next hourly run does nothing until you resume.": "Der nächste stündliche Lauf tut nichts, bis du fortsetzt.",
      "The bot runs every hour and comments on accounts that are ready ({n} h between comments).": "Der Bot läuft jede Stunde und kommentiert mit bereiten Konten ({n} Std. zwischen Kommentaren).",
      "No saved accounts.": "Keine gespeicherten Konten.",
      "Add accounts with the bot menu, then they show up here.": "Füge Konten über das Bot-Menü hinzu, dann erscheinen sie hier.",
      "Let the bot comment with {name}": "Bot darf mit {name} kommentieren",
      "never commented": "noch nie kommentiert",
      "less than an hour ago": "vor weniger als einer Stunde",
      "{n} h ago": "vor {n} Std.",
      "{n} days ago": "vor {n} Tagen",
      "Guard stored": "Guard gespeichert",
      "Account": "Konto",
      "Last comment": "Letzter Kommentar",
      "Steam Guard": "Steam Guard",
      "Next comment": "Nächster Kommentar",
      "No Guard secret": "Kein Guard-Geheimnis",
      "Switched off": "Ausgeschaltet",
      "Ready": "Bereit",
      "Cooling down": "Pausiert",
      "Ready in {time}": "Bereit in {time}",
      "Authenticator data stored on the server: shared secret {a}, identity secret {b}, revocation code {c}": "Auf dem Server gespeicherte Authenticator-Daten: Shared Secret {a}, Identity Secret {b}, Widerrufscode {c}",
      "yes": "ja",
      "no": "nein",
      "Steam Guard codes, and setting up Steam Guard, are on the 2FA page (turn it on with \"vsa-idle module enable twofa\"). Changes apply from the next hourly run; a run that is already going is not stopped.": "Steam-Guard-Codes und die Einrichtung von Steam Guard findest du auf der Seite 2FA (aktivieren mit „vsa-idle module enable twofa“). Änderungen gelten ab dem nächsten stündlichen Lauf; ein bereits laufender Lauf wird nicht gestoppt.",
      "Comment history": "Kommentarverlauf",
      "Comments posted per day and by which account.": "Gepostete Kommentare pro Tag und Konto.",
      "No comments have been recorded yet. The history starts with the first run after this update.": "Es wurden noch keine Kommentare erfasst. Der Verlauf beginnt mit dem ersten Lauf nach diesem Update.",
      "{n} posted": "{n} gepostet",
      "{n} not posted by the comment filter": "{n} vom Kommentarfilter abgelehnt",
      "{n} failed": "{n} fehlgeschlagen",
      "Total per account": "Gesamt pro Konto",
      "Could not read the history.": "Der Verlauf konnte nicht gelesen werden."
    },
    "ru": {
      "Loading.": "Загрузка.",
      "Running": "Работает",
      "The next hourly run does nothing until you resume.": "Следующий ежечасный запуск ничего не делает, пока вы не возобновите работу.",
      "The bot runs every hour and comments on accounts that are ready ({n} h between comments).": "Бот запускается каждый час и комментирует с готовых аккаунтов (интервал между комментариями: {n} ч).",
      "No saved accounts.": "Нет сохранённых аккаунтов.",
      "Add accounts with the bot menu, then they show up here.": "Добавьте аккаунты через меню бота, и они появятся здесь.",
      "Let the bot comment with {name}": "Разрешить боту комментировать с {name}",
      "never commented": "ещё не комментировал",
      "less than an hour ago": "менее часа назад",
      "{n} h ago": "{n} ч назад",
      "{n} days ago": "{n} дн. назад",
      "Guard stored": "Guard сохранён",
      "Account": "Аккаунт",
      "Last comment": "Последний комментарий",
      "Steam Guard": "Steam Guard",
      "Next comment": "Следующий комментарий",
      "No Guard secret": "Нет секрета Guard",
      "Switched off": "Выключен",
      "Ready": "Готов",
      "Cooling down": "Отдыхает",
      "Ready in {time}": "Готово через {time}",
      "Authenticator data stored on the server: shared secret {a}, identity secret {b}, revocation code {c}": "Данные аутентификатора на сервере: shared secret {a}, identity secret {b}, код отзыва {c}",
      "yes": "да",
      "no": "нет",
      "Steam Guard codes, and setting up Steam Guard, are on the 2FA page (turn it on with \"vsa-idle module enable twofa\"). Changes apply from the next hourly run; a run that is already going is not stopped.": "Коды Steam Guard и настройка Steam Guard находятся на странице 2FA (включается командой «vsa-idle module enable twofa»). Изменения действуют со следующего почасового запуска; уже идущий запуск не прерывается.",
      "Comment history": "История комментариев",
      "Comments posted per day and by which account.": "Комментарии по дням и по аккаунтам.",
      "No comments have been recorded yet. The history starts with the first run after this update.": "Комментарии ещё не записаны. История начинается с первого запуска после этого обновления.",
      "{n} posted": "отправлено: {n}",
      "{n} not posted by the comment filter": "отклонено фильтром: {n}",
      "{n} failed": "ошибок: {n}",
      "Total per account": "Всего по аккаунтам",
      "Could not read the history.": "Не удалось прочитать историю."
    },
    "es": {
      "Loading.": "Cargando.",
      "Running": "En marcha",
      "The next hourly run does nothing until you resume.": "La próxima ejecución horaria no hará nada hasta que reanudes.",
      "The bot runs every hour and comments on accounts that are ready ({n} h between comments).": "El bot se ejecuta cada hora y comenta con las cuentas que están listas ({n} h entre comentarios).",
      "No saved accounts.": "No hay cuentas guardadas.",
      "Add accounts with the bot menu, then they show up here.": "Añade cuentas con el menú del bot y aparecerán aquí.",
      "Let the bot comment with {name}": "Permitir que el bot comente con {name}",
      "never commented": "nunca ha comentado",
      "less than an hour ago": "hace menos de una hora",
      "{n} h ago": "hace {n} h",
      "{n} days ago": "hace {n} días",
      "Guard stored": "Guard guardado",
      "Account": "Cuenta",
      "Last comment": "Último comentario",
      "Steam Guard": "Steam Guard",
      "Next comment": "Próximo comentario",
      "No Guard secret": "Sin secreto de Guard",
      "Switched off": "Desactivada",
      "Ready": "Lista",
      "Cooling down": "En espera",
      "Ready in {time}": "Listo en {time}",
      "Authenticator data stored on the server: shared secret {a}, identity secret {b}, revocation code {c}": "Datos del autenticador guardados en el servidor: shared secret {a}, identity secret {b}, código de revocación {c}",
      "yes": "sí",
      "no": "no",
      "Steam Guard codes, and setting up Steam Guard, are on the 2FA page (turn it on with \"vsa-idle module enable twofa\"). Changes apply from the next hourly run; a run that is already going is not stopped.": "Los códigos de Steam Guard y su configuración están en la página 2FA (actívala con «vsa-idle module enable twofa»). Los cambios se aplican desde la próxima ejecución horaria; una ejecución ya en curso no se detiene.",
      "Comment history": "Historial de comentarios",
      "Comments posted per day and by which account.": "Comentarios publicados por día y por cuenta.",
      "No comments have been recorded yet. The history starts with the first run after this update.": "Todavía no se ha registrado ningún comentario. El historial empieza con la primera ejecución tras esta actualización.",
      "{n} posted": "{n} publicados",
      "{n} not posted by the comment filter": "{n} descartados por el filtro",
      "{n} failed": "{n} fallidos",
      "Total per account": "Total por cuenta",
      "Could not read the history.": "No se pudo leer el historial."
    },
    "fr": {
      "Loading.": "Chargement.",
      "Running": "En marche",
      "The next hourly run does nothing until you resume.": "La prochaine exécution horaire ne fera rien tant que vous ne reprenez pas.",
      "The bot runs every hour and comments on accounts that are ready ({n} h between comments).": "Le bot s'exécute chaque heure et commente avec les comptes prêts ({n} h entre les commentaires).",
      "No saved accounts.": "Aucun compte enregistré.",
      "Add accounts with the bot menu, then they show up here.": "Ajoutez des comptes via le menu du bot, ils apparaîtront ici.",
      "Let the bot comment with {name}": "Autoriser le bot à commenter avec {name}",
      "never commented": "n'a jamais commenté",
      "less than an hour ago": "il y a moins d'une heure",
      "{n} h ago": "il y a {n} h",
      "{n} days ago": "il y a {n} jours",
      "Guard stored": "Guard enregistré",
      "Account": "Compte",
      "Last comment": "Dernier commentaire",
      "Steam Guard": "Steam Guard",
      "Next comment": "Prochain commentaire",
      "No Guard secret": "Pas de secret Guard",
      "Switched off": "Désactivé",
      "Ready": "Prêt",
      "Cooling down": "En pause",
      "Ready in {time}": "Prêt dans {time}",
      "Authenticator data stored on the server: shared secret {a}, identity secret {b}, revocation code {c}": "Données de l'authentificateur stockées sur le serveur : shared secret {a}, identity secret {b}, code de révocation {c}",
      "yes": "oui",
      "no": "non",
      "Steam Guard codes, and setting up Steam Guard, are on the 2FA page (turn it on with \"vsa-idle module enable twofa\"). Changes apply from the next hourly run; a run that is already going is not stopped.": "Les codes Steam Guard et leur configuration se trouvent sur la page 2FA (activez-la avec « vsa-idle module enable twofa »). Les changements s'appliquent dès la prochaine exécution horaire ; une exécution déjà en cours n'est pas interrompue.",
      "Comment history": "Historique des commentaires",
      "Comments posted per day and by which account.": "Commentaires publiés par jour et par compte.",
      "No comments have been recorded yet. The history starts with the first run after this update.": "Aucun commentaire n'a encore été enregistré. L'historique commence à la première exécution après cette mise à jour.",
      "{n} posted": "{n} publiés",
      "{n} not posted by the comment filter": "{n} écartés par le filtre",
      "{n} failed": "{n} échecs",
      "Total per account": "Total par compte",
      "Could not read the history.": "Impossible de lire l'historique."
    }
  },
    render(container, api) {
      const el = api.el;
      const statusBox = el('article', 'lane');
      const listBox = el('div');
      const noteBox = el('p', 'hint');
      const historyBox = el('article', 'lane');
      container.appendChild(statusBox);
      container.appendChild(listBox);
      container.appendChild(historyBox);
      container.appendChild(noteBox);

      const NOTE = 'Steam Guard codes, and setting up Steam Guard, are on the 2FA page (turn it on with "vsa-idle module enable twofa"). Changes apply from the next hourly run; a run that is already going is not stopped.';

      let busy = false;
      let current = null;
      let failure = '';
      let history = null;
      let historyFailure = '';

      function age(hours) {
        if (hours === null) return api.t('never commented');
        if (hours < 1) return api.t('less than an hour ago');
        if (hours < 48) return api.t('{n} h ago', { n: hours });
        return api.t('{n} days ago', { n: Math.floor(hours / 24) });
      }

      function draw() {
        statusBox.textContent = '';
        listBox.textContent = '';
        noteBox.textContent = api.t(NOTE);
        drawHistory();
        if (!current) {
          statusBox.appendChild(el('span', 'state', failure || api.t('Loading.')));
          return;
        }

        const top = el('header', 'lane-head');
        top.appendChild(el('span', 'lamp ' + (current.paused ? 'paused' : 'online')));
        top.appendChild(el('h3', null, current.paused ? api.t('Paused') : api.t('Running')));
        top.appendChild(el('span', 'state', current.paused
          ? api.t('The next hourly run does nothing until you resume.')
          : api.t('The bot runs every hour and comments on accounts that are ready ({n} h between comments).', { n: current.cooldownHours })));
        const toggle = el('button', current.paused ? 'primary' : '', current.paused ? api.t('Resume') : api.t('Pause'));
        toggle.type = 'button';
        toggle.disabled = busy;
        toggle.addEventListener('click', () => send('paused', { paused: !current.paused }));
        top.appendChild(toggle);
        statusBox.appendChild(top);

        if (failure) statusBox.appendChild(el('p', 'note bad', failure));
        current.problems.forEach((p) => statusBox.appendChild(el('p', 'note bad', p)));

        if (current.accounts.length === 0 && current.problems.length === 0) {
          const empty = el('div', 'empty');
          api.bold(empty, api.t('No saved accounts.') + ' ');
          empty.appendChild(document.createTextNode(api.t('Add accounts with the bot menu, then they show up here.')));
          listBox.appendChild(empty);
          return;
        }

        const list = el('ul', 'r4r-table');
        const header = el('li', 'head');
        header.appendChild(el('span', null, ''));
        [api.t('Account'), api.t('Last comment'), api.t('Steam Guard'), api.t('Next comment')].forEach((h) => header.appendChild(el('span', null, h)));
        list.appendChild(header);
        current.accounts.forEach((a) => {
          const li = el('li');
          const box = el('input');
          box.type = 'checkbox';
          box.checked = a.enabled;
          box.disabled = busy;
          box.setAttribute('aria-label', api.t('Let the bot comment with {name}', { name: a.label }));
          box.addEventListener('change', () => send('account', { steamId: a.steamId, enabled: box.checked }));
          li.appendChild(box);
          li.appendChild(el('span', 'name', a.label));
          li.appendChild(el('span', 'hours', age(a.lastCommentHoursAgo)));
          li.appendChild(el('span', 'drops', a.authenticator.sharedSecret ? api.t('Guard stored') : api.t('No Guard secret')));
          li.appendChild(el('span', 'tag ' + (a.enabled && a.ready ? 'on' : ''), !a.enabled ? api.t('Switched off') : (a.ready ? api.t('Ready') : (typeof a.cooldownMinutesLeft === 'number' ? api.t('Ready in {time}', { time: api.duration(a.cooldownMinutesLeft * 60000) }) : api.t('Cooling down')))));
          const yn = (flag) => (flag ? api.t('yes') : api.t('no'));
          li.title = api.t('Authenticator data stored on the server: shared secret {a}, identity secret {b}, revocation code {c}', {
            a: yn(a.authenticator.sharedSecret), b: yn(a.authenticator.identitySecret), c: yn(a.authenticator.revocationCode)
          });
          list.appendChild(li);
        });
        listBox.appendChild(list);
      }


      // Comments per day: the day follows the time zone chosen in the panel. Each day shows a bar (posted comments)
      // and which account posted how many.
      function dayKey(ms) {
        return new Intl.DateTimeFormat('en-CA', { timeZone: api.timeZone() || undefined, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
      }

      function dayLabel(key) {
        const [y, m, d] = key.split('-').map(Number);
        return new Intl.DateTimeFormat(api.language(), { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(Date.UTC(y, m - 1, d, 12)));
      }

      function drawHistory() {
        historyBox.textContent = '';
        const head = el('header', 'lane-head');
        head.appendChild(el('h3', null, api.t('Comment history')));
        head.appendChild(el('span', 'state', api.t('Comments posted per day and by which account.')));
        historyBox.appendChild(head);

        if (historyFailure) { historyBox.appendChild(el('p', 'note bad', historyFailure)); return; }
        if (!history) return;
        if (history.rows.length === 0) { historyBox.appendChild(el('p', 'note', api.t('No comments have been recorded yet. The history starts with the first run after this update.'))); return; }

        const days = new Map();
        const totals = new Map();
        history.rows.forEach((r) => {
          const key = dayKey(r.ts);
          const day = days.get(key) || { posted: 0, skipped: 0, failed: 0, by: new Map() };
          day.posted += r.posted; day.skipped += r.skipped; day.failed += r.failed;
          if (r.posted > 0) day.by.set(r.label, (day.by.get(r.label) || 0) + r.posted);
          days.set(key, day);
          totals.set(r.label, (totals.get(r.label) || 0) + r.posted);
        });

        const keys = [...days.keys()].sort().reverse().slice(0, 14);
        const most = Math.max(1, ...keys.map((k) => days.get(k).posted));
        const list = el('ul', 'hist-list');
        keys.forEach((key) => {
          const day = days.get(key);
          const li = el('li');
          li.appendChild(el('span', 'hist-day', dayLabel(key)));
          const bar = el('span', 'hist-bar');
          const fill = el('i');
          fill.style.width = Math.round((day.posted / most) * 100) + '%';
          bar.appendChild(fill);
          li.appendChild(bar);
          li.appendChild(el('b', 'hist-n', api.t('{n} posted', { n: day.posted })));
          const detail = [...day.by.entries()].sort((a, b) => b[1] - a[1]).map(([label, n]) => label + ' ×' + n);
          if (day.skipped) detail.push(api.t('{n} not posted by the comment filter', { n: day.skipped }));
          if (day.failed) detail.push(api.t('{n} failed', { n: day.failed }));
          if (detail.length) li.appendChild(el('span', 'hist-who', detail.join(' · ')));
          list.appendChild(li);
        });
        historyBox.appendChild(list);

        const sums = [...totals.entries()].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
        if (sums.length) {
          historyBox.appendChild(el('p', 'note', api.t('Total per account') + ': ' + sums.map(([label, n]) => label + ' ' + n).join(', ')));
        }
      }

      async function load() {
        try { current = await api.get('state'); failure = ''; } catch (e) { failure = e.message; }
        try { history = await api.get('history'); historyFailure = ''; } catch (e) { historyFailure = api.t('Could not read the history.'); }
        draw();
      }

      async function send(route, body) {
        busy = true;
        draw();
        try { current = await api.post(route, body); failure = ''; } catch (e) { failure = e.message; }
        busy = false;
        draw();
      }

      if (typeof api.onLanguageChange === 'function') api.onLanguageChange(draw);
      load();
      setInterval(() => { if (!busy && api.visible()) load(); }, 10000);
    }
  });
})();
