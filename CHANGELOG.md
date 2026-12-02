# Änderungen in Crew

## 0.1.1.0

### Personalportal

- Laufende Einteilungen stehen getrennt von bevorstehenden Schichten. Sie zählen weiterhin zur erwarteten Vergütung. Frühere Rückmeldungen lassen sich im persönlichen Verlauf aufklappen.
- Das eigene Schichtdetail zeigt gespeicherte Bewerbungsantworten, Nachweise für Bewerbung und Einteilung sowie bei einer Zusage den Treffpunkt und weitere Hinweise. Eine Platzfreigabe durch die Dispo wird angezeigt.
- Ein Schichtlink führt nach der Anmeldung wieder zur geöffneten Schicht. Die Übersicht verlinkt von fehlenden Nachweisen zum eigenen Qualifikationsprofil. Die Vormerkung bei einer vollen Schicht wird als Interesse erklärt.
- Personal und Dispo können ihr eigenes Passwort ändern. Bei einer unterbrochenen Erstanmeldung meldet Crew, wenn die Bewerbung bereits gespeichert wurde.

### Disposition und Nachweise

- Der Personalpool lässt sich durchsuchen und filtern. Die Dispo kann externe Einsatzreferenzen nachpflegen und frühere oder zurückgenommene Schichten am jeweiligen Einsatz aufklappen.
- Vor der Einteilung zeigt Crew zeitliche Überschneidungen und gesperrte Zugänge an. Die Einteilungs- und Freigabeaktionen benennen Person und Schicht eindeutig. Bereits eingeladene Personen entfallen in der Auswahl für dieselbe Schicht.
- Die Dispo prüft den Empfängerkreis vor der Veröffentlichung, liest gespeicherte Pflichtfragen am Entwurf und wählt bei der Zeitumstellung die gewünschte Ortszeit. Wiederholte Formulare legen denselben Einsatz oder Schichtentwurf nur einmal an.
- Abgelaufene Nachweise sind in beiden Rollen erkennbar. Beim Bearbeiten lässt sich die vorhandene PDF-Datei behalten. Ein Dateiaustausch wird bestätigt. Veraltete Prüf-Links führen zur aktuellen Dispo-Prüfkarte. PDF-Linknamen nennen die jeweilige Qualifikation.
- Offene Nachforderungen lassen sich zurücknehmen oder als Bezeichnung ins Nachweisformular übernehmen. Crew führt bei einem ungültigen Ablaufdatum zur betreffenden Eingabe.

### Konsistenz und Betrieb

- Veraltete Formulare dürfen neuere Bewerbungs-, Pool- oder Verfügbarkeitsdaten nicht überschreiben. Personal- und Dispo-Aktionen binden die Übermittlung an die ursprüngliche Sitzung. Crew übernimmt einen Kontowechsel erst mit erfolgreicher Anmeldung.
- Das PostgreSQL-Schema wechselt von Version 1 auf 5. Vor dem Update sichern, mit `bun run migrate` migrieren und den Zugriff erst nach erfolgreicher Prüfung von `/ready` freigeben. Für den Rückweg zur alten Version wird die Sicherung vor der Migration benötigt. [Bestehende PostgreSQL-Installation aktualisieren](docs/installation.md#bestehende-postgresql-installation-aktualisieren)
- Tests für HTTPS-Proxy, HTTP und Browser laufen auf isolierten Ports. Die Quellpaket-Dokumentation erklärt Installation, Integritätsprüfung und Freigabe.

## 0.1.0.0

- Arbeitsgrundlage für Beiträge, Reviews und Veröffentlichung aus Desk übernommen.
- Personalpool, Einsatzschichten, Nachweise, Einladungen, Bewerbungen und verbindliche Besetzung ergänzt.
- Personalportal mit Aufgaben und erwarteter Schichtvergütung sowie einen eigenständigen Betrieb mit Docker Compose hinzugefügt.
- Kontozugang für Poolmitglieder, Sitzungswiderruf und betreibergeführte Passwortwiederherstellung ergänzt.
- Private Quellpaketierung mit SHA-256-Prüfsumme und Installationsprobe hinzugefügt.
- Externen HTTPS-Betrieb am Reverse Proxy und die Pause für neue Registrierungen eingerichtet.
- Getrennten Wiederanlauf mit Sitzungswiderruf für gesicherte Bestände geprobt.
- Einsatzkorrekturen, Schichtrücknahme und Platzfreigabe für die Dispo ergänzt.
- Nachforderungen und Widerruf von Nachweisprüfungen ergänzt. Bestehende Zusagen mit Handlungsbedarf bleiben für die Dispo sichtbar.
- Betreiber-Export und gezielte Bereinigung von Poolprofilen ergänzt. Historische Besetzungssummen bleiben erhalten.
- Browserprüfungen für Chromium und WebKit mit PDF-Ablauf und schmalen Touch-Ansichten erweitert.
- Orange Crew-Marke, App-Symbole und installierbare Web-App ergänzt. Bei fehlender Verbindung zeigt Crew einen Hinweis.
- Auf TypeScript, Bun, React und TanStack Start umgestellt. PostgreSQL und Better Auth übernehmen Fachdaten und Anmeldung. Der Import aus SQLite übernimmt bestehende Konten, Planungsdaten und PDF-Nachweise.
