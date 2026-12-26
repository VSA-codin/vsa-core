<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# VSA — Security, Privacy & Community-First Master Roadmap

> **Dokument dla Claude Code / Claude.** Traktuj go jako nadrzędny brief architektoniczny dla rozwoju VSA. Nie jest zgodą na natychmiastowy, szeroki refaktor. Najpierw przeprowadź audyt repozytorium i przygotuj plan oparty na rzeczywistym kodzie.
>
> **Punkt odniesienia:** archiwum `vsa-core-repo-v0.32.0.zip`, wersja pakietu `0.32.0`. Jeżeli pracujesz na nowszej wersji, najpierw ustal różnice i nie zakładaj, że ścieżki, API lub zachowanie nadal są takie same.

---

## 0. Misja projektu — najważniejszy kontekst

VSA jest i ma pozostać **darmowym, otwartym projektem dla społeczności**. Każdy powinien móc pobrać repozytorium z GitHuba, uruchomić VSA na własnym komputerze lub serwerze i korzystać z pełnego zestawu oficjalnych funkcji bez abonamentu, obowiązkowego konta VSA, płatnej aktywacji ani centralnej usługi autora.

Nie budujemy komercyjnej platformy hostowanej. Nie chcemy uzależniać użytkowników od serwera utrzymywanego przez autora. Docelowo VSA ma być prywatnym, samodzielnie hostowanym centrum zarządzania własnymi kontami Steam i funkcjami projektu.

### Główna wizja

Zbudować projekt, który społeczność ceni za:

1. **Prywatność:** dane i konfiguracja pozostają na urządzeniu/serwerze użytkownika; brak ukrytej telemetrii i zbędnych połączeń zewnętrznych.
2. **Bezpieczeństwo:** sekrety, panel, moduły, aktualizacje, kopie zapasowe i proces rozwoju są projektowane z myślą o ograniczaniu ryzyka.
3. **Kontrolę:** użytkownik rozumie, co VSA robi, jakie dane przechowuje, z kim się komunikuje i jakie uprawnienia ma każda funkcja.
4. **Kompletność:** podstawowe funkcje są dostępne za darmo, a społeczność może rozwijać dodatki bez modyfikowania Core.
5. **Stabilność:** aktualizacje nie psują działających instalacji; awarie są wykrywane, diagnozowane i bezpiecznie odtwarzane.
6. **Otwarty rozwój:** jasna dokumentacja, API, SDK, testy, publiczna roadmapa, tłumaczenia i przewidywalny proces współpracy.

**Priorytet projektu:** bezpieczeństwo i prywatność > niezawodność > użyteczność > liczba funkcji. Nie dodawaj funkcji kosztem tych zasad.

### Niezmienna zasada

Nie obiecuj „pełnego bezpieczeństwa”, „niewykrywalności”, braku sankcji na Steam ani ochrony przed każdym możliwym atakiem. Bezpieczeństwo zawsze zależy także od hosta, systemu operacyjnego, konfiguracji użytkownika, zależności i zasad usług zewnętrznych.

---

## 1. Co już istnieje w wersji 0.32.0 — nie dubluj tego

Najpierw zweryfikuj te informacje w kodzie konkretnego checkoutu. Poniższe punkty wynikają z archiwum 0.32.0, a nie z założeń o przyszłej wersji.

### Potwierdzone podstawy

- `package.json` wskazuje wersję `0.32.0`, Node.js `>=20` oraz podstawowe zależności `steam-user`, `steam-session` i `qrcode-terminal`.
- README opisuje brak telemetrii, analityki, automatycznego sprawdzania aktualizacji i serwera utrzymywanego przez autorów. Wymienia komunikację ze Steam oraz opcjonalne integracje, np. Telegram.
- Panel WWW jest domyślnie wyłączony; przykładowa konfiguracja wskazuje `127.0.0.1` jako adres nasłuchu. Dokumentacja zaleca pozostawienie loopback i korzystanie z SSH tunnel przy dostępie zdalnym.
- `src/vault.js` realizuje szyfrowanie AES-256-GCM. W kodzie rozdzielone są domeny kluczy `sessions` i `guard`; klucze mogą pochodzić m.in. z plików, zmiennych wskazujących pliki lub systemd credentials. AAD wiąże zaszyfrowaną wartość z jej kontekstem.
- Dokumentacja Vault jasno zaznacza ograniczenie: szyfrowanie danych w spoczynku nie chroni przed złośliwym kodem działającym jako ten sam użytkownik ani przed rootem, gdy proces ma dostęp do klucza.
- `src/module-host.js` uruchamia moduł w osobnym procesie z użyciem Node Permission Model i ograniczeniami ścieżek plików. Moduły dostają capabilities z allowlisty: `profileNames`, `sessions`, `tokens`, `guard`.
- Komentarz w `src/module-host.js` oraz `docs/MODULES.md` jawnie zaznaczają, że moduł nadal ma dostęp do sieci, a capability `tokens` może udostępnić tokeny logowania. `isolateModules: false` uruchamia moduły bez tej izolacji, w procesie panelu.
- Moduły nie są automatycznie pobierane przez program; ich lokalizacje są podawane w konfiguracji. Dokumentacja przewiduje maksymalnie 8 modułów.
- Panel ma uwierzytelnianie, sesje cookie i kontrole żądań. Należy je audytować i testować, a nie zastępować bez potrzeby.
- `SECURITY.md` ma procedurę zgłaszania podatności prywatnie.
- CI uruchamia `npm ci --ignore-scripts`, sprawdzenie składni, testy, kontrolę plików sekretów w Git oraz `scripts/audit-gate.js` dla podatności zależności.
- Projekt ma testy bez konieczności logowania do prawdziwego Steam i testy gwarancji dotyczące zakresu działań aplikacji.
- Istnieją backup/restore, `backup-verify`, mechanizmy samonaprawy, watchdog i aktualizator z automatycznym rollbackiem — zweryfikuj ich rzeczywiste zakresy przed proponowaniem nowych, równoległych mechanizmów.
- Obecny panel ma już m.in. zarządzanie wieloma kontami, gry/rotację, farmienie kart, statystyki, stan maszyny, QR login, ustawienia, logi i języki.

### Znane punkty do sprawdzenia w audycie

