<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Moduł: Steam Store Explorer

**ID:** `steam-store-explorer`  
**Priorytet:** wysoki  
**Status:** możliwy bez nowych capability w rdzeniu.

## Cel

Udostępnić w panelu wygodną wyszukiwarkę gier Steam i katalog AppID, aby użytkownik nie musiał ręcznie szukać identyfikatorów gier podczas tworzenia list rotacji i presetów.

## Funkcje MVP

1. Wyszukiwanie gry po nazwie lub AppID.
2. Karta gry: nazwa, AppID, typ produktu, data wydania, gatunki, producent/wydawca i cena — tylko wtedy, gdy publiczne dane są dostępne.
3. Lista ulubionych AppID.
4. Kopiowanie AppID i eksport listy.
5. Oznaczanie gier własnymi tagami: „test”, „rotacja”, „nie uruchamiać”, „karty”.
6. Historia ostatnich wyszukiwań przechowywana lokalnie.

## Integracja z VSA 0.32.0

Moduł nie powinien odczytywać biblioteki zalogowanego konta ani tokenów. Użytkownik może wyszukiwać gry publicznie i samodzielnie zdecydować, które AppID dodać do ustawień VSA.

Nie zakładać, że publiczne dane sklepu zawierają wiarygodną informację o liczbie pozostałych dropów kart. Informacje o kartach można pokazać jako link lub sekcję „sprawdź ręcznie”, dopóki nie ma stabilnego, zweryfikowanego źródła.

## Źródła i sieć

- Wykorzystywać wyłącznie publiczne dane Steam Store.
- Przed implementacją potwierdzić aktualny format i limity endpointu, a obsługę odpowiedzi zamknąć za adapterem, aby można było wymienić źródło bez zmian UI.
- Hosty zewnętrzne ograniczyć do jawnej allowlisty domen Steam Store.
- Nie przyjmować dowolnego URL od użytkownika; wejściem jest nazwa lub liczbowy AppID.

## Cache i ograniczenia

- Cache odpowiedzi co najmniej przez kilka godzin.
- Ograniczyć równoległe zapytania i używać timeoutu.
- Obsługiwać 429, 5xx i niepoprawne odpowiedzi.
- Nie wykonywać wielu zapytań na każde odświeżenie panelu.
- Nie pobierać obrazków z dowolnych adresów; używać tylko zweryfikowanych adresów Steam albo wyświetlać placeholder.

## Widok panelu

- Pole wyszukiwania.
- Wyniki z nazwą i AppID.
- Szczegóły gry.
- Lista „Moje AppID”.
- Eksport `selectedApps` jako JSON do ręcznego użycia w VSA.

## Bezpieczeństwo i prywatność

- `needs`: `[]`.
- `sandbox.write`: `{MODULE}/data`.
- Brak logowania Steam, cookies, tokenów i kluczy API.
- Bez telemetryki i bez profilu użytkownika wysyłanego do autora modułu.

## Poza zakresem

- Instalowanie gier.
- Dodawanie gier do biblioteki.
- Uruchamianie gier lub sterowanie rotacją.
- Kupowanie, sprzedawanie lub wymienianie przedmiotów.

## Kryteria akceptacji

- AppID jest walidowany jako dodatnia liczba całkowita.
- Moduł pozostaje użyteczny, kiedy Steam Store jest niedostępny — pokazuje cache i datę danych.
- Błędy API nie blokują panelu VSA.
- Eksport nie zawiera danych kont Steam.
