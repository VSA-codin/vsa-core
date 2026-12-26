<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Moduł: Farm Insights

**ID:** `farm-insights`  
**Priorytet:** bardzo wysoki  
**Status:** propozycja; wymaga małego, bezpiecznego rozszerzenia API rdzenia VSA.

## Cel

Rozwinąć obecną stronę Farming o historię i analizę postępów. Użytkownik ma widzieć nie tylko bieżącą liczbę dropów, ale też to, czy farmienie faktycznie posuwa się do przodu, które gry zniknęły z listy i jak zmienia się liczba pozostałych dropów.

To ma być narzędzie obserwacyjne. Moduł nie powinien sam zmieniać ustawień farmienia ani sterować kontami.

## Funkcje MVP

1. **Historia dropów per konto** — liczba pozostałych dropów w kolejnych odczytach.
2. **Historia per gra** — AppID, liczba dropów, godziny pokazane przez Steam, informacja, czy gra jest aktualnie uruchomiona przez VSA.
3. **Wykres postępu** — zmiana łącznej liczby pozostałych dropów w czasie.
4. **Ostatni poprawny odczyt** — osobno od błędu ostatniego sprawdzania.
5. **Wykrywanie anomalii** — brak nowych danych, nagły wzrost liczby dropów, wielokrotne błędy odczytu, brak zmian przez długi czas.
6. **Porównanie kont** — wyłącznie po neutralnych identyfikatorach kont, bez loginów i tokenów.
7. **Eksport CSV/JSON** — dane lokalne, eksport inicjowany przez właściciela.

## Widok panelu

- Karta „Dropy pozostałe” z sumą i czasem ostatniego poprawnego odczytu.
- Wykres liniowy sumy dropów w czasie.
- Tabela kont: nazwa profilu lub neutralna etykieta, tryb farmienia, liczba dropów, ostatni odczyt, stan błędu.
- Tabela gier: AppID, liczba dropów, godziny, status „farmiona / oczekuje / zakończona”.
- Filtry zakresu: 24 godziny, 7 dni, 30 dni.

## Integracja z VSA 0.32.0

W `idler.js` istnieje już `snapshot()` z danymi `farm.enabled`, `farm.checkedAt`, `farm.error`, `farm.games`, `dropsLeft` i listą gier. `farm.games` zawiera AppID, `dropsRemaining`, `hours` oraz `playing`. Dane są więc dostępne wewnątrz rdzenia, ale nie są udostępnione obecnym capability modułów.

Należy dodać **nowe, tylko do odczytu** capability `farmRead`, np. metodę:

```js
farmRead.list()
// [{ accountId, label, enabled, checkedAt, error, dropsLeft, games: [...] }]
```

Ważne:

- `accountId` ma być nieodwracalnym, stabilnym identyfikatorem technicznym, a nie loginem.
- `label` może być publiczną nazwą profilu albo neutralną etykietą.
- Nie zwracać cookies, tokenów, loginów, sekretów ani pełnych obiektów klienta Steam.
- Nie udostępniać metod zmieniających `farm`, `idle` ani `gamesPlayed`.
- Dodać `farmRead` do listy dozwolonych capability w `module-host.js` i `config.js`, proxy w `module-child.js`, implementację w `capabilities.js` oraz testy.

**Nie deklarować `farmRead` w `module.json`, dopóki rdzeń faktycznie go nie obsługuje.**

## Zbieranie historii

Moduł zapisuje własną historię w katalogu `{MODULE}/data/`. Minimalny interwał próbkowania: 5 minut; domyślnie 15 minut. Nie należy odpytywać Steam dodatkowo — moduł korzysta wyłącznie z ostatniego stanu, który już zebrał rdzeń.

Przykładowy rekord:

```json
{
  "at": "2026-11-30T12:00:00.000Z",
  "accountId": "opaque-id",
  "dropsLeft": 18,
  "games": [{ "appid": 730, "dropsRemaining": 2, "hours": 14.2, "playing": true }]
}
```

Retencja domyślna: 90 dni; limit liczby rekordów i rozmiaru pliku. Zapis atomowy i odporność na uszkodzony plik.

## Bezpieczeństwo i prywatność

- `needs`: `farmRead` — dopiero po dodaniu capability do rdzenia.
- `tokens`, `guard` i `sessions` nie są potrzebne.
- `sandbox.write`: `{MODULE}/data`.
- Brak zewnętrznych połączeń sieciowych.
- Dane zostają lokalnie; bez telemetryki i synchronizacji z serwerem autora.
- Moduł nie może przedstawiać spadku liczby dropów jako gwarantowanego przyrostu kart w ekwipunku. Pokazuje wyłącznie obserwowaną zmianę danych od Steam.

## Poza zakresem

- Automatyczne kupowanie, sprzedawanie lub wymienianie kart.
- Zmiana kolejki farmienia.
- Dodatkowe logowanie na konto Steam.
- Obietnice konkretnego czasu zakończenia farmienia. Można pokazywać ostrożne szacunki z wyraźnym oznaczeniem.

## Kryteria akceptacji

- Moduł działa bez `tokens`, `guard` i cookies.
- Historia nie znika po restarcie VSA.
- Błędny lub brakujący odczyt nie jest interpretowany jako zero dropów.
- Wykres i tabele poprawnie obsługują brak danych.
- Testy obejmują uszkodzony plik historii, retencję, duplikaty próbek i kilka kont.