1. README w archiwum `0.32.0` nadal podaje w sekcji Status wersję `0.30.0`. Sprawdź również pozostałe dokumenty i przykłady instalacji pod kątem rozjazdów.
2. `module-host.js` ogranicza dostęp do plików, ale sam komentarz kodu potwierdza brak ograniczenia sieci w obecnym modelu uruchomienia. To ważniejszy temat niż dodawanie kolejnych modułów.
3. `tokens` jest capability wysokiego ryzyka. Nie traktuj jej jak zwykłego uprawnienia. Sprawdź, czy obecne moduły naprawdę wymagają surowego tokenu, i czy operację można zastąpić brokerem funkcji w Core.
4. `isolateModules: false` osłabia granicę bezpieczeństwa. Sprawdź, czy użytkownik jest o tym ostrzegany odpowiednio wyraźnie i czy taki tryb może być wyłączony z normalnej ścieżki instalacji.
5. W CI używane są referencje akcji GitHub w rodzaju `actions/checkout@v4` i `actions/setup-node@v4`. Oceń pinowanie akcji do pełnych SHA, zakres uprawnień tokena `GITHUB_TOKEN` i odporność workflow na niebezpieczne zdarzenia PR.
6. CI zawiera krok `npm rebuild sqlite3`; ustal, czy nadal jest niezbędny dla obecnego workspace i czy nie wykonuje niepotrzebnego kodu instalacyjnego.
7. Sprawdź prawdziwy zakres testów aktualizatora, rollbacku, backupów i odtwarzania kluczy. Sam fakt istnienia komendy nie oznacza, że wszystkie scenariusze awarii są pokryte.
8. Nie zakładaj, że `Node Permission Model` jest pełną piaskownicą dla złośliwego kodu. Oficjalna dokumentacja Node ostrzega, że ten model nie daje gwarancji bezpieczeństwa wobec malicious code. To ograniczenie musi znaleźć się w projekcie i dokumentacji.

---

## 2. Zasady, których nie wolno naruszać

### Prywatność

- Brak telemetrii, analityki, śledzenia użycia, identyfikatorów instalacji i automatycznego raportowania crashy.
- Brak obowiązkowego konta VSA, centralnego backendu, licencji online i serwera autora.
- Brak automatycznego wysyłania logów, statystyk, list kont, AppID, danych profili, tokenów lub konfiguracji.
- Brak zdalnego dostępu włączonego domyślnie.
- Aktualizacje i pobieranie dodatków nie mogą odbywać się po cichu.
- Każde połączenie zewnętrzne musi mieć jasny cel, być opisane w dokumentacji i należeć do jawnej listy usług.
- Użytkownik może wyłączyć opcjonalne integracje i pobieranie elementów, które nie są konieczne do podstawowego działania.
- Raport diagnostyczny jest generowany lokalnie, domyślnie z redakcją danych i bez automatycznego uploadu.

### Sekrety i konta

- Nigdy nie zapisuj haseł Steam, kodów Steam Guard, cookies, refresh tokenów ani kluczy w logach, telemetryce, URL-ach, komunikatach błędów lub raportach diagnostycznych.
- Moduł nie powinien otrzymywać surowego sekretu, jeżeli może zamiast tego poprosić Core o wykonanie jednej, wąsko zdefiniowanej operacji.
- Sekrety są domyślnie wyłączone z eksportów i raportów.
- Operacje na sekretach muszą być jawne, minimalne, audytowalne i możliwe do odwołania.
- Nie twórz mechanizmów pozyskiwania haseł ani ukrytego obchodzenia uwierzytelniania Steam.
- Nie wykonuj automatycznych operacji wysokiego ryzyka bez wyraźnej zgody użytkownika.

### Moduły

- Żaden moduł nie otrzymuje dostępu do danych Core tylko dlatego, że został umieszczony w katalogu.
- Brak dostępu do sekretów i sieci jest preferowanym ustawieniem początkowym.
- Każde uprawnienie ma być ograniczone do konkretnego zasobu, konta, metody i czasu, jeśli to możliwe.
- Instalacja, aktualizacja, zmiana uprawnień i usunięcie modułu wymagają świadomej decyzji użytkownika.
- „Reviewed” nie oznacza „bezpieczny”; status przeglądu nie może tworzyć fałszywego poczucia bezpieczeństwa.

### Rozwój

- Nie usuwaj istniejących funkcji bez analizy wpływu, uzasadnienia i migracji.
- Nie wprowadzaj dużych refaktorów tylko po to, aby dopasować kod do tej roadmapy.
- Najpierw testy i plan, potem małe, odwracalne zmiany.
- Nie zmieniaj zachowania logowania, szyfrowania, backupu, aktualizacji ani modułów bez osobnego planu migracji i testów regresji.
- Nie testuj na prywatnych/produkcyjnych kontach Steam ani na prawdziwych tokenach. Używaj mocków i syntetycznych fixture'ów.

---

## 3. Threat model — co chronimy i przed kim

Przygotuj dokument `docs/THREAT-MODEL.md`. Użyj prostego, czytelnego modelu zagrożeń (np. STRIDE) i diagramu przepływu danych.

### Chronione zasoby

- Steam refresh tokens i cookies sesji w pamięci.
- Sekrety Steam Guard oraz pliki/klucze Vault.
- Hashe hasła i token panelu, sesje panelu.
- Kopie zapasowe i dane potrzebne do odtworzenia.
- Konfiguracja, historia, logi i statystyki.
- Dane kont i profile, nawet jeśli publiczne — zestawienie ich może ujawniać prywatne zachowania.
- Kod Core, paczki wydań, zależności i moduły.
- Proces aktualizacji i mechanizm przywracania.

### Przeciwnicy / scenariusze

Rozpatrz przynajmniej:

1. Osobę z dostępem do sieci, która próbuje wykorzystać panel wystawiony zbyt szeroko.
2. Stronę internetową próbującą wykonać żądanie do lokalnego panelu użytkownika (CSRF, DNS rebinding, błędny Origin/Host).
3. Złośliwy albo przejęty moduł społecznościowy.
4. Podatną lub przejętą zależność npm.
5. Złośliwą albo błędnie przygotowaną aktualizację.
6. Przypadkowe opublikowanie sekretu w Git, logu, issue lub raporcie.
7. Utratę, uszkodzenie albo kradzież katalogu danych lub kopii zapasowej.
8. Błąd uprawnień systemu plików, błędną konfigurację serwera lub uruchomienie jako root.
9. Awarię systemu, przerwanie zapisu, pełny dysk, brak pamięci i nieudane odtwarzanie.
10. Złośliwy kod działający jako ten sam użytkownik systemowy lub administrator/root — jasno opisz, czego VSA nie może przed nim ochronić.

### Granice ochrony

- Szyfrowanie danych w spoczynku nie chroni przed malware działającym jako użytkownik uruchamiający VSA ani przed rootem, jeśli proces musi odszyfrować dane.
- Izolacja procesu Node jest warstwą ograniczającą przypadkowe działania, a nie dowodem, że arbitralny, złośliwy JavaScript jest bezpieczny.
- Podpis i provenance potwierdzają pochodzenie artefaktu/builda w określonym modelu zaufania; nie dowodzą, że kod nie ma błędów lub jest bezpieczny.
- Bezpieczeństwo lokalnej instalacji zależy także od aktualizacji systemu, konta użytkownika, firewalla, kopii zapasowych i dostępu do hosta.
- Nie da się zagwarantować braku ograniczeń konta Steam. Automatyzacja podlega zasadom Valve i może nieść ryzyko po stronie konta.

