/**
 * Owner: VSA
 * Discord: ._vsa
 * GitHub: https://github.com/VSA-codin
 */
// SPDX-License-Identifier: MIT
// View of the 2FA page. Runs in the VSA Core panel page; talks only to the panel's own address.
// Text is always set with textContent, never as HTML. Translations were written without a native-speaker review.
(function () {
  'use strict';

  window.vsaCore.registerModule({
    id: 'twofa',
    translations: {
    "pl": {
      "Loading.": "Wczytywanie.",
      "Steam Guard codes": "Kody Steam Guard",
      "Copy code": "Kopiuj kod",
      "Could not copy.": "Nie udało się skopiować.",
      "Steam profile {n}": "Profil Steam {n}",
      "Copied.": "Skopiowano.",
      "No account has a Guard secret stored yet.": "Żadne konto nie ma jeszcze zapisanego sekretu Guard.",
      "Could not read the codes.": "Nie udało się odczytać kodów.",
      "Copy the code of {name}": "Kopiuj kod konta {name}",
      "Set up Steam Guard": "Załóż Steam Guard",
      "Accounts without Steam Guard that are signed in here can get an authenticator. Steam sends an activation code by SMS or e-mail; type it here to finish. The secret is saved on the machine that runs this program (the server, or your computer). Signing the account in for this can briefly interrupt its idling.": "Konta bez Steam Guard, które są tu zalogowane, mogą dostać authenticator. Steam wysyła kod aktywacyjny SMS-em lub e-mailem; wpisz go tutaj, żeby dokończyć. Sekret zapisuje się na maszynie, na której działa program (serwer albo twój komputer). Logowanie konta w tym celu może na chwilę przerwać jego idlowanie.",
      "Set up": "Załóż",
      "No account is waiting for a Steam Guard set-up.": "Żadne konto nie czeka na założenie Steam Guard.",
      "Activation code": "Kod aktywacyjny",
      "Finish": "Zakończ",
      "Cancel": "Anuluj",
      "Steam sent an activation code (phone ending {hint}, or e-mail). Type it below.": "Steam wysłał kod aktywacyjny (telefon kończący się na {hint} lub e-mail). Wpisz go poniżej.",
      "Steam sent an activation code to the phone or e-mail of the account. Type it below.": "Steam wysłał kod aktywacyjny na telefon lub e-mail konta. Wpisz go poniżej.",
      "Steam Guard is now set up. The secret is saved on this machine. Back up the secrets file (~/.config/r4r/steam-2fa.json) somewhere safe: it also holds the revocation code.": "Steam Guard jest już założony. Sekret zapisano na tej maszynie. Zrób kopię pliku z sekretami (~/.config/r4r/steam-2fa.json) w bezpiecznym miejscu: jest w nim też kod odzyskiwania.",
      "Working.": "Pracuję.",
      "Set-up cancelled.": "Zakładanie anulowane.",
      "Set up Steam Guard on this account? Steam will send an activation code by SMS or e-mail. The account is signed in for this, which can briefly interrupt its idling.": "Skonfigurować Steam Guard na tym koncie? Steam wyśle kod aktywacyjny SMS-em lub e-mailem. Konto zostanie w tym celu zalogowane, co może na chwilę przerwać jego idlowanie.",
      "Secrets are stored only for accounts on this machine. Codes are never shown: Copy puts the current code on the clipboard. Anyone signed in to the panel can copy the codes.": "Sekrety są zapisywane tylko dla kont na tej maszynie. Kody nigdy nie są pokazywane: Kopiuj wkłada aktualny kod do schowka. Każdy zalogowany do panelu może skopiować kody."
    },
    "de": {
      "Loading.": "Lädt.",
      "Steam Guard codes": "Steam-Guard-Codes",
      "Copy code": "Code kopieren",
      "Could not copy.": "Kopieren nicht möglich.",
      "Steam profile {n}": "Steam-Profil {n}",
      "Copied.": "Kopiert.",
      "No account has a Guard secret stored yet.": "Noch kein Konto hat ein gespeichertes Guard-Geheimnis.",
      "Could not read the codes.": "Die Codes konnten nicht gelesen werden.",
      "Copy the code of {name}": "Code von {name} kopieren",
      "Set up Steam Guard": "Steam Guard einrichten",
      "Accounts without Steam Guard that are signed in here can get an authenticator. Steam sends an activation code by SMS or e-mail; type it here to finish. The secret is saved on the machine that runs this program (the server, or your computer). Signing the account in for this can briefly interrupt its idling.": "Konten ohne Steam Guard, die hier angemeldet sind, können einen Authenticator bekommen. Steam sendet einen Aktivierungscode per SMS oder E-Mail; gib ihn hier zum Abschluss ein. Das Geheimnis wird auf dem Rechner gespeichert, auf dem das Programm läuft (Server oder dein Computer). Die Anmeldung des Kontos dafür kann das Idlen kurz unterbrechen.",
      "Set up": "Einrichten",
      "No account is waiting for a Steam Guard set-up.": "Kein Konto wartet auf die Einrichtung von Steam Guard.",
      "Activation code": "Aktivierungscode",
      "Finish": "Abschließen",
      "Cancel": "Abbrechen",
      "Steam sent an activation code (phone ending {hint}, or e-mail). Type it below.": "Steam hat einen Aktivierungscode gesendet (Telefon mit Endung {hint} oder E-Mail). Gib ihn unten ein.",
      "Steam sent an activation code to the phone or e-mail of the account. Type it below.": "Steam hat einen Aktivierungscode an Telefon oder E-Mail des Kontos gesendet. Gib ihn unten ein.",
      "Steam Guard is now set up. The secret is saved on this machine. Back up the secrets file (~/.config/r4r/steam-2fa.json) somewhere safe: it also holds the revocation code.": "Steam Guard ist jetzt eingerichtet. Das Geheimnis ist auf diesem Rechner gespeichert. Sichere die Geheimnisdatei (~/.config/r4r/steam-2fa.json) an einem sicheren Ort: sie enthält auch den Widerrufscode.",
      "Working.": "Wird bearbeitet.",
      "Set-up cancelled.": "Einrichtung abgebrochen.",
      "Set up Steam Guard on this account? Steam will send an activation code by SMS or e-mail. The account is signed in for this, which can briefly interrupt its idling.": "Steam Guard für dieses Konto einrichten? Steam sendet einen Aktivierungscode per SMS oder E-Mail. Das Konto wird dafür angemeldet, was das Idlen kurz unterbrechen kann.",
      "Secrets are stored only for accounts on this machine. Codes are never shown: Copy puts the current code on the clipboard. Anyone signed in to the panel can copy the codes.": "Geheimnisse werden nur für Konten auf diesem Rechner gespeichert. Codes werden nie angezeigt: Kopieren legt den aktuellen Code in die Zwischenablage. Jeder, der im Panel angemeldet ist, kann die Codes kopieren."
    },
    "ru": {
      "Loading.": "Загрузка.",
      "Steam Guard codes": "Коды Steam Guard",
      "Copy code": "Копировать код",
      "Could not copy.": "Не удалось скопировать.",
      "Steam profile {n}": "Профиль Steam {n}",
      "Copied.": "Скопировано.",
      "No account has a Guard secret stored yet.": "Ни у одного аккаунта пока нет сохранённого секрета Guard.",
      "Could not read the codes.": "Не удалось прочитать коды.",
      "Copy the code of {name}": "Копировать код аккаунта {name}",
      "Set up Steam Guard": "Настроить Steam Guard",
      "Accounts without Steam Guard that are signed in here can get an authenticator. Steam sends an activation code by SMS or e-mail; type it here to finish. The secret is saved on the machine that runs this program (the server, or your computer). Signing the account in for this can briefly interrupt its idling.": "Аккаунты без Steam Guard, выполнившие здесь вход, могут получить аутентификатор. Steam отправляет код активации по SMS или e-mail; введите его здесь для завершения. Секрет сохраняется на машине, где работает программа (сервер или ваш компьютер). Вход в аккаунт для этого может ненадолго прервать его фарм.",
      "Set up": "Настроить",
      "No account is waiting for a Steam Guard set-up.": "Ни один аккаунт не ждёт настройки Steam Guard.",
      "Activation code": "Код активации",
      "Finish": "Завершить",
      "Cancel": "Отмена",
      "Steam sent an activation code (phone ending {hint}, or e-mail). Type it below.": "Steam отправил код активации (телефон, оканчивающийся на {hint}, или e-mail). Введите его ниже.",
      "Steam sent an activation code to the phone or e-mail of the account. Type it below.": "Steam отправил код активации на телефон или e-mail аккаунта. Введите его ниже.",
      "Steam Guard is now set up. The secret is saved on this machine. Back up the secrets file (~/.config/r4r/steam-2fa.json) somewhere safe: it also holds the revocation code.": "Steam Guard настроен. Секрет сохранён на этой машине. Сделайте копию файла с секретами (~/.config/r4r/steam-2fa.json) в надёжном месте: в нём также код отзыва.",
      "Working.": "Выполняется.",
      "Set-up cancelled.": "Настройка отменена.",
      "Set up Steam Guard on this account? Steam will send an activation code by SMS or e-mail. The account is signed in for this, which can briefly interrupt its idling.": "Настроить Steam Guard для этого аккаунта? Steam отправит код активации по SMS или e-mail. Для этого выполняется вход в аккаунт, что может ненадолго прервать фарм.",
      "Secrets are stored only for accounts on this machine. Codes are never shown: Copy puts the current code on the clipboard. Anyone signed in to the panel can copy the codes.": "Секреты хранятся только для аккаунтов на этой машине. Коды никогда не показываются: «Копировать» кладёт текущий код в буфер обмена. Любой, кто вошёл в панель, может скопировать коды."
    },
    "es": {
      "Loading.": "Cargando.",
      "Steam Guard codes": "Códigos de Steam Guard",
      "Copy code": "Copiar código",
      "Could not copy.": "No se pudo copiar.",
      "Steam profile {n}": "Perfil de Steam {n}",
      "Copied.": "Copiado.",
      "No account has a Guard secret stored yet.": "Ninguna cuenta tiene aún un secreto de Guard guardado.",
      "Could not read the codes.": "No se pudieron leer los códigos.",
      "Copy the code of {name}": "Copiar el código de {name}",
      "Set up Steam Guard": "Configurar Steam Guard",
      "Accounts without Steam Guard that are signed in here can get an authenticator. Steam sends an activation code by SMS or e-mail; type it here to finish. The secret is saved on the machine that runs this program (the server, or your computer). Signing the account in for this can briefly interrupt its idling.": "Las cuentas sin Steam Guard que han iniciado sesión aquí pueden recibir un autenticador. Steam envía un código de activación por SMS o correo; escríbelo aquí para terminar. El secreto se guarda en la máquina que ejecuta el programa (el servidor o tu ordenador). Iniciar sesión en la cuenta para esto puede interrumpir brevemente su idling.",
      "Set up": "Configurar",
      "No account is waiting for a Steam Guard set-up.": "Ninguna cuenta espera la configuración de Steam Guard.",
      "Activation code": "Código de activación",
      "Finish": "Terminar",
      "Cancel": "Cancelar",
      "Steam sent an activation code (phone ending {hint}, or e-mail). Type it below.": "Steam envió un código de activación (teléfono que termina en {hint} o correo). Escríbelo abajo.",
      "Steam sent an activation code to the phone or e-mail of the account. Type it below.": "Steam envió un código de activación al teléfono o correo de la cuenta. Escríbelo abajo.",
      "Steam Guard is now set up. The secret is saved on this machine. Back up the secrets file (~/.config/r4r/steam-2fa.json) somewhere safe: it also holds the revocation code.": "Steam Guard ya está configurado. El secreto se guardó en esta máquina. Haz una copia del archivo de secretos (~/.config/r4r/steam-2fa.json) en un lugar seguro: también contiene el código de revocación.",
      "Working.": "Trabajando.",
      "Set-up cancelled.": "Configuración cancelada.",
      "Set up Steam Guard on this account? Steam will send an activation code by SMS or e-mail. The account is signed in for this, which can briefly interrupt its idling.": "¿Configurar Steam Guard en esta cuenta? Steam enviará un código de activación por SMS o correo. Se inicia sesión en la cuenta para ello, lo que puede interrumpir brevemente su idling.",
      "Secrets are stored only for accounts on this machine. Codes are never shown: Copy puts the current code on the clipboard. Anyone signed in to the panel can copy the codes.": "Los secretos solo se guardan para cuentas de esta máquina. Los códigos nunca se muestran: Copiar pone el código actual en el portapapeles. Cualquiera con sesión en el panel puede copiar los códigos."
    },
    "fr": {
      "Loading.": "Chargement.",
      "Steam Guard codes": "Codes Steam Guard",
      "Copy code": "Copier le code",
      "Could not copy.": "Copie impossible.",
      "Steam profile {n}": "Profil Steam {n}",
      "Copied.": "Copié.",
      "No account has a Guard secret stored yet.": "Aucun compte n'a encore de secret Guard enregistré.",
      "Could not read the codes.": "Impossible de lire les codes.",
      "Copy the code of {name}": "Copier le code de {name}",
      "Set up Steam Guard": "Configurer Steam Guard",
      "Accounts without Steam Guard that are signed in here can get an authenticator. Steam sends an activation code by SMS or e-mail; type it here to finish. The secret is saved on the machine that runs this program (the server, or your computer). Signing the account in for this can briefly interrupt its idling.": "Les comptes sans Steam Guard connectés ici peuvent recevoir un authentificateur. Steam envoie un code d'activation par SMS ou e-mail ; saisissez-le ici pour terminer. Le secret est enregistré sur la machine qui exécute le programme (le serveur ou votre ordinateur). Connecter le compte pour cela peut brièvement interrompre son idling.",
      "Set up": "Configurer",
      "No account is waiting for a Steam Guard set-up.": "Aucun compte n'attend la configuration de Steam Guard.",
      "Activation code": "Code d'activation",
      "Finish": "Terminer",
      "Cancel": "Annuler",
      "Steam sent an activation code (phone ending {hint}, or e-mail). Type it below.": "Steam a envoyé un code d'activation (téléphone se terminant par {hint} ou e-mail). Saisissez-le ci-dessous.",
      "Steam sent an activation code to the phone or e-mail of the account. Type it below.": "Steam a envoyé un code d'activation au téléphone ou à l'e-mail du compte. Saisissez-le ci-dessous.",
      "Steam Guard is now set up. The secret is saved on this machine. Back up the secrets file (~/.config/r4r/steam-2fa.json) somewhere safe: it also holds the revocation code.": "Steam Guard est configuré. Le secret est enregistré sur cette machine. Sauvegardez le fichier des secrets (~/.config/r4r/steam-2fa.json) en lieu sûr : il contient aussi le code de révocation.",
      "Working.": "En cours.",
      "Set-up cancelled.": "Configuration annulée.",
      "Set up Steam Guard on this account? Steam will send an activation code by SMS or e-mail. The account is signed in for this, which can briefly interrupt its idling.": "Configurer Steam Guard sur ce compte ? Steam enverra un code d'activation par SMS ou e-mail. Le compte est connecté pour cela, ce qui peut brièvement interrompre son idling.",
      "Secrets are stored only for accounts on this machine. Codes are never shown: Copy puts the current code on the clipboard. Anyone signed in to the panel can copy the codes.": "Les secrets ne sont enregistrés que pour les comptes de cette machine. Les codes ne sont jamais affichés : Copier place le code actuel dans le presse-papiers. Toute personne connectée au panneau peut copier les codes."
    }
  },

    render(container, api) {
      const el = api.el;
      container.classList.add('module-cols');
      const codesBox = el('article', 'lane full');
      const setupBox = el('article', 'lane full');
      const note = el('p', 'hint');
      container.appendChild(codesBox);
      container.appendChild(setupBox);
      container.appendChild(note);

      const nameOf = (item) => item.label || api.t('Steam profile {n}', { n: item.n });

      let codes = null;
      let codesSig = '';
      let codesFailure = '';
      const shown = new Map();     // id -> 'copied' | 'failed' | 'busy'
      let accounts = null;
      let setupFailure = '';
      const flow = new Map();      // id -> { step: 'code', hint, busy, message, bad, draft }
      let doneMessage = '';

      async function copyText(text) {
        try {
          if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; }
        } catch (e) { /* fall through to the old way */ }
        const area = document.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', '');
        area.className = 'offscreen';
        document.body.appendChild(area);
        area.select();
        let ok = false;
        try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
        document.body.removeChild(area);
        return ok;
      }

      // One tile per account with a Guard secret. The code is never drawn: Copy asks for the current one, puts it
      // on the clipboard and forgets it.
      function drawCodes() {
        codesBox.textContent = '';
        const head = el('header', 'lane-head');
        head.appendChild(el('h3', null, api.t('Steam Guard codes')));
        codesBox.appendChild(head);
        if (codesFailure) { codesBox.appendChild(el('p', 'note bad', codesFailure)); return; }
        if (!codes) { codesBox.appendChild(el('p', 'note', api.t('Loading.'))); return; }
        if (codes.length === 0) { codesBox.appendChild(el('p', 'note', api.t('No account has a Guard secret stored yet.'))); return; }
        const grid = el('div', 'tile-grid');
        codes.forEach((c) => {
          const name = nameOf(c);
          const status = shown.get(c.id);
          const tile = el('div', 'mini-tile');
          tile.appendChild(el('strong', 'mini-name', name));
          const copy = el('button', 'primary', status === 'copied' ? api.t('Copied.') : (status === 'failed' ? api.t('Could not copy.') : api.t('Copy code')));
          copy.type = 'button';
          copy.disabled = status === 'busy';
          copy.setAttribute('aria-label', api.t('Copy the code of {name}', { name }));
          copy.addEventListener('click', async () => {
            shown.set(c.id, 'busy');
            drawCodes();
            let result = 'failed';
            try {
              const out = await api.post('code', { id: c.id });
              if (out && typeof out.code === 'string' && await copyText(out.code)) result = 'copied';
            } catch (e) { codesFailure = e.message || api.t('Could not read the codes.'); }
            shown.set(c.id, result);
            drawCodes();
            setTimeout(() => { if (shown.get(c.id) === result) { shown.delete(c.id); drawCodes(); } }, 2000);
          });
          tile.appendChild(copy);
          grid.appendChild(tile);
        });
        codesBox.appendChild(grid);
      }

      async function loadCodes() {
        try {
          const out = await api.get('codes');
          const sig = JSON.stringify(out.codes);
          const changed = sig !== codesSig || codesFailure;
          codes = out.codes; codesSig = sig; codesFailure = '';
          if (changed) drawCodes();
        } catch (e) {
          codesFailure = e.message || api.t('Could not read the codes.');
          drawCodes();
        }
      }

      // The set-up box is rebuilt only when something changes, so a code being typed is never wiped by a refresh.
      let typing = false;

      function drawSetup() {
        if (typing) return;
        setupBox.textContent = '';
        const head = el('header', 'lane-head');
        head.appendChild(el('h3', null, api.t('Set up Steam Guard')));
        setupBox.appendChild(head);
        setupBox.appendChild(el('p', 'hint', api.t('Accounts without Steam Guard that are signed in here can get an authenticator. Steam sends an activation code by SMS or e-mail; type it here to finish. The secret is saved on the machine that runs this program (the server, or your computer). Signing the account in for this can briefly interrupt its idling.')));
        if (doneMessage) setupBox.appendChild(el('p', 'note ok', doneMessage));
        if (setupFailure) setupBox.appendChild(el('p', 'note bad', setupFailure));
        if (!accounts) { setupBox.appendChild(el('p', 'note', api.t('Loading.'))); return; }
        const open = accounts.filter((a) => a.canSetup || a.pending);
        if (open.length === 0) { setupBox.appendChild(el('p', 'note', api.t('No account is waiting for a Steam Guard set-up.'))); return; }
        const grid = el('div', 'tile-grid');
        open.forEach((a) => {
          const tile = el('div', 'mini-tile');
          tile.appendChild(el('strong', 'mini-name', nameOf(a)));
          const f = flow.get(a.id) || (a.pending ? { step: 'code', hint: null } : null);
          if (!f) {
            const go = el('button', 'primary', api.t('Set up'));
            go.type = 'button';
            go.addEventListener('click', () => begin(a));
            tile.appendChild(go);
          } else {
            tile.appendChild(el('p', 'hint', f.hint ? api.t('Steam sent an activation code (phone ending {hint}, or e-mail). Type it below.', { hint: f.hint }) : api.t('Steam sent an activation code to the phone or e-mail of the account. Type it below.')));
            const input = el('input');
            input.type = 'text'; input.maxLength = 10; input.autocomplete = 'off'; input.value = f.draft || '';
            input.setAttribute('aria-label', api.t('Activation code'));
            input.placeholder = api.t('Activation code');
            input.addEventListener('focus', () => { typing = true; });
            input.addEventListener('blur', () => { typing = false; });
            input.addEventListener('input', () => { f.draft = input.value; });
            tile.appendChild(input);
            const row = el('div', 'tile-actions');
            const fin = el('button', 'primary', api.t('Finish'));
            fin.type = 'button'; fin.disabled = Boolean(f.busy);
            fin.addEventListener('click', () => finish(a, f));
            const cancel = el('button', null, api.t('Cancel'));
            cancel.type = 'button'; cancel.disabled = Boolean(f.busy);
            cancel.addEventListener('click', () => cancelSetup(a));
            row.appendChild(fin); row.appendChild(cancel);
            tile.appendChild(row);
            if (f.message) tile.appendChild(el('p', 'note' + (f.bad ? ' bad' : ''), f.message));
          }
          grid.appendChild(tile);
        });
        setupBox.appendChild(grid);
      }

      async function loadState() {
        try { accounts = (await api.get('state')).accounts; setupFailure = ''; } catch (e) { setupFailure = e.message; }
        drawSetup();
      }

      async function begin(a) {
        if (!(await api.confirm(api.t('Set up Steam Guard on this account? Steam will send an activation code by SMS or e-mail. The account is signed in for this, which can briefly interrupt its idling.')))) return;
        setupFailure = ''; doneMessage = '';
        flow.set(a.id, { step: 'code', busy: true, message: api.t('Working.') });
        drawSetup();
        try {
          const out = await api.post('begin', { id: a.id });
          flow.set(a.id, { step: 'code', hint: out.hint || null });
        } catch (e) {
          flow.delete(a.id);
          setupFailure = e.message;
        }
        await loadState();
      }

      async function finish(a, f) {
        f.busy = true; f.bad = false; f.message = api.t('Working.');
        typing = false; drawSetup();
        try {
          await api.post('finish', { id: a.id, code: f.draft || '' });
          flow.delete(a.id);
          doneMessage = api.t('Steam Guard is now set up. The secret is saved on this machine. Back up the secrets file (~/.config/r4r/steam-2fa.json) somewhere safe: it also holds the revocation code.');
          loadCodes();
        } catch (e) {
          f.busy = false; f.bad = true; f.message = e.message;
        }
        await loadState();
      }

      async function cancelSetup(a) {
        try { await api.post('cancel', { id: a.id }); flow.delete(a.id); doneMessage = api.t('Set-up cancelled.'); } catch (e) { setupFailure = e.message; }
        typing = false;
        await loadState();
      }

      function drawAll() { note.textContent = api.t('Secrets are stored only for accounts on this machine. Codes are never shown: Copy puts the current code on the clipboard. Anyone signed in to the panel can copy the codes.'); drawCodes(); drawSetup(); }

      if (typeof api.onLanguageChange === 'function') api.onLanguageChange(drawAll);
      drawAll();
      loadCodes();
      loadState();
      setInterval(() => { if (api.visible() && !typing) { loadState(); loadCodes(); } }, 15000);
    }
  });
})();
