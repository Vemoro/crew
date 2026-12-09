# Synthetische Proben zu PR #219

Zielbasis `adc13183ea964224fcccb6022c39d03f16325c8f`. Kalender-PR #173 bei `ec8a711b32c2935b29e4bc26a4abaab0f0715dbb`. Die Proben verwenden synthetische Konten und vorgegebene Schichttermine.

Setze `CREW_TEST_DATABASE_URL` auf eine isolierte PostgreSQL-18-Testinstanz mit einer Rolle, die temporäre Testdatenbanken anlegen und entfernen darf. Führe die Befehle mit Bun 1.4.5 aus dem Hauptverzeichnis dieses Nachweis-Checkouts aus.

```sh
git clone https://github.com/Vemoro/crew.git crew-main
git -C crew-main checkout --detach adc13183ea964224fcccb6022c39d03f16325c8f
(
  cd crew-main
  bun install --frozen-lockfile && bun run build && bun ../pr-219/schichtzeit-probe.ts
)
git clone https://github.com/Vemoro/crew.git crew-kalender
git -C crew-kalender fetch origin refs/pull/173/head
git -C crew-kalender checkout --detach ec8a711b32c2935b29e4bc26a4abaab0f0715dbb
(
  cd crew-kalender
  bun install --frozen-lockfile && bun run build && bun ../pr-219/schichtzeit-kalender-probe.ts
)
```

Die erste Probe prüft Pool- und Einladungssichten, alte Formulare, Kapazität, Überschneidung, Nachweise, erwartete Vergütung und Startgrenze. Die zweite prüft den gesperrten Abruf nach Rücknahme sowie den Beginn und die Schichtkennung einer neu heruntergeladenen Kalenderdatei nach erneuter Einteilung.
