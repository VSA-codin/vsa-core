<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Przekazanie pracy: stan na v0.62.0 i reszta do zrobienia

Stan: v0.62.0, 769 testów (wszystkie PASS), `npm run check` czysty, manifest 142 pliki. Nic z tego nie było uruchomione na żywo ze Steamem: testy używają atrap i prawdziwych lokalnych procesów (HTTP, CLI, SIGKILL).

## Co jest zrobione (w skrócie; szczegóły i luki w `docs/HARDENING-STATUS.md`)
- **Etap 1 (P0): zrobiony** (v0.36–v0.54): ścieżki danych i Docker, wersje Node, moduły tylko w sandboxie, capabilities bez sekretów, Network Broker, IPC, Vault, uwierzytelnianie panelu, backup/restore, logi, usuwanie konta, lockdown, Safe Mode, JIT/revocation, Information Flow.
- **Etap 2 (część):** runtime integrity + baseline + audit log (0.55), quarantine + decommission (0.56), Account Operation Safety Engine (0.57), resource governor + circuit breaker + request budget (0.58), transaction journal + atomic writes + db-check (0.59), host hardening check (0.60), disaster recovery plan + clean room (0.61), control plane / data plane seam (0.62). Strict offline jest zrobiony wcześniej.

## Kolejność dalszej pracy (zalecana)
Każdy punkt = osobna wersja z testami i dokumentacją. Najpierw domknij Etap 2, bo Etap 3 i 4 na nim stoją.

### Etap 2: do domknięcia
1. **Air-Gapped Update** (12.35, 12.63): aktualizacja z lokalnego pliku bez sieci. Weryfikacja: manifest + hash + (później) podpis; symulator: rozpakuj do katalogu tymczasowego, uruchom `integrity`, `doctor`, `check`, zgodność modułów, dopiero potem podmiana przez `deploy.sh` (istniejący rollback: stara wersja zostaje obok). Dziennik transakcji (`src/journal.js`) dla kroków. Tryb offline nie może otwierać sieci.
2. **Transactional Migration Engine + Upgrade Simulator** (12.30): fazy backup → walidacja → staging copy → próbna migracja → test schematów → test sekretów/ścieżek → atomowe przełączenie → smoke → commit; wersjonowanie schematów plików stanu (dziś go nie ma).
3. **Database Integrity Center + Repair Planner** (12.29): `db-check` istnieje (czyta, nie naprawia). Brakuje planu naprawy (co, skąd, z `.prev` / backupu / dziennika), walidacji treści (schematy), kontroli spójności między plikami (np. konta bez tokenów, statystyki bez kont).
4. **Account Isolation Engine / per-account encryption** (12.7): osobny klucz na konto, dostęp per konto i per operacja. Duża zmiana Vault: migracja przez punkt 2.
5. **Security Exceptions Registry + Feature Risk Register** (12.21), **Config Preview / Shadow Mode / Decision Trace** (12.17, 12.54), **Global Policy Engine** (12.18), **Trusted Time / rollback protection** (12.19).
6. **Evidence Center / Attestation** (12.22, 12.60): rozszerz `docs/SECURITY-EVIDENCE.md` + `baseline` o stan z `hardening`, `control-api`, `resources`, `journal`; eksport do pliku, bez sieci.

### Luki w już zrobionych punktach (zamykaj przy okazji)
- 12.8: do silnika operacji nie są podpięte: logowanie hasłem i QR, komendy Telegrama, farming/start-stop idle. Brak strony operacji w panelu i anulowania z CLI.
- 12.12: panel nadal w jednym procesie z silnikiem; autoryzacja w tabeli ról, nie w interfejsie; kod panelu pośrednio importuje Vault (lista w `test/control-plane.test.js`).
- 12.13: brak profili seccomp / AppArmor, brak konta usługi i DPAPI (Windows), Keychain (macOS), rootless Docker i kontroli ruchu wychodzącego. Zmiana `RestrictNamespaces` w unicie nietestowana na prawdziwym systemd.
- 12.14/12.15/12.20: manifest integralności niepodpisany; koniec logu audytu chroni tylko kotwica; baseline nie jest ciągły i nie obejmuje kontroli z `hardening`.
- 12.28: dziennik używany tylko przez restore; rotacja kluczy ma własny plik wznowienia; reszta zapisów (stats, notify, goals, freegames, module store) bez fsync katalogu.
- 12.31: brak automatycznego drillu odzyskiwania (12.32), clean room nie usuwa innych użytkowników panelu.
- 12.33/12.34: breaker tylko w brokerze, bez bramki dla startu procesów modułów, bez sprawiedliwych udziałów per konto/moduł, bez stron w panelu, brak zestawu chaos testów.
- Role (12.10): statystyki i logi nie są zawężone per konto, zarządzanie użytkownikami tylko z CLI, brak passkeys i Secure Remote Pairing.
- Luki znane od początku: konta, które już idą, idą dalej podczas lockdown; komendy Telegrama nie respektują lockdown/quarantine; zdolności modułów cofane per moduł, nie per konto.

