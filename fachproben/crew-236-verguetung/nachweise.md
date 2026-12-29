# Prüfproben zu Crew #236

Die beiden Programme verwenden synthetische Daten und richten in einem getrennten PostgreSQL-18-Prüfdienst jeweils eine eigene Testdatenbank ein. Verwendet wurde Bun 1.4.5. Nur die beiden Probendateien werden hier abgelegt. Das Produkt erhält durch den Prüfcode keine neuen Schreibwege.

## Produktbasis

`verguetungsprobe-main.ts` lief mit `a9f07f5731c6979439fe49349d332327b64a095c`. Neben dem SQL-Prototyp verwendet sie die Crew-Schreibtransaktion, Interessenmeldung, Absage, Einteilung, Serveransichten und die CLI für Export und Profilbereinigung. Die zweite Transaktion wartete in vier Fällen sichtbar in PostgreSQL auf die Advisory-Sperre. Geprüft wurden beide Reihenfolgen für Interessenmeldung und Einteilung. Der Test wies auch ein veraltetes Angebot bei einer Absage ab, akzeptierte den aktualisierten Stand und erhielt dessen Betrag. Der Test getrennt von Produktformularen und HTTP-Schreibwegen setzt ausschließlich den vorgeschlagenen Zustand im Prüfbestand um.

## Anzeigenreferenz

`verguetungsprobe-anzeigen.ts` lief mit [#221, bbec21e6eac060ff227e61b46114c1439a376641](https://github.com/Vemoro/crew/pull/221/commits/bbec21e6eac060ff227e61b46114c1439a376641) und zusätzlich im lokalen kombinierten Anzeigen- und Planungsstand `d74494e4c934fe49c6f4fc4fa8676dc8b07a2890`. Beide Prüfungen nutzten einen Server auf Loopback. Zwei separat freigegebene Kanäle zeigten nach interner Änderung weiterhin den alten Betrag. Einzelnem Rückzug folgte am betroffenen Link HTTP 410, der andere blieb geöffnet. Die Wiederverwendung des unveränderten Freigabestands erzeugte eine neue URL mit dem alten Betrag. Nach Anpassung des öffentlichen Entwurfs wurde die bisherige Freigabe abgewiesen. Die korrekt freigegebenen neuen Links zeigten 95 EUR, alle getesteten alten Links blieben geschlossen. Es wurde kein externes Anzeigenportal aufgerufen.

## Wiederholung

Baue je einen Checkout des angegebenen Produkt- oder Anzeigenstands. Setze `CREW_TEST_DATABASE_URL` auf einen getrennten PostgreSQL-18-Prüfdienst mit Berechtigung zum Erstellen und Entfernen der Testdatenbank. Lege die für den jeweiligen Stand passende Probendatei außerhalb des Checkouts ab. Führe sie aus dem gebauten Checkout mit Bun aus, etwa `bun ../nachweise/verguetungsprobe-main.ts` oder `bun ../nachweise/verguetungsprobe-anzeigen.ts`. Die Probe entfernt ihre Testdatenbank und das temporäre Exportergebnis. Die tatsächliche Betragskorrektur, Altbestandsmigration und das Schließen bestehender Anzeigenlinks in derselben Produktransaktion sind Gegenstand einer möglichen Folgeumsetzung.
