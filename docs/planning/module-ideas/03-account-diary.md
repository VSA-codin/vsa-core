<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Moduł: Account Diary

**ID:** `account-diary`  
**Priorytet:** średni  
**Status:** propozycja; wymaga nowego, tylko do odczytu capability.

## Cel

Prowadzić lokalny dziennik stanów kont: kiedy konto było online, kiedy się rozłączyło, jak długo trwał problem i kiedy wróciło do normalnej pracy. Panel główny pokazuje stan bieżący, a ten moduł ma pokazać historię.

## Funkcje MVP

1. Historia zmian statusu konta.
2. Czas online/offline w obserwowanym okresie.
3. Liczba przejść do reconnecting / blocked / needs-login — zgodnie z rzeczywistymi statusami przekazanymi przez rdzeń.
4. Oś czasu zdarzeń per konto.
5. Filtry zakresu i eksport CSV.
6. Oznaczenie przerw w zbieraniu danych, np. gdy sam VSA był wyłączony.

## Integracja z VSA 0.32.0

Obecna metoda `sessions.list()` zwraca SteamID i nazwę dla zalogowanych obiektów, a capability `sessions` obejmuje także metody o skutkach ubocznych, takie jak `renew`. Nie należy przyznawać całego `sessions` tylko po to, aby moduł mógł czytać statusy.

Zaproponować w rdzeniu osobne capability **`accountStatusRead`**, zawierające tylko metodę odczytu:

```js
accountStatusRead.list()
// [{ accountId, label, status, observedAt }]
```

`accountId` powinien być neutralnym, stabilnym identyfikatorem; `label` publiczną nazwą profilu lub neutralną nazwą. Nie zwracać loginów, SteamID64, cookies, tokenów, Guard ani obiektów klienta. `status` ma pochodzić ze stanu Idlera, a nie być zgadywany przez moduł.

Dodać capability do:

- `src/module-host.js` — lista capability;
- `src/module-child.js` — proxy z jedną metodą `list`;
- `src/capabilities.js` — sanitizowany odczyt statusów;
- `src/config.js` — walidacja `modules[].grant`;
- testów kontraktu i izolacji.

**Nie używać obecnego `sessions` w trybie obejścia.**

## Zbieranie i przechowywanie

Moduł próbkuje statusy raz na 30–60 sekund. W historii zapisuje tylko zmiany, nie każdy identyczny odczyt. Domyślna retencja: 90 dni.

Jeżeli moduł lub cały VSA był wyłączony, nie wolno dopisywać fikcyjnego czasu offline. Należy zapisać przerwę w obserwacji i pokazać ją na osi czasu.

Pliki modułu: `{MODULE}/data/events.jsonl` lub mała baza lokalna bez dodatkowej usługi. Zapis musi być odporny na przerwany proces i częściowo uszkodzony ostatni rekord.

## Widok panelu

- Lista kont i bieżący status.
- Oś czasu z kolorami statusów.
- Podsumowanie: uptime obserwowany, liczba rozłączeń, najdłuższa przerwa.
- Filtr „pokaż tylko problemy”.
- Eksport zdarzeń.

## Bezpieczeństwo i prywatność

- `needs`: `accountStatusRead` po dodaniu do rdzenia.
- `tokens`, `guard` i `sessions` nie są potrzebne.
- `sandbox.write`: `{MODULE}/data`.
- Bez połączeń zewnętrznych.
- Nie przechowywać loginów ani pełnych identyfikatorów Steam.

## Kryteria akceptacji

- Dziennik rozpoznaje zmianę statusu tylko wtedy, gdy potwierdza ją rdzeń.
- Przerwa w obserwacji nie jest liczona jako offline.
- Brakujące konto nie jest automatycznie uznawane za wylogowane bez osobnego statusu.
- Retencja, uszkodzony plik i restart modułu są przetestowane.
- Moduł nie ma żadnej metody zmiany statusu ani odnawiania sesji.