Każde zabezpieczenie opisz przez: zagrożenie → kontrolę → ograniczenia → test dowodzący działania.

---

## 4. Najważniejszy obszar: moduły i granice zaufania

To powinien być jeden z pierwszych projektów architektonicznych. Obecna architektura osobnego procesu jest dobrym początkiem, ale nie wystarcza do traktowania dowolnego modułu społecznościowego jako zaufanego.

### 4.1. Capability broker zamiast surowego dostępu

Zaprojektuj broker capabilities w Core.

- Moduł otrzymuje wyłącznie małe, typowane operacje, np. `statistics.readSummary`, `accounts.readStatus`, `notifications.sendLocal` — nazwy są przykładami do zaprojektowania, nie istniejącym API.
- Nie przekazuj surowych obiektów kont, tokenów, cookies, kluczy, ścieżek katalogu danych ani całych obiektów konfiguracji.
- Każda metoda ma schemat wejścia/wyjścia, limity rozmiaru, timeout, rate limit, walidację, zakres kont i jawny poziom ryzyka.
- Odrzucaj nieznane metody i nieoczekiwane pola. Nie używaj ogólnych wywołań typu `readFile(path)` lub `request(url)` jako capability.
- Uprawnienia muszą mieć minimalny zakres i być rozłączne. Preferuj odczyt nad zapisem.
- Operacje zmieniające stan konta wymagają dodatkowej zgody lub ograniczonej polityki użytkownika.
- Zamiast capability `tokens` preferuj operacje wykonywane w Core, tak aby moduł nie otrzymywał wartości tokenu.
- Każde przyznanie i odebranie uprawnienia ma być widoczne w panelu.

### 4.2. Sieć modułów — domyślnie deny

Docelowo moduł nie powinien mieć dostępu do sieci, dopóki użytkownik nie przyzna go jawnie.

- Manifest modułu deklaruje domeny/hosty, protokoły i uzasadnienie połączenia.
- Zgoda na sieć jest osobna od uprawnienia do danych kont.
- Nie pozwalaj manifestowi deklarować `*` jako zwykłej, bezpiecznej opcji.
- Pokaż użytkownikowi rzeczywisty zakres, a nie tylko „Internet access”.
- Core powinien mieć listę własnych wymaganych hostów i test potwierdzający, że inne hosty nie są używane.
- Rozważ ograniczenie ruchu na poziomie systemu operacyjnego lub kontenera, nie tylko wewnątrz Node.
- Nie twierdź, że Node Permission Model ogranicza sieć w każdej wspieranej wersji Node. Sprawdź macierz wersji i dostępnych funkcji runtime. Obecne `engines.node >=20` oznacza, że nie wolno zakładać funkcji dostępnych wyłącznie w nowszych wersjach.

### 4.3. Mocniejsza izolacja dla rozszerzeń zewnętrznych

Zaproponuj tryby izolacji z jasno opisanym poziomem zaufania:

- **Core/built-in:** oficjalny kod kontrolowany w tym samym repozytorium, testowany razem z Core.
- **Isolated process:** obecny model osobnego procesu i ograniczeń Node; opisany jako warstwa ograniczająca, nie pełna piaskownica dla złośliwego kodu.
- **OS sandbox/container (opcjonalny, mocniejszy):** dla modułów zewnętrznych rozważ rootless container, seccomp/AppArmor lub inną natywną izolację odpowiednią dla danego systemu. Nie zakładaj, że jeden mechanizm działa identycznie na Linux, Windows i macOS.
- **Untrusted/disabled:** moduł bez przeglądu nie jest uruchamiany automatycznie; użytkownik dostaje jasne ostrzeżenie i opis ryzyka.

Nie włączaj po cichu `isolateModules: false`. Jeśli tryb bez izolacji pozostaje jako kompatybilność, musi być oznaczony jako ryzykowny, mieć ostrzeżenie przy uruchomieniu i nie być domyślną ścieżką. Zbadaj możliwość jego wycofania w przyszłej wersji z planem migracji.

### 4.4. Manifest i rejestr modułów

Rozważ wersjonowany manifest z polami:

- `id`, `name`, `version`, `description`, `author`, `license`;
- wspierane wersje VSA i Node;
- entrypoints;
- wymagane capabilities i uzasadnienie każdej;
- wymagane hosty sieciowe i uzasadnienie;
- zakres zapisu/odczytu w module data directory;
- informacja, czy moduł przechowuje dane użytkownika i jakie;
- hash paczki i dane podpisu/provenance wydania;
- publiczny URL kodu źródłowego i instrukcja budowania;
- deklaracja migracji danych przy aktualizacji.

Waliduj ścieżki po kanonikalizacji, symlinki, traversal, nieoczekiwane pliki, wielkość manifestu i paczki. Nie pozwól, aby zapis lub odczyt uciekał poza dozwolony katalog przez `..`, symlink albo zmianę ścieżki po walidacji.

### 4.5. Moduły nie mogą aktualizować się same

- Brak cichego instalowania i samoczynnych aktualizacji.
- Pokaż zmianę wersji, hash, źródło, nowe uprawnienia i changelog.
- Każda nowa capability wymaga ponownej zgody.
- Użytkownik może cofnąć aktualizację i usunąć dane modułu.
- Przed aktualizacją zrób kopię danych modułu, jeśli ma stan.
- Katalog/community hub nie powinien wykonywać kodu ani pośredniczyć w sekretach; może być statycznym indeksem i linkami do publicznych wydań.

---

## 5. VSA Security Center — dowody zamiast zielonych znaczków

Zaprojektuj jedno centrum bezpieczeństwa dostępne z panelu i CLI, np. `vsa-idle security audit` lub zgodnie z konwencją istniejącego CLI.

### Przykładowe kontrole

- Czy panel jest wyłączony, loopback-only, czy wystawiony poza host?
- Czy panel ma silne uwierzytelnianie, sensowny czas sesji i rate limiting?
- Czy TLS jest wymagany, jeżeli panel jest dostępny zdalnie?
- Czy katalogi danych i kluczy mają właściwe prawa systemu plików/ACL?
- Czy proces działa jako root? Jeśli tak, pokaż ostrzeżenie i rekomendację osobnego użytkownika.
- Czy klucze Vault istnieją, czy są oddzielone od danych, czy da się je odczytać i czy kopia odzyskiwania jest dostępna?
- Czy w repozytorium lub katalogu danych nie ma nieoczekiwanych plików sekretów?
- Czy logi zawierają wzorce przypominające sekrety? Sprawdzaj bez wyświetlania wartości.
- Czy moduły działają w izolacji? Jakie capabilities i hosty mają przyznane?
- Czy istnieją nieaktualne moduły, zależności z podatnościami lub wydania bez weryfikowalnego pochodzenia?
- Czy backup jest aktualny i czy ostatni test odtworzenia przeszedł?
- Czy konfiguracja systemd/Docker ogranicza uprawnienia procesu?
- Czy nie ma aktywnego debug inspectora lub niepotrzebnych portów?

