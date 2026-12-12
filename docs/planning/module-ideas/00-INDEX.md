<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# VSA Core — propozycje modułów społecznościowych

**Podstawa:** analiza repozytorium `vsa-core-repo-v0.32.0.zip`  
**Status:** dokumenty koncepcyjne dla Claude; żaden z opisanych tu modułów nie jest jeszcze zaimplementowany.

## Ważne założenia

VSA ma pozostać darmowym, otwartym projektem self-hosted. Użytkownik sam pobiera kod z GitHuba, sam decyduje, które moduły instaluje i uruchamia je na własnym komputerze lub VPS-ie. Nie zakładamy centralnego serwera VSA, telemetryki, kont użytkowników VSA ani zdalnego marketplace'u.

Repozytorium 0.32.0 ma już:

- podstawowe zarządzanie wieloma kontami, rotację gier, aktywne godziny i cele godzin;
- farmienie kart i stronę Farming w panelu;
- statystyki, podsumowanie maszyny i powiadomienia Telegram;
- kopie zapasowe, watchdog i diagnostykę;
- wbudowanego Rep4Rep oraz opcjonalny moduł 2FA.

Dlatego poniższe moduły **rozszerzają** istniejące funkcje, zamiast tworzyć ich drugą, konkurencyjną wersję.

## Co moduł może robić w VSA 0.32.0

Moduł panelu składa się z katalogu z `module.json`, `server.js` i `view.js`. Serwer eksportuje `create({ options, log, ... })`, zwracające `handle({ method, route, body })`; widok rejestruje się przez `window.vsaCore.registerModule(...)`.

Moduły są uruchamiane w osobnym procesie z modelem uprawnień Node, o ile `isolateModules` pozostaje włączone. Moduł nie dostaje automatycznie dostępu do plików VSA ani kluczy. Sieć nadal jest dostępna, dlatego kod modułu musi ograniczać hosty, timeouty i częstotliwość zapytań.

Obecne capability w 0.32.0 to wyłącznie:

- `profileNames`
- `sessions`
- `tokens`
- `guard`

Własny moduł społecznościowy domyślnie nie otrzymuje żadnego z nich. `module.json` deklaruje `needs`, a właściciel VSA przyznaje uprawnienia w `config.json` przez `modules[].grant`. Nie należy prosić o `tokens` ani `guard`, jeżeli funkcja nie wymaga ich bezpośrednio.

**Ograniczenia obecnej wersji:** moduły są wpisywane ręcznie do `config.json` jako bezwzględne ścieżki; nie ma automatycznego pobierania ani sklepu z modułami; limit wynosi 8 modułów łącznie. Wbudowany `twofa` jest modułem, a Rep4Rep jest częścią rdzenia, nie modułem.

## Propozycje i zależności

| Plik | Moduł | Zmiana w rdzeniu? | Priorytet |
|---|---|---:|---|
| `01-farm-insights.md` | Farm Insights — historia dropów i skuteczność farmienia | Tak: `farmRead` | Bardzo wysoki |
| `02-stats-studio.md` | Stats Studio — raporty i wykresy | Tak: `statsRead` | Wysoki |
| `03-account-diary.md` | Account Diary — historia statusów kont | Tak: `accountStatusRead` | Średni |
| `04-rotation-presets.md` | Rotation Presets — biblioteka profili rotacji | Nie | Bardzo wysoki |
| `05-resource-history.md` | Resource History — historia zasobów serwera | Nie dla metryk hosta; opcjonalnie `systemRead` | Średni |
| `06-steam-store-explorer.md` | Steam Store Explorer — wyszukiwarka AppID i danych gier | Nie | Wysoki |
| `07-steam-news-watch.md` | Steam News Watch — obserwowanie aktualizacji gier | Nie | Średni |
| `08-market-watch.md` | Card Market Watch — tylko podgląd cen kart | Nie, ale wymaga weryfikacji publicznego endpointu | Niski / eksperymentalny |

## Zalecana kolejność realizacji

1. **Rotation Presets** — dobry pierwszy moduł: brak dostępu do kont i brak zmian w rdzeniu.
2. **Steam Store Explorer** — użyteczny, niezależny moduł bez sekretów.
3. **Farm Insights** — największa wartość dla głównego celu VSA, ale najpierw trzeba dodać wąskie, tylko do odczytu `farmRead`.
4. **Stats Studio** i **Account Diary** — po dodaniu bezpiecznych, odczytowych capability.
5. Pozostałe moduły według zainteresowania społeczności.

## Instrukcja dla Claude

Traktuj każdy plik jako specyfikację, a nie zgodę na przebudowę rdzenia. Zanim napiszesz kod:

1. sprawdź ponownie kod docelowej wersji VSA;
2. porównaj opis z rzeczywistym kontraktem modułów;
3. oddziel funkcje możliwe do zrobienia już teraz od wymagających zmian w rdzeniu;
4. nie dodawaj capability, które dają modułowi dostęp do tokenów, haseł, cookies lub kluczy, jeśli nie jest to absolutnie konieczne;
5. nie zmieniaj `config.json` ani stanu kont bez jawnej, osobnej zgody użytkownika;
6. dodaj testy jednostkowe, testy tras API, walidację wejścia i testy granic sandboxa;
7. nie dodawaj telemetrii, trackingu, zdalnego pobierania kodu ani automatycznego instalatora;
8. zachowaj zasadę, że moduł może być usunięty bez uszkodzenia rdzenia VSA.

Każdy moduł powinien mieć osobne repozytorium GitHub albo osobny katalog w repozytorium społeczności. Publikowany plik `module.json` musi jasno podawać autora, wersję, wymagane capability i zakres dostępu do plików.
