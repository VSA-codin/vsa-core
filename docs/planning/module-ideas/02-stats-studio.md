<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Moduł: Stats Studio

**ID:** `stats-studio`  
**Priorytet:** wysoki  
**Status:** propozycja; wymaga nowego, tylko do odczytu capability w rdzeniu.

## Cel

Rozbudować istniejącą stronę statystyk o raporty, porównania zakresów i bardziej szczegółowe wykresy. Nie tworzyć drugiego silnika liczenia godzin — wykorzystać lokalne liczniki VSA.

## Funkcje MVP

1. Wykres godzin online i godzin gry w czasie.
2. Porównanie dzień do dnia, tydzień do tygodnia i miesiąc do miesiąca.
3. Ranking kont według czasu online i czasu gry.
4. Rozkład aktywności według dni tygodnia i pory dnia — tylko jeżeli rdzeń udostępni wystarczająco szczegółowe dane.
5. Eksport raportu CSV/JSON.
6. Informacja o zakresie danych i ograniczeniach pomiaru.

## Ważna semantyka danych

W `src/stats.js` VSA zapisuje lokalne liczniki minut online i minut gry. Jeśli konto gra w dwie gry przez 10 minut, licznik game-minutes rośnie o 20. Nie wolno nazywać tej wartości zwykłym czasem zegarowym konta ani porównywać jej 1:1 z czasem Steam bez wyjaśnienia.

Dane są przechowywane za pomocą etykiet maskujących konto i mają ograniczoną retencję. Moduł musi zachować to podejście.

## Integracja z VSA 0.32.0

Panel ma już endpoint `/api/stats`, a kontroler korzysta z istniejącego mechanizmu statystyk. Moduł nie ma jednak udokumentowanego, wspieranego dostępu do tego endpointu przez `moduleApi` ani do obiektu kontrolera.

Dodać nowe capability `statsRead`, np.:

```js
statsRead.summary({ days: 30 })
// { days: [...], accounts: [...] }
```

Można rozważyć osobną metodę `statsRead.dailyDetails(...)` dopiero wtedy, gdy dane źródłowe faktycznie pozwolą na dokładniejszy podział.

Wymagania dla rdzenia:

- dodać capability do `CAPABILITIES`, proxy i walidacji konfiguracji;
- zwracać wyłącznie dane zagregowane lub etykiety już zanonimizowane;
- nie udostępniać ścieżki pliku, surowych danych logowania ani całego kontrolera;
- ograniczyć maksymalny zakres zapytania do 90 dni;
- dodać testy limitów i kształtu odpowiedzi.

**Nie używać `tokens` ani `guard`.**

## Widok panelu

- Zakres dat: 7 / 14 / 30 / 90 dni.
- Karty KPI: online minutes, game minutes, średnia dzienna.
- Wykres dzienny z przełączaniem serii.
- Tabela kont z sortowaniem.
- Porównanie dwóch zakresów z wartością bezwzględną i procentową.
- Ostrzeżenie, gdy w zakresie występują dni bez pomiarów.

## Bezpieczeństwo i prywatność

- `needs`: `statsRead` po dodaniu do rdzenia.
- `sandbox.write`: brak, jeżeli moduł nie przechowuje własnych preferencji; w przeciwnym razie tylko `{MODULE}/data`.
- Brak sieci zewnętrznej.
- Bez identyfikowania kont przez login lub SteamID64.
- Eksport dopiero po kliknięciu użytkownika.

## Poza zakresem

- Modyfikowanie liczników statystyk.
- Dopisywanie godzin do Steam lub ingerowanie w działanie kont.
- Udawanie dokładności danych, których VSA nie zbiera.

## Kryteria akceptacji

- Wyniki zgadzają się z istniejącą stroną Stats dla tego samego zakresu.
- Braki danych i wartości zerowe są rozróżniane.
- Nie ma podwójnego sumowania game-minutes.
- Wykresy działają przy jednym koncie, wielu kontach i pustej historii.
- Eksport zawiera datę, zakres, strefę czasową i opis jednostek.