### Bardzo ważne: statusy

Nie pokazuj ogólnego „VSA jest bezpieczne” na podstawie kilku kontroli. Każda pozycja musi mieć status:

- `PASS` — kontrola została wykonana i warunek został potwierdzony;
- `WARN` — istnieje ryzyko lub nieidealna konfiguracja;
- `FAIL` — wykryto problem wymagający działania;
- `NOT CHECKED` — kontrola nie była możliwa;
- `NOT APPLICABLE` — dana funkcja nie jest używana.

Każdy wynik powinien zawierać dowód, zakres, datę, ograniczenia i instrukcję naprawy. Security Center nie powinien automatycznie modyfikować konfiguracji bez zgody.

### CLI i eksport

- Obsłuż czytelny raport tekstowy i JSON dla skryptów.
- Raport jest lokalny; nie jest automatycznie wysyłany.
- Przed eksportem pokaż podgląd danych i wykonaj redakcję.
- Nie umieszczaj w raporcie wartości tokenów, cookies, haseł, kluczy ani kodów 2FA.

---

## 6. Panel WWW i lokalne API

Obecny panel ma już podstawowe zabezpieczenia — nie przepisuj go bez audytu. Przygotuj checklistę weryfikacji.

### Wymagania

1. Loopback-only i wyłączony panel pozostają domyślnymi ustawieniami.
2. Dostęp zdalny ma być opisany jako opcjonalny i zalecany przez SSH tunnel lub zaufany VPN; bez instrukcji wystawiania panelu bezpośrednio do publicznego internetu.
3. Jeżeli użytkownik świadomie wystawia panel przez reverse proxy, wymagaj TLS i waliduj `Host`, `Origin`, cookies oraz nagłówki proxy.
4. Sprawdź CSRF, DNS rebinding, XSS, clickjacking, request smuggling, path traversal, brute force, session fixation i błędy kontroli dostępu.
5. Sprawdź CSP, `HttpOnly`, `SameSite`, `Secure`, rotację sesji, wylogowanie i unieważnianie aktywnych sesji.
6. Dodaj możliwość unieważnienia wszystkich sesji panelu i tokenów API.
7. Rate limiting ma obejmować logowanie, wrażliwe operacje i endpointy kosztowne zasobowo.
8. Błędy nie mogą ujawniać stack trace, ścieżek, sekretów ani wewnętrznych danych kont.
9. Brak zewnętrznych CDN, skryptów analitycznych i zewnętrznych fontów w panelu. Wszystkie zasoby UI powinny być hostowane lokalnie.
10. Dodaj testy z wrogim Origin/Host, pustym/niepoprawnym Content-Type, dużym body, zbyt dużą liczbą żądań i brakiem sesji.

### API dla społeczności

Projektuj API jako osobną, wersjonowaną powierzchnię, nie jako bezpośredni dostęp do wewnętrznych obiektów Core.

- Tylko lokalnie domyślnie.
- Osobne tokeny API od sesji panelu.
- Token API przechowywany w postaci bezpiecznego hasha, jeśli architektura pozwala na weryfikację bez odzyskania wartości.
- Zakresy typu read-only i write-only dla konkretnych operacji.
- Tokeny z datą ważności, możliwością rotacji i natychmiastowego odwołania.
- Limity zapytań i ograniczenia zakresu kont.
- Nigdy nie przekazuj tokenów Steam przez API jako zwykłego pola.
- Dokumentacja OpenAPI i przykładowe klienty bez sekretów.
- Webhooki są opt-in, mają podpisywanie payloadów, ograniczenia hostów, możliwość redakcji pól oraz historię dostarczenia. Nie mogą tworzyć otwartego proxy SSRF.

---

## 7. Vault, sekrety i odzyskiwanie

Obecny Vault jest dobrą podstawą. Rozwijaj go bez osłabiania istniejącego formatu i bez nieprzemyślanej migracji.

### Proponowane usprawnienia

- Udokumentowany proces rotacji kluczy i ponownego szyfrowania wszystkich danych.
- Dry-run rotacji oraz weryfikacja wszystkich rekordów przed podmianą.
- Bezpieczny rollback w razie przerwania rotacji.
- Wyraźny status źródła klucza: plik, systemd credential, inny provider.
- Ostrzeżenie, gdy klucz i zaszyfrowane dane znajdują się w tej samej kopii lub tym samym katalogu.
- Instrukcja odzyskiwania po utracie klucza — bez obiecywania odzyskania danych, jeśli klucz rzeczywiście zaginął.
- Zalecenie oddzielnej, offline'owej kopii kluczy odzyskiwania.
- Rozważenie integracji z natywnym menedżerem sekretów systemu tylko wtedy, gdy jest stabilna, testowalna i nie pogarsza przenośności.
- Minimalizacja czasu życia sekretów w pamięci i ograniczanie ich kopii; nie obiecuj niezawodnego zerowania wszystkich stringów JavaScript.
- Nie zapisuj sekretów w argumentach CLI, zmiennych środowiskowych zawierających wartość, nazwach plików lub komunikatach procesu. Preferuj bezpieczne pliki/credentials i prompt bez echa.
- Ogranicz dostęp do debuggera, heap snapshotów i core dumpów w konfiguracji produkcyjnej.

### Security event log

Dodaj lokalny dziennik zdarzeń bezpieczeństwa, ale bez wrażliwych wartości.

Przykładowe zdarzenia: logowanie do panelu, nieudane logowanie, zmiana uprawnienia modułu, instalacja/aktualizacja modułu, rotacja klucza, rozpoczęcie/koniec backupu, nieudana weryfikacja podpisu, zmiana ekspozycji panelu.

Rozważ łańcuch hashy, żeby wykrywać przypadkowe lub proste modyfikacje historii. Opisz jednak, że lokalny administrator/root może usunąć lub podmienić cały dziennik — nie nazywaj go odpornym na administratora ani „niezmiennym”.

---

## 8. Backup & Recovery — odporność na utratę danych

Nie wystarczy utworzyć backup. Użytkownik musi wiedzieć, czy da się go odtworzyć.

### Wymagane usprawnienia

