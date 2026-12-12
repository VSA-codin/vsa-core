<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Moduł: Rotation Presets

**ID:** `rotation-presets`  
**Priorytet:** bardzo wysoki  
**Status:** możliwy do zrobienia bez nowych capability w rdzeniu.

## Cel

Stworzyć bibliotekę profili rotacji, które użytkownicy mogą zapisywać, porządkować, importować i udostępniać społeczności. Moduł ma ułatwiać przygotowanie konfiguracji VSA, ale nie może samodzielnie modyfikować `config.json`.

## Przykładowe presety

- **Light VPS** — mała liczba równocześnie uruchomionych gier.
- **Long Rotation** — dłuższy czas jednej partii.
- **Night Schedule** — aktywne godziny w nocy.
- **Selected Games** — lista wybranych AppID.
- **Card Farming Focus** — wartości ustawień farmienia jako propozycja, z widocznym ostrzeżeniem, że farmienie zależy od stanu konta i działania Steam.
- **Low Resource** — ostrożniejsze batchSize i liczba równoczesnych gier.

Nazwy są przykładami, a nie gwarantowanymi profilami wydajności. Moduł nie może obiecywać, że konkretny preset zadziała najlepiej na każdym VPS-ie.

## Funkcje MVP

1. Tworzenie, edycja, duplikowanie i usuwanie presetów.
2. Kategorie, opis, tagi i informacja o autorze.
3. Import/eksport pliku JSON.
4. Walidacja wartości przed eksportem.
5. Podgląd różnic między presetem a ustawieniami bazowymi wprowadzonymi przez użytkownika.
6. Generator fragmentu konfiguracji do ręcznego wklejenia.
7. Wbudowane przykłady, które można skopiować i zmienić.

## Integracja z VSA 0.32.0

Wzorzec konfiguracji znajduje się w `config.example.json` i walidatorze `src/config.js`. Moduł powinien obsługiwać wyłącznie bezpieczne, jawnie wybrane pola, np.:

- `idle.mode`;
- `idle.selectedApps`;
- `idle.batchSize`;
- `idle.rotateHours`;
- `idle.excludeApps`;
- `idle.activeHours`;
- `farm.enabled`;
- `farm.simultaneous`;
- `farm.recheckMinutes`.

Nie powinien generować `accounts`, `accountSettings`, tokenów, ustawień Telegram, ścieżek do plików, danych 2FA ani konfiguracji modułów.

## Ważna zasada: brak automatycznego zapisu do config.json

W obecnej architekturze moduł nie ma bezpiecznego API do zmiany głównej konfiguracji. Nie dodawać dostępu do katalogu danych ani nie obchodzić sandboxa. Zamiast tego:

1. użytkownik wybiera preset;
2. moduł waliduje wartości;
3. pokazuje czytelny podgląd i JSON;
4. użytkownik sam kopiuje lub eksportuje fragment;
5. VSA Core pozostaje jedynym właścicielem `config.json`.

## Przykładowy format presetu

```json
{
  "schemaVersion": 1,
  "name": "Night Schedule",
  "description": "Przykładowy harmonogram nocny",
  "tags": ["schedule", "night"],
  "settings": {
    "idle": {
      "mode": "all",
      "batchSize": 16,
      "rotateHours": 6,
      "activeHours": { "from": "22:00", "to": "07:00" }
    }
  }
}
```

## Bezpieczeństwo i prywatność

- `needs`: `[]`.
- `sandbox.write`: `{MODULE}/data`.
- Brak sieci w MVP.
- Importowane JSON-y traktować jako niezaufane: limit rozmiaru, walidacja schematu, limit liczby AppID, odrzucanie nieznanych kluczy.
- Nie wykonywać kodu ani skryptów z presetów.

## Rozwój społecznościowy

W późniejszej wersji można dodać katalog presetów utrzymywany jako zwykłe repozytorium GitHub. Import nadal powinien być ręczny i jawny. Moduł nie powinien sam pobierać ani wykonywać kodu z internetu.

## Kryteria akceptacji

- Moduł działa bez dostępu do kont Steam.
- Import złośliwego lub nieprawidłowego JSON nie zmienia konfiguracji.
- Eksport zawiera tylko dozwolone pola.
- Presety użytkownika przetrwają restart.
- Wyłączenie lub usunięcie modułu nie wpływa na ustawienia VSA.
