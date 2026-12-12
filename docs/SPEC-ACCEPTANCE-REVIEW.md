<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Przegląd kryteriów akceptacji (specyfikacja sekcja 8)

Ten dokument mapuje punkty sekcji 8 na pliki testów w `test/`. **Mapowanie zrobiono wyszukiwaniem słów kluczowych: trafienie oznacza, że plik testu dotyka tematu, a nie że przeczytano każdy test i potwierdzono pełne pokrycie.** Brak trafień = brak testu. To nie jest sekcja 9 (HARDENING COMPLETE); stan sekcji 9 pokazuje `vsa-idle release-gate`.

| Sekcja | Punkt | Pliki testów (słowa kluczowe) |
|---|---|---|
| 8.2 | Vault na nowym katalogu | paths-docker.test.js, v018.test.js, start-smoke.test.js, privacy-tools.test.js, vault-secrets.test.js (+14) |
| 8.2 | symlink do pliku klucza | module-scan.test.js, asf-migrate.test.js, privacy-tools.test.js, mod-game-save-manager.test.js, file-read-capability.test.js (+6) |
| 8.2 | uszkodzony ciphertext | airgap-update.test.js, vault-secrets.test.js, account-isolation.test.js, mod-integration-bridge.test.js, vault.test.js (+6) |
| 8.2 | rotacja klucza | web-auth.test.js, start-smoke.test.js, idler.test.js, idler-farm.test.js, vault-secrets.test.js (+23) |
| 8.2 | migracja plaintext Telegram/backup | v018.test.js, asf-migrate.test.js, config-preview.test.js, privacy-tools.test.js, vault-secrets.test.js (+9) |
| 8.3 | moduł czyta tokens.json / katalog kluczy | paths-docker.test.js, v018.test.js, data-governance.test.js, privacy-tools.test.js, lockdown-safe.test.js (+21) |
| 8.3 | child_process / worker_threads / addons | mod-hosting-advisor.test.js, security-exceptions.test.js, airgap-update.test.js, module-scan.test.js, platform-smoke.test.js (+47) |
| 8.3 | Inspector / process._debugProcess | sigusr1-guard.test.js |
| 8.3 | symlink/hardlink w module | module-scan.test.js, asf-migrate.test.js, privacy-tools.test.js, mod-game-save-manager.test.js, file-read-capability.test.js (+6) |
| 8.3 | IPC za duże / zalew | web.test.js, data-governance.test.js, asf-migrate.test.js, web-auth.test.js, idler.test.js (+23) |
| 8.3 | limity CPU/RAM | backup-telegram.test.js, proc-metrics.test.js, host-hardening.test.js |
| 8.3 | hash mismatch | mod-game-save-manager.test.js, mod-integration-bridge.test.js, mod-community-game-db.test.js, release-log.test.js |
| 8.3 | zmieniony manifest / scope | security-exceptions.test.js, start-smoke.test.js, account-isolation.test.js, event-bus.test.js, mod-integration-bridge.test.js (+7) |
| 8.3 | złośliwy view.js (DOM/cookie/storage) | mod-card-market.test.js, module-scan.test.js, consent-jit.test.js, module-sim.test.js, module-kit.test.js (+10) |
| 8.4 | panel wyłączony domyślnie | mod-hosting-advisor.test.js, rep4rep-insights.test.js, v018.test.js, asf-migrate.test.js, idler-farm.test.js (+30) |
| 8.4 | odmowa wystawienia bez TLS | destination-broker.test.js, baseline.test.js, web-tls.test.js, ui-account.test.js |
| 8.4 | rate limiting per IP/token | mod-card-market.test.js, web.test.js, web-auth.test.js, account-ops.test.js, ipc-protocol.test.js (+16) |
| 8.4 | CSRF/Origin/Host | web.test.js, account-ops.test.js, consent-jit.test.js, mod-farm-intelligence.test.js, lockdown-safe.test.js (+15) |
| 8.4 | no-store | web.test.js |
| 8.4 | revocation tokenów API | consent-jit.test.js, lockdown-safe.test.js, mod-fleet-manager.test.js, modules-matrix.test.js, api-v1.test.js (+3) |
| 8.4 | wygaśnięcie sesji | account-security.test.js, security-exceptions.test.js, web.test.js, v018.test.js, idler.test.js (+20) |
| 8.4 | zmiana hasła i migracja hashy | web.test.js, airgap-update.test.js, v018.test.js, asf-migrate.test.js, web-auth.test.js (+10) |
| 8.5 | zbyt duży archiwum / zip bomb | airgap-update.test.js, mod-game-save-manager.test.js, mod-dlc-tracker.test.js, module-frame.test.js, shared-intelligence.test.js (+2) |
| 8.5 | duplikat ścieżki / traversal | mod-hosting-advisor.test.js, account-security.test.js, security-exceptions.test.js, mod-card-market.test.js, qr-protection.test.js (+161) |
| 8.5 | przerwanie restore | mod-farm-intelligence.test.js, vault-secrets.test.js, event-bus.test.js, shared-intelligence.test.js, farm-history.test.js (+10) |
| 8.5 | po restore wymagane ponowne zatwierdzenie | backup-v2.test.js (czytane ręcznie: backup nie zawiera zatwierdzeń modułów ani tokenów) |
| 8.6 | redirect do innego hosta | idler-farm.test.js, notify-channels.test.js, destination-broker.test.js, artwork.test.js, network-broker.test.js (+4) |
| 8.6 | DNS rebinding / prywatne IP | web.test.js, v018.test.js, data-governance.test.js, web-auth.test.js, account-ops.test.js (+33) |
| 8.6 | brak telemetrii / endpointy outbound | docs-references.test.js, mod-card-market.test.js, capabilities-boundary.test.js, rep4rep.test.js, resources.test.js (+9) |
| 8.6 | diagnostic report nie wysyłany bez zgody | data-governance.test.js, privacy-tools.test.js |

## Nie do sprawdzenia w tym środowisku (NOT RUN / NOT VERIFIED)
- 8.1: Node 22/24/26 i Ubuntu/Windows/macOS: CI job `platforms` istnieje, ale nie był uruchomiony (repo nie jest na GitHubie); lokalnie sprawdzono Node 22.
- 8.1: brak sekretów w historii git: skan gitleaks nie był uruchomiony (blokada P0 `SRC-SECRETS-HISTORY`).
- 8.5: Docker (build, restart, trwałość danych): nie zbudowano tutaj.
- 8.7: QR login, odnowienie sesji i farmienie na żywo: tylko test właściciela; wyniki live nie są PASS.
- 8.3 `process._debugProcess`: strażnik SIGUSR1 sprawdzono tylko na Node 22.
- Podpis wydania/attestation: brak klucza podpisu (decyzja właściciela).