- Czytelny manifest backupu: wersja formatu, wersja VSA, zakres danych, data i lista komponentów — bez sekretów.
- Integralność i uwierzytelnienie całego archiwum przed odtworzeniem.
- Weryfikacja backupu bez zapisu oraz test restore do tymczasowego katalogu.
- Plan migracji ze starszych formatów.
- Kopie konfiguracji/statystyk osobno od sekretów — użytkownik może eksportować konfigurację bez danych logowania.
- Możliwość wyłączenia konkretnych kategorii danych z backupu.
- Ostrzeżenie, jeżeli kopia jest stara, niekompletna, niesprawdzona albo nie ma dostępnego klucza do jej otwarcia.
- Procedura „backup restore drill” i testy automatyczne na mockach.
- Zasada 3-2-1 może być opisana jako opcjonalna rekomendacja dla użytkownika, ale VSA nie może wymagać zewnętrznej chmury.
- Integracje zdalne (Telegram, SFTP, WebDAV itp.) są opcjonalne i wyłączone domyślnie. Każda musi mieć opis przepływu danych i ryzyka.
- Jeżeli plik backupu i hasło są wysyłane przez ten sam kanał, Security Center powinien ostrzec o ryzyku. Preferuj rozdzielenie kanałów lub ręczne przekazanie hasła.

### Purge i retencja

- Udokumentuj, co usuwa `purge`, a czego nie usuwa (np. kopie w innych lokalizacjach, snapshoty systemowe, backupy zewnętrzne).
- Dodaj lokalne ustawienia retencji logów, historii zdarzeń, cache i danych modułów.
- Nie obiecuj bezwzględnego „secure erase” na SSD, copy-on-write filesystemach, snapshotach i nośnikach zewnętrznych.
- Użytkownik musi mieć podgląd, co zostanie usunięte, oraz potwierdzać destrukcyjne operacje.

---

## 9. Network & Privacy Center

Zaprojektuj lokalny widok przepływu danych i połączeń.

### Funkcje

- Lista hostów kontaktowanych przez Core i osobno przez każdy moduł.
- Powód połączenia, komponent, kiedy ostatnio użyto, czy funkcja jest opcjonalna.
- Odróżnienie połączeń wymaganych od opcjonalnych (np. Steam, Steam Community, obrazy, Telegram, katalog dodatków).
- Test egress: porównuje rzeczywisty ruch w testach z jawnie utrzymywaną allowlistą hostów.
- Moduły dostają osobną politykę sieciową; domyślnie brak sieci.
- Możliwość wyłączenia artwork, integracji i opcjonalnych zapytań.
- Brak „ukrywania” lub maskowania automatyzacji. Nie dodawaj proxy rotation, anti-detection, spoofingu ani obchodzenia zabezpieczeń usług zewnętrznych.

### Privacy report

Dodaj lokalny raport:

- jakie kategorie danych przechowuje VSA;
- gdzie są przechowywane;
- które kategorie są szyfrowane;
- które dane trafiają do pamięci tylko na czas działania;
- jakie moduły mają dostęp do konkretnych kategorii;
- jakie hosty otrzymują ruch;
- jak długo dane są przechowywane;
- jak wyeksportować lub usunąć dane.

Raport ma być generowany z rzeczywistej konfiguracji, nie z marketingowych deklaracji.

---

## 10. Secure Update & Software Supply Chain

Użytkownik powinien móc zweryfikować, skąd pochodzi release i czy pobrany artefakt odpowiada opublikowanemu wydaniu.

### Wymagania

1. Publikuj SHA-256 dla archiwów i obrazów, ale wyjaśnij, że sam hash pobrany z tego samego niezaufanego miejsca nie dowodzi autentyczności.
2. Podpisuj wydania lub używaj weryfikowalnych attestations/provenance.
3. Dla GitHub Releases rozważ GitHub Artifact Attestations i weryfikację przez GitHub CLI; sprawdź aktualną składnię, minimalne wersje CLI oraz ograniczenia przed wdrożeniem.
4. Wybierz stabilny model zaufania: oczekiwana tożsamość workflow, repozytorium, ref/tag i digest artefaktu muszą być weryfikowane. Nie akceptuj dowolnego podpisu.
5. Generuj SBOM dla wydań, np. CycloneDX albo SPDX, i publikuj go jako artefakt.
6. Dodaj automatyczne skanowanie zależności, kodu i sekretów. Utrzymuj istniejący `audit-gate.js`, ale sprawdź, czy wyjątki są uzasadnione, ograniczone czasowo i przeglądane.
7. Pinuj GitHub Actions do pełnych commit SHA; nadaj każdemu workflow minimalne `permissions`.
8. Zabezpiecz release workflow przed uruchamianiem z niezaufanych pull requestów. Sekrety publikacyjne nie mogą być dostępne w testowych workflow.
9. Release powinien być zbudowany z tagu/revision, a provenance powinno wskazywać commit, workflow i zależności.
10. Rozważ reproducible builds, jeżeli dla konkretnego artefaktu można realnie zagwarantować powtarzalność. Nie deklaruj odtwarzalności bez testu porównania digestów.
11. Weryfikuj podpis/provenance przed instalacją lub aktualizacją. W przypadku niepowodzenia przerwij operację; nie oferuj ukrytego „continue anyway”.
12. Zachowaj istniejący rollback, ale dodaj testy: pobieranie przerwane, niewłaściwy hash, zły podpis, brak miejsca, nieudana migracja, uszkodzony release, service nie startuje.
13. Dodaj kanał aktualizacji `stable` i ewentualnie `preview`, ale bez automatycznego pobierania w tle. Sprawdzanie aktualizacji może być ręczne i bez telemetrii.

### Zależności

- Zachowuj lockfile i używaj `npm ci` w CI.
- Uzasadniaj każdą nową zależność, zwłaszcza taką, która wykonuje skrypty instalacyjne, ma natywne rozszerzenia lub dotyka uwierzytelniania.
- Rozważ ograniczenie liczby zależności i zależności transitive.
- Zapisuj powód wyjątków od audytu, osobę zatwierdzającą, datę przeglądu i datę wygaśnięcia.
- Utrzymuj aktualne wersje wspieranych Node.js i systemów operacyjnych; nie podnoś minimalnej wersji bez sprawdzenia kompatybilności, testów i planu migracji.

---

## 11. Host Hardening i bezpieczne uruchomienie

VSA powinno działać jako osobny, nieuprzywilejowany użytkownik systemowy, a nie root/Administrator, jeżeli funkcje instalacji na to pozwalają.

### Linux / systemd

Przygotuj opcjonalny, testowany profil hardeningu jednostki systemd. Rozważ m.in.:

