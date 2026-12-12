<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Moduł: Resource History

**ID:** `resource-history`  
**Priorytet:** średni  
**Status:** podstawowa wersja możliwa bez nowych capability; metryki procesu VSA wymagałyby rozszerzenia rdzenia.

## Cel

Dodać historię wykorzystania zasobów hosta, na którym działa VSA. Panel główny pokazuje bieżący stan maszyny; moduł ma pokazać trendy, piki obciążenia i problemy, które występują cyklicznie.

## Funkcje MVP

1. Historia zajętości RAM hosta.
2. Historia wolnej pamięci.
3. Obciążenie systemu (`load average`, jeśli platforma je udostępnia).
4. Uptime maszyny.
5. Wykresy 1h / 24h / 7 dni.
6. Progi ostrzegawcze konfigurowane przez użytkownika.
7. Oznaczanie luk w pomiarach po zatrzymaniu VSA lub modułu.

## Ograniczenia pomiaru

Wersja bez zmian w rdzeniu mierzy zasoby **całego hosta** przez wbudowany moduł Node `os`. Nie mierzy dokładnie pamięci procesu głównego VSA ani dysku katalogu danych VSA. Nie wolno opisywać `process.memoryUsage()` procesu modułu jako RAM całego VSA.

Opcjonalna przyszła integracja: dodać bezpieczne, tylko do odczytu capability `systemRead`, które zwróci sanitizowany snapshot hosta i procesu głównego. Bez ścieżek, sekretów, zmiennych środowiskowych i pełnego obiektu `process`.

## Implementacja bez zmian w rdzeniu

- Odczytywać `os.totalmem()`, `os.freemem()`, `os.loadavg()`, `os.uptime()` i próbki `os.cpus()`.
- CPU usage wyliczać z różnicy dwóch kolejnych próbek czasu CPU; nie traktować `loadavg` jako procentowego CPU.
- Na systemach, gdzie metryka nie jest obsługiwana, pokazać „niedostępne”, a nie zero.
- Próbkować co 60 sekund; pozwolić użytkownikowi wyłączyć zbieranie.
- Zapisywać dane do `{MODULE}/data/` i ograniczyć retencję do 7–30 dni.

## Widok panelu

- Karty: RAM użyty, RAM wolny, uptime.
- Wykres RAM i CPU.
- Informacja o platformie i niedostępnych metrykach.
- Lista przekroczeń progów.
- Ustawienia interwału i retencji.

## Bezpieczeństwo i prywatność

- `needs`: `[]` w MVP.
- `sandbox.write`: `{MODULE}/data`.
- Brak sieci i brak zewnętrznej analityki.
- Nie zbierać nazw użytkowników systemowych, list procesów, adresów IP ani treści środowiska.
- `stop()` musi zatrzymywać interwał i zwalniać zasoby.

## Kryteria akceptacji

- Nieobsługiwane metryki są oznaczane jako brak danych.
- CPU jest liczone z delty próbek.
- Moduł nie nazywa własnego zużycia RAM zużyciem VSA Core.
- Historia ma limit rozmiaru i retencji.
- Po wyłączeniu modułu nie pozostają aktywne timery.