### Etap 3: aktualizacje, łańcuch dostaw, testowanie
TUF / podpisy / klucze offline (12.50); reproducible builds, SBOM, provenance, transparency log (12.49); staged deployment i upgrade simulator (12.55); fuzzing lab, chaos, privacy regression, security contract tests (12.45–12.47, 12.33); vulnerability watch (12.44); independent review, four-eyes, security response (12.51); License Compliance Center (12.43). Podpis potwierdza pochodzenie, nie poprawność kodu. Klucze podpisujące tylko u właściciela, nigdy w repo.

### Etap 4: produkt i UX
Account Health + groups 2.0 (12.39, 12.61, 13.5, 13.8), inteligentne farmienie i Data Confidence (12.37, 12.38, 13.1, 13.2), Farm Insights / Stats Studio / Account Diary (część jest „IMPLEMENTED, NOT VERIFIED AGAINST THIS SPEC", pozycje 14.x: najpierw zweryfikuj), Resource History, dashboard, games library, presety, Notifications Center (13.10), Data Lifecycle / Privacy Center / Support Bundle Inspector (12.23–12.27), First Run Wizard, CLI/API v2 (13.12), Compatibility/Migration Center (13.11).

### Etap 5: moduły i ekosystem
Część III spec: moduły, SDK / Offline Developer Kit (12.57), Community Hub z jawnym poziomem przeglądu, dependency graph, compatibility matrix, maintenance registry (12.40–12.42), community test lab (12.48), governance (12.52), dostępność i tłumaczenia (12.64).

Pozycje bez możliwości wykonania (decyzja właściciela, wymaga prawdziwego Steam, konta GitHub itp.) oznacz w macierzy jako **BLOCKED** z alternatywą, nie pomijaj po cichu (spec §18 pkt 11).

## Pułapki, na które trafiliśmy
- Testy ręcznie zmieniające pliki w drzewie roboczym unieważniają manifest: używaj kopii (`verifiedCopy()` w `test/disaster-recovery.test.js`).
- Fasada `control-plane` rozwiązuje metody w momencie wywołania; testy dopisują metody do atrapy kontrolera później.
- Zegar w testach brokera: cache (2–30 min) zwraca drugie takie samo żądanie bez sieci; przesuwaj zegar poza czas cache, gdy test ma wywołać prawdziwe żądanie.
- `journal.open()` nie zwraca operacji `interrupted` (już obsłużonych) ani operacji żyjącego procesu.
- Błąd odczytu `/proc` ma dawać „Not tested", nigdy „Enforced".

## Jak zacząć w Claude Code
1. Rozpakuj `vsa-core-repo-v0.62.0.zip` do repozytorium GitHub (`VSA-codin/vsa-core`), dodaj `CLAUDE.md` do korzenia i `docs/HANDOFF.md`, skopiuj plik specyfikacji obok.
2. `npm ci`, potem `npm test` i `npm run check` (oba muszą być zielone przed zmianami).
3. Wklej: „Przeczytaj CLAUDE.md, docs/HANDOFF.md i specyfikację. Zrób następny punkt z Etapu 2 (Air-Gapped Update) jako v0.63.0 według zasad z CLAUDE.md. Po zielonych testach i `npm run manifest` pokaż mi wynik, komendy wdrożenia i luki. Potem od razu następny punkt."
