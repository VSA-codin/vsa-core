<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# VSA Core: instrukcje dla Claude Code

Projekt: **VSA Core** (`vsa-idle`), prywatny, open source zamiennik ASF w Node (Steam idle / karty / konta). Właściciel: Denis (Depini). Odpowiadaj po polsku, zwracaj się „bro". Pierwsza linia każdej odpowiedzi: `[Hacking Everything]`.

## Źródło prawdy
- Specyfikacja: `VSA-ULTIMATE-MASTER-SPEC-FOR-CLAUDE.md` (4286 linii, po polsku). Trzymaj się jej. Pełny stan i lista pozostałej pracy: `docs/HANDOFF.md`. Macierz zgodności: `docs/MASTER-IMPLEMENTATION-MATRIX.md`. Co jest zrobione i co NIE: `docs/HARDENING-STATUS.md`.
- Rozdział 18 spec (zasady dla Claude) jest wiążący. Najważniejsze: bez przepisywania od zera, bez osłabiania izolacji jako fallbacku, bez telemetrii, kont VSA, chmury, własnej kryptografii, obchodzenia zabezpieczeń Steam. Nigdy nie pisz „bezpieczne" ani „odporne na ban". Każdą niezrobioną rzecz raportuj jako PASS / FAIL / NOT RUN / UNVERIFIED / BLOCKED. Test z atrapą nie potwierdza prawdziwego Steam.

## Zasady pracy
1. Jedna wersja = jeden zakres. Podbij `package.json` (`version`), `README.md` (linia „Status: vX.Y.Z"), dopisz wpis na górze `CHANGELOG.md`, wiersze w `docs/HARDENING-STATUS.md` i `docs/MASTER-IMPLEMENTATION-MATRIX.md` (status PARTIAL, jeśli cokolwiek zostaje).
2. Nowy plik w `src/` dopisz do skryptu `check` w `package.json` (`node --check src/X.js`).
3. Przed każdą paczką: `npm test` (całość, ok. 2 min, musi być 0 fail) i `npm run check`, potem `npm run manifest` (przegenerowuje `integrity-manifest.json`; bez tego `integrity` i `clean-room` zobaczą „differs").
4. Testy, które zmieniają pliki programu, pracują na kopii w katalogu tymczasowym, nigdy na drzewie roboczym.
5. Każdy sekret poza Vault jest błędem. Moduły nie dostają tokenów, haseł, cookies, kluczy. Logi, audyt i raporty nie zawierają sekretów.
6. Zapisy plików stanu: `src/atomic-write.js`. Operacje na wielu plikach: `src/journal.js`. Operacje wrażliwe na koncie: `src/account-ops.js`.
7. Panel rozmawia z silnikiem tylko przez `src/control-plane.js` (nowa metoda silnika = wpis w `CONTRACT`).
8. Nowa trasa panelu = wiersz w `src/web/roles.js` (TABLE) + wpis audytu; nowy tekst UI = klucze we wszystkich 5 językach `src/web/public/i18n.js` (parytet kluczy jest testowany).
9. Testy `test/guarantees.test.js` pilnują listy dozwolonych `require` i wzmianek o Telegramie; dopisz wyjątek tylko, gdy jest uzasadniony.
10. Wdrożenie na serwer robi właściciel: `bash ~/apps/vsa-core/deploy/deploy.sh /home/USER/vsa-core-vX.Y.Z.zip`, potem `node bin/vsa-idle.js doctor`. Nie dawaj komendy `backup` przy każdym wdrożeniu (tylko przy ryzykownej migracji danych).

## Format odpowiedzi po zmianach w kodzie
Wynik na początku, potem krótko: pliki, co uruchomiono tutaj (z wynikiem), co sprawdzić najpierw, co zweryfikować na żywo (NOT RUN), znane luki.