- `NoNewPrivileges=true`;
- `PrivateTmp=true`;
- `ProtectSystem=strict`;
- `ProtectHome=true` lub precyzyjnie ograniczony dostęp do katalogu danych;
- `ReadWritePaths=` wyłącznie dla niezbędnych katalogów;
- `ProtectKernelTunables=true`, `ProtectKernelModules=true`, `ProtectControlGroups=true`;
- `RestrictSUIDSGID=true`;
- ograniczony `CapabilityBoundingSet`;
- `LimitCORE=0` dla wyłączenia core dumpów, jeśli nie są świadomie potrzebne;
- ograniczenia syscall/address families dopiero po testach, aby nie zepsuć Node i bibliotek.

Nie kopiuj wszystkich opcji bez sprawdzenia kompatybilności. Każdy profil powinien przechodzić test instalacji, logowania, backupu, restartu, aktualizacji i odtwarzania.

### Docker / kontenery

- Nie uruchamiaj kontenera jako root, jeżeli nie jest to konieczne.
- Preferuj read-only root filesystem oraz osobny, ograniczony volume na dane.
- Nie montuj całego katalogu domowego hosta.
- Nie montuj socketu Dockera do kontenera VSA.
- Nie używaj `privileged: true`.
- Dodaj healthcheck, limity CPU/RAM i dokumentację backupu wolumenów.
- Nie publikuj panelu na `0.0.0.0` bez wyraźnej decyzji użytkownika i jasnego ostrzeżenia.

### Windows / macOS

Przygotuj odpowiednie, realistyczne wskazówki i testy ACL/uprawnień. Nie deklaruj równoważności zabezpieczeń z Linux, jeśli mechanizmy systemowe są inne.

---

## 12. Test Lab — testowanie bez prawdziwych kont

To powinien być priorytet dla jakości i bezpieczeństwa.

### Test Harness

- Symulator Steam client/session bez prawdziwych danych logowania.
- Fixture'y HTML dla stron badge/drop, zanonimizowane i wersjonowane.
- Symulacja zmiany struktury strony, błędów HTTP, rate limitów i niekompletnych odpowiedzi.
- Symulacja wygasłych tokenów i rozłączeń bez prawdziwych tokenów.
- Wirtualny zegar do testów harmonogramów i retry.
- Testy awarii zapisu, pełnego dysku, braku pamięci, restartu procesu i przerwania backupu.
- Testy modułów na syntetycznym Core z atrapami capabilities.
- Testy, że moduł nie może odczytać plików poza przydzielonymi ścieżkami.
- Testy, że capability nieprzyznana, metoda nieznana lub argument spoza schematu kończy się odmową.
- Testy limitów, timeoutów, restart loop i izolacji błędu jednego modułu od panelu.
- Testy sieci z serwerem lokalnym i kontrolą egress; żadnych prawdziwych kont.
- Testy aktualizacji i rollbacku na kopiach tymczasowych.

### Fuzzing i testy negatywne

Rozważ fuzzing parserów JSON, manifestów modułów, parsera stron Steam i endpointów HTTP. Testuj path traversal, symlinki, zbyt duże body, niepoprawne UTF-8, dziwne nagłówki i nieoczekiwane typy danych.

Nie dodawaj testów, które wymagają ujawnienia prawdziwych sekretów albo logowania autora na Steam.

---

## 13. Funkcje produktu, których jeszcze brakuje lub które warto rozwinąć

Nie traktuj wszystkich punktów jako nowych — sprawdź bieżący stan repo i poprzednie dokumenty roadmapy oraz modułów. Jeżeli funkcja już istnieje, oznacz ją jako istniejącą, częściową lub do poprawy.

### 13.1. Community Module Hub bez centralnego backendu

- Publiczny, statyczny indeks modułów hostowany jako plik/repozytorium GitHub.
- Kod źródłowy, maintainer, licencja, wersje, kompatybilność, hash, podpis/provenance i wymagane uprawnienia.
- Trzy czytelne stany: Official, Community Reviewed, Unreviewed.
- „Reviewed” musi opisywać zakres i datę przeglądu; nie jest gwarancją bezpieczeństwa.
- Brak automatycznej instalacji lub aktualizacji.
- Możliwość dodania własnego źródła/indeksu przez użytkownika.
- Lokalny cache indeksu; VSA ma działać bez niego.

### 13.2. Module Developer Kit

- `vsa module create`, `validate`, `test`, `package` — po zaprojektowaniu zgodnym z CLI projektu.
- SDK z typami i wersjonowanym API.
- Szablon modułu z minimalnymi capabilities.
- Symulator Core i fixture'y.
- Walidator manifestów i deklarowanych hostów.
- Generator dokumentacji modułu.
- Test kompatybilności z wersjami Core.
- Testy uprawnień i próby dostępu poza sandbox.
- Przykłady modułów: read-only dashboard, lokalne raporty, integracja notyfikacji.

### 13.3. First Run Wizard

Kreator pierwszego uruchomienia dla osób nietechnicznych:

- wykrycie OS, Node i architektury;
- kontrola RAM/dysku i uprawnień;
- wybór katalogu danych;
- konfiguracja Vault i planu backupu;
- dodanie kont przez oficjalną ścieżkę logowania QR;
- domyślne pozostawienie panelu na loopback;
- kontrola Security Center;
- test połączenia i test backupu;
- instrukcja dostępu przez SSH/VPN.

Wszystkie kroki mają być możliwe do pominięcia tam, gdzie to bezpieczne; ryzykowne ustawienia wymagają jasnego ostrzeżenia.

### 13.4. Migration Center

- Import wyłącznie bezpiecznych, rozpoznanych formatów ustawień i list gier z innych narzędzi.
- Podgląd zmian przed zapisaniem.
- Brak automatycznego importu haseł, cookies, tokenów czy sekretów Steam Guard.
- Migracja powinna mieć dry-run, kopię poprzedniej konfiguracji i rollback.

### 13.5. Account Groups i automatyzacja konfiguracji

- Grupy kont, tagi i presety ustawień.
- Dziedziczenie z możliwością jawnych wyjątków.
- Podgląd diff przed masową zmianą.
- Harmonogramy i akcje grupowe z limitem równoległości.
- Każda operacja masowa powinna pokazywać liczbę kont i dokładne skutki.
- Brak ukrytych działań na kontach poza tym, co jawnie konfiguruje użytkownik.

### 13.6. Local Automation / Events

- Wersjonowany system zdarzeń wewnętrznych.
- Reguły „jeżeli zdarzenie X, wykonaj bezpieczną akcję Y”.
- Akcje domyślnie tylko informacyjne.
- Akcje modyfikujące stan wymagają odrębnej zgody i walidacji.
- Brak ogólnego „execute shell command” dla modułów.
- Wszystkie reguły lokalne i eksportowalne bez sekretów.

### 13.7. Notification Providers

