<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Moduł: Card Market Watch

**ID:** `card-market-watch`  
**Priorytet:** niski / eksperymentalny  
**Status:** propozycja; przed kodowaniem trzeba sprawdzić aktualną dostępność i ograniczenia publicznych danych Steam Community Market.

## Cel

Dodać wyłącznie podgląd publicznych cen wybranych kart Steam Trading Cards. Użytkownik może śledzić ceny kilku konkretnych kart i zobaczyć, jak zmienia się ich najniższa widoczna cena. Moduł nie wykonuje żadnych transakcji.

## Funkcje MVP

1. Ręczne dodawanie karty przez AppID i dokładną nazwę rynkową (`market_hash_name`).
2. Wybór waluty, jeśli źródło danych obsługuje ją w przewidywalny sposób.
3. Odczyt najniższej widocznej ceny i wolumenu, jeśli są dostępne.
4. Lokalna historia odczytów.
5. Alert w panelu po przekroczeniu progu ceny ustawionego przez użytkownika.
6. Eksport watchlisty i historii CSV/JSON.

## Ograniczenia i weryfikacja

Publiczne endpointy Market mogą być nieudokumentowane, ograniczane, zmieniane lub odmawiać odpowiedzi. Przed implementacją Claude ma zweryfikować aktualny sposób odczytu, regulamin, limity i zachowanie odpowiedzi. Jeśli nie ma stabilnego, dozwolonego sposobu pobierania danych, moduł powinien pozostać eksperymentalny lub ograniczyć się do ręcznego wpisywania cen.

Nie używać cookies, tokenów, kont Steam ani sesji zalogowanego użytkownika. Nie próbować omijać CAPTCHA, limitów ani innych zabezpieczeń. Przy 429 odczekać, nie rotować IP i nie ponawiać agresywnie.

## Bezpieczeństwo

- `needs`: `[]`.
- `sandbox.write`: `{MODULE}/data`.
- Hosty ograniczyć do `steamcommunity.com` przez allowlistę.
- Nie przyjmować pełnego URL od użytkownika; budować zapytanie z walidowanego AppID i nazwy rynkowej.
- Timeout, limit odpowiedzi, cache i mała liczba jednoczesnych zapytań.
- Nie zapisywać identyfikatorów kont, danych logowania ani cookies.

## UX

- Tabela: nazwa karty, gra, aktualna cena, poprzednia cena, zmiana, czas ostatniej aktualizacji.
- Stan „brak danych” oddzielony od ceny 0.
- Wykres historii ceny dla pojedynczej karty.
- Widoczna informacja, że cena jest orientacyjna i pochodzi z ostatniego udanego odczytu.

## Bezwzględne granice funkcjonalności

Moduł nie może:

- kupować ani wystawiać kart;
- tworzyć, akceptować ani anulować ofert wymiany;
- obsługiwać ekwipunku zalogowanego konta;
- logować się na Steam;
- automatyzować działań na rynku;
- obiecywać aktualnej ceny, gdy ostatni odczyt jest stary lub źródło niedostępne.

## Kryteria akceptacji

- Brak dostępu do `tokens`, `guard` i `sessions`.
- Każde żądanie ma limit czasu i cache.
- 429 zatrzymuje dalsze odpytywanie na określony czas.
- Cena zawsze ma walutę i znacznik czasu.
- Nie ma żadnego kodu transakcyjnego ani operacji modyfikujących rynek.
