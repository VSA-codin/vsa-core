<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Moduł: Steam News Watch

**ID:** `steam-news-watch`  
**Priorytet:** średni  
**Status:** możliwy bez nowych capability w rdzeniu.

## Cel

Pozwolić użytkownikowi obserwować aktualności i ogłoszenia wybranych gier Steam bez ręcznego odwiedzania każdej strony sklepu. To moduł informacyjny — nie zmienia stanu kont ani gier.

## Funkcje MVP

1. Watchlista gier po AppID.
2. Lista najnowszych wpisów i aktualizacji dla każdej gry.
3. Filtry: wszystkie / aktualizacje / wydarzenia / ogłoszenia, o ile źródło udostępnia takie kategorie.
4. Oznaczanie wpisów jako przeczytane.
5. Lokalna historia ostatnich wpisów.
6. Wskaźnik liczby nowych wpisów przy stronie modułu.
7. Ręczne odświeżanie i automatyczne odświeżanie z bezpiecznym interwałem.

## Integracja z VSA 0.32.0

- Nie wymaga dostępu do kont Steam ani do capability.
- Użytkownik sam wpisuje AppID lub importuje listę z pliku.
- Moduł nie powinien automatycznie obserwować całej biblioteki, bo nie ma bezpiecznego, read-only API do biblioteki w obecnym kontrakcie modułów.
- Nie wysyła powiadomień Telegram — to wymagałoby osobnego, jawnego API powiadomień i zarządzania sekretami. MVP pokazuje nowe wpisy wyłącznie w panelu.

## Źródło danych

Przed implementacją zweryfikować aktualny publiczny endpoint Steam News dla AppID i strukturę odpowiedzi. Umieścić integrację za adapterem `newsProvider`, aby źródło można było wymienić.

Zasady:

- wyłącznie HTTPS i allowlista hostów Steam;
- timeout, limit rozmiaru odpowiedzi i limit równoległych zapytań;
- cache i obsługa 429;
- nie renderować HTML wpisów bez sanitizacji;
- linki prowadzą wyłącznie do zweryfikowanych adresów Steam.

## Widok panelu

- Lista obserwowanych gier.
- Strumień wpisów posortowany datą.
- Znacznik nowego/przeczytanego wpisu.
- Szczegóły z tytułem, datą, krótkim tekstem i linkiem do źródła.
- Ustawienie interwału aktualizacji (domyślnie co kilka godzin).

## Prywatność i bezpieczeństwo

- `needs`: `[]`.
- `sandbox.write`: `{MODULE}/data`.
- Żadnych tokenów, cookies, Steam Guard ani kluczy użytkownika.
- Brak telemetryki.
- Nie pobierać i nie wykonywać skryptów/HTML z wpisów.

## Poza zakresem

- Automatyczne aktualizowanie lub uruchamianie gier.
- Automatyczne dodawanie gier do biblioteki.
- Powiadomienia poza panelem w MVP.

## Kryteria akceptacji

- AppID i liczba obserwowanych gier mają limity.
- Duplikaty wpisów są odfiltrowywane stabilnym identyfikatorem.
- Błąd źródła nie usuwa ostatnich poprawnych danych.
- Treść HTML jest prezentowana jako bezpieczny tekst.
- Ręczne odświeżanie podlega temu samemu limitowi zapytań co automatyczne.