- Architektura providerów, np. Telegram, ntfy, Gotify, Matrix lub webhook — tylko jeżeli mają sens i da się zachować privacy by default.
- Każdy provider jest opt-in i wyłączony domyślnie.
- Użytkownik wybiera dokładne kategorie danych wysyłanych w wiadomości.
- Brak tokenów, cookies, kodów 2FA i danych wrażliwych w powiadomieniach.
- Testowe powiadomienie ma pokazywać przykładowy payload przed wysłaniem.
- Provider nie może zmieniać ustawień kont ani przyjmować poleceń wysokiego ryzyka z komunikatora.

### 13.8. CLI i tryb headless

- Rozwijaj CLI jako pełnoprawną ścieżkę obsługi, nie tylko dodatek do panelu.
- Polecenia `status`, `doctor`, `security audit`, `privacy report`, `backup verify`, `modules list` są przykładami — zweryfikuj istniejące komendy, nie duplikuj.
- Każda komenda ma `--json`, stabilne exit codes i bezpieczne maskowanie danych.
- CLI nie wypisuje sekretów, chyba że jest to wyraźna, istniejąca operacja interaktywna wymagająca świadomej zgody.
- Operacje destrukcyjne mają dry-run i potwierdzenie.

### 13.9. Dostępność i lokalizacja

- Utrzymuj wszystkie języki panelu w jednym, walidowanym systemie tłumaczeń.
- Dodaj walidację brakujących kluczy i nieużywanych wpisów.
- Wspieraj klawiaturę, czytelny kontrast, skalowanie tekstu i komunikaty dla czytników ekranu.
- Nie koduj na sztywno dat, godzin, walut i formatów regionalnych.
- Dokumentacja instalacji i bezpieczeństwa powinna mieć co najmniej angielską i polską wersję, jeśli społeczność może je utrzymywać.

---

## 14. Publiczne zasady współpracy i zarządzanie projektem

VSA ma być projektem społecznościowym, a nie repozytorium, w którym tylko autor może cokolwiek zmienić.

### Proponowane pliki/procesy

- `CONTRIBUTING.md` — jak uruchomić testy, styl kodu, PR, wymagania jakości.
- `CODE_OF_CONDUCT.md` — zasady współpracy.
- `GOVERNANCE.md` — role maintainerów, review, decyzje i wydania.
- `SECURITY.md` — prywatne zgłaszanie podatności, zakres wspieranych wersji i proces odpowiedzi.
- `docs/THREAT-MODEL.md` — granice zaufania i ryzyka.
- `docs/PRIVACY.md` — rzeczywisty przepływ danych.
- `docs/RELEASE-VERIFICATION.md` — weryfikacja hashy, podpisu i provenance.
- `docs/MODULES.md` — zaktualizowany kontrakt modułów, ograniczenia i zagrożenia.
- `docs/DATA-RETENTION.md` — co i jak długo jest przechowywane.
- `docs/SUPPORT-MATRIX.md` — wspierane systemy, architektury i Node.
- Public Roadmap / RFC / Community Requests.

### Zasady procesu

- Propozycje dużych zmian przechodzą publiczny RFC.
- Pull request musi zawierać testy i opis skutków dla prywatności/bezpieczeństwa.
- Zmiany w Vault, auth, modules, networking, backup i updater wymagają szczególnie dokładnego review.
- Dla wydań używaj chronionych tagów i kontrolowanego workflow.
- Nie udostępniaj sekretów ani danych użytkowników w issue.
- Nie obiecuj czasu naprawy podatności, którego projekt nie może dotrzymać; opublikuj realny proces i status.
- Rozważ co najmniej dwóch maintainerów/reviewerów dla krytycznych obszarów, gdy społeczność i zasoby na to pozwolą.
- Zachowaj darmowy Core i oficjalne podstawowe funkcje. Nie wprowadzaj płatnych blokad do podstawowych możliwości.

---

## 15. Plan wdrożenia — kolejność ma znaczenie

Nie próbuj wdrożyć całej roadmapy jednym refaktorem. Najpierw przygotuj raport i zależności. Proponowana kolejność:

### Etap 0 — Audyt i plan (bez zmian w kodzie)

- Przeczytaj pełne repozytorium, nie tylko README.
- Zweryfikuj każde twierdzenie w tej roadmapie z aktualnym kodem.
- Przygotuj macierz: `EXISTS / PARTIAL / MISSING / NOT VERIFIED`.
- Zidentyfikuj konkretne pliki, zależności, testy i migracje.
- Zapisz ryzyka i zależności między zadaniami.
- Nie modyfikuj kodu przed przedstawieniem planu.

### Etap 1 — krytyczne bezpieczeństwo

- Threat model i inwentaryzacja danych.
- Audyt modułów: network, capabilities, `tokens`, `isolateModules: false`, ścieżki/symlinki.
- Audyt panelu i lokalnego API.
- Audyt Vault, backup/restore i retencji.
- Poprawki blokujące niebezpieczne scenariusze.
- Testy regresji i dokumentacja ograniczeń.

### Etap 2 — supply chain i operacje

- Pinowanie GitHub Actions i minimalne uprawnienia workflow.
- SBOM, attestations/provenance, podpisywanie i weryfikacja release.
- Zależności, secret scanning, code scanning.
- Hardening systemd/Docker i testy kompatybilności.
- Rozszerzenie testów update/rollback/restore.

### Etap 3 — doświadczenie użytkownika

- Security Center z dowodami i statusami.
- Privacy Center i lokalny raport danych.
- Backup Recovery Center.
- First Run Wizard.
- Lepsza dokumentacja dla początkujących.

### Etap 4 — otwarty ekosystem

- Capability broker v2 i wersjonowane API.
- Module SDK/Developer Kit.
- Community Module Hub jako statyczny indeks.
- Sandbox dla modułów w granicach możliwości danego OS.
- Test Lab i przykładowe moduły.

### Etap 5 — rozwój społeczności

- RFC, public roadmap i community requests.
- Tłumaczenia, dostępność, migracje i integracje.
- Rozbudowa statystyk i modułów, bez naruszania zasad bezpieczeństwa.

---

## 16. Kryteria akceptacji dla każdego zadania

Każda implementowana funkcja musi zawierać:

1. Problem, który rozwiązuje.
2. Stan obecny i wskazanie konkretnych plików.
3. Ryzyko dla bezpieczeństwa i prywatności.
4. Zmiany architektury i przepływ danych.
5. Zachowanie domyślne i sposób opt-in.
6. Migrację konfiguracji/danych, jeśli potrzebna.
7. Test pozytywny i negatywny.
8. Test regresji istniejących funkcji.
9. Dokumentację użytkownika i maintainerów.
10. Informację, czego rozwiązanie NIE chroni.

Nie akceptuj zadania tylko dlatego, że kod działa na maszynie developera. Wymagaj testu automatycznego, odpowiedniego logu lub innego dowodu działania.

### Bezpieczny rollout

- Każda zmiana ma mały zakres i osobny commit/PR.
- Migracje mają backup i rollback.
- Nowa funkcja ryzykowna jest domyślnie wyłączona.
- Nowa capability modułu wymaga zgody użytkownika.
- Nie zmieniaj istniejących wartości domyślnych bez analizy skutków.
- W razie niepewności pozostaw funkcję wyłączoną i opisz blocker.

---

## 17. Instrukcja dla Claude — jak masz pracować z tym dokumentem

**Nie zaczynaj od pisania kodu.** Najpierw wykonaj poniższe kroki.

### Krok A — audyt

1. Odczytaj całe repozytorium i określ dokładną wersję.
2. Odczytaj poprzednią roadmapę (`VSA-ROADMAP-DLA-CLAUDE.md`) i osobne specyfikacje modułów (`VSA-MODULE-POMYSLY`, jeśli zostały dostarczone).
3. Porównaj wszystkie dokumenty ze stanem kodu. Nie proponuj drugi raz funkcji już istniejących.
4. Każdy wniosek oznacz jako: potwierdzony kodem, potwierdzony testem, wnioskowany lub niezweryfikowany.
5. Nie zakładaj, że README ani changelog są aktualne, dopóki nie zweryfikujesz implementacji.

### Krok B — raport

Przygotuj:

- `VSA-AUDIT-0.32.md` — stan obecny, konkretne pliki i rozjazdy dokumentacji;
- `VSA-THREAT-MODEL-PROPOSAL.md` — zasoby, przeciwnicy, granice zaufania i ryzyka;
- `VSA-SECURITY-GAP-MATRIX.md` — istnieje/częściowe/brak/niezweryfikowane, priorytet i test;
- `VSA-IMPLEMENTATION-PLAN.md` — małe etapy, zależności, pliki do zmiany i testy.

W raporcie rozdziel:
- rzeczy, które już są dobre i trzeba je zachować;
- problemy wymagające pilnej naprawy;
- usprawnienia architektury;
- nowe funkcje dla użytkowników;
- pomysły długoterminowe.

### Krok C — implementacja dopiero po osobnym poleceniu

Po zatwierdzeniu planu implementuj etapami. Nie zmieniaj jednocześnie Vault, panelu, modułów i updatera. Każda część musi mieć testy i dokumentację.

### Zasady pracy z bezpieczeństwem

- Nie twórz fikcyjnych wyników audytu.
- Nie oznaczaj całego systemu jako „secure” na podstawie kilku testów.
- Nie usuwaj kontroli bezpieczeństwa dla wygody lub kompatybilności bez wyraźnej decyzji.
- Nie używaj surowych tokenów Steam w modułach, jeśli istnieje alternatywa w Core.
- Nie dodawaj ogólnych możliwości wykonywania poleceń systemowych przez moduły.
- Nie wystawiaj panelu na publiczny interfejs sieciowy domyślnie.
- Nie dodawaj telemetrii, automatycznego uploadu ani centralnego backendu.
- Nie testuj prawdziwych kont i nie proś o przesyłanie tokenów, haseł lub kodów Steam Guard.
- Nie dodawaj funkcji obchodzenia zabezpieczeń Steam, ukrywania automatyzacji lub maskowania ruchu.
- Nie obiecuj ochrony przed banem, blokadą lub inną decyzją Valve.
- Przy niepewności wybierz najbezpieczniejsze zachowanie, zwykle odmowę lub pozostawienie funkcji wyłączonej.

### Oczekiwany styl odpowiedzi

Bądź konkretny. Podawaj ścieżki plików, nazwy funkcji, testy i uzasadnienie. Nie pisz „warto poprawić bezpieczeństwo” bez określenia konkretnej kontroli i sposobu jej sprawdzenia. Nie twórz wielkiego refaktoru bez dowodu, że jest potrzebny.

---

## 18. Referencje techniczne — standardy i dokumentacja

Użyj ich jako punktów odniesienia, nie jako ślepej listy zależności. Sprawdź aktualne wersje i zastosowanie przed wdrożeniem.

- [OWASP ASVS 5.0.0](https://asvs.owasp.org/) — wymagania do weryfikacji bezpieczeństwa aplikacji webowych i usług. Wybierz tylko wymagania mające zastosowanie do panelu/API VSA.
- [OWASP ASVS releases](https://github.com/OWASP/ASVS/releases) — stabilne wydania i formaty danych.
- [Node.js Permission Model](https://nodejs.org/api/permissions.html) — ważne ograniczenie: dokumentacja Node stwierdza, że Permission Model nie daje gwarancji bezpieczeństwa wobec złośliwego kodu.
- [NIST SP 800-218 SSDF](https://csrc.nist.gov/pubs/sp/800/218/final) — praktyki bezpiecznego procesu wytwarzania oprogramowania. Sprawdź także status ewentualnych nowszych rewizji/draftów.
- [SLSA v1.2](https://slsa.dev/spec/v1.2/) — model poziomów zaufania do łańcucha dostaw i provenance buildów.
- [SLSA Build Provenance](https://slsa.dev/spec/v1.2/build-provenance) — format informacji, skąd pochodzi i jak powstał artefakt.
- [GitHub Artifact Attestations](https://docs.github.com/en/actions/concepts/security/artifact-attestations) — generowanie i weryfikacja pochodzenia buildów.
- [GitHub: using artifact attestations](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations) — konfiguracja workflow i weryfikacja.
- [Sigstore Cosign verification](https://docs.sigstore.dev/cosign/verifying/verify/) — alternatywny mechanizm podpisywania/weryfikacji artefaktów.

---

## 19. Końcowy kierunek

Docelowe VSA ma być:

- w pełni użyteczne bez konta VSA i bez centralnego serwera;
- darmowe dla społeczności, z darmowym Core i oficjalnymi podstawowymi funkcjami;
- prywatne domyślnie, z lokalnym przechowywaniem danych;
- transparentne w zakresie komunikacji, uprawnień, danych i ryzyka;
- rozszerzalne przez moduły, lecz bez traktowania nieznanych modułów jako zaufanych;
- możliwe do zweryfikowania pod kątem pochodzenia wydań;
- łatwe do instalacji i aktualizacji, także dla początkujących;
- testowalne bez prawdziwych kont i sekretów;
- rozwijane publicznie razem ze społecznością.

**Najważniejszy miernik sukcesu:** użytkownik ma rozumieć, co VSA robi, mieć nad tym kontrolę i nie musi ufać autorowi „na słowo”, ponieważ kod, proces wydania, uprawnienia, przepływ danych i ograniczenia są możliwe do sprawdzenia.

VSA nie musi mieć najwięcej funkcji na rynku. Ma mieć funkcje potrzebne społeczności, ale wykonane z dbałością o prywatność, bezpieczeństwo, stabilność i wolność użytkownika.
