# Änderungen in Crew

## 0.2.0.0

### Personalportal

- Einzelne nicht verfügbare Tage lassen sich zusätzlich zur typischen Verfügbarkeit im Profil pflegen. Die Dispo sieht diese Tage an einer offenen Schichtbewerbung.
- Die Absage einer bestätigten Schicht nennt Einsatz und Termin vor der Platzfreigabe. Die Absage funktioniert auch ohne JavaScript.
- Frühere Rückmeldungen laden bei Bedarf. Der Verlauf zeigt gespeicherte Bewerbungsantworten und unterscheidet Interessen ohne Einteilung, Zusagen und Rücknahmen.
- Aufgaben zu fehlenden Nachweisen stehen bei der jeweiligen Schicht. Bei laufenden und bevorstehenden Einteilungen erscheinen fehlende Nachweise in der Übersicht. Bei laufenden Einteilungen zeigt auch der persönliche Schichtlink den aktuellen Nachweisstand.

### Disposition und Nachweise

- Die Dispo findet Schichten mit freien Plätzen über mehrere Einsätze und sieht offene Interessen bei Vollbelegung. Sie kann die Platzanzahl einer bevorstehenden veröffentlichten Schicht korrigieren. Crew schützt bestätigte Einteilungen bei der Korrektur.
- Bei Terminwechsel lässt sich eine verknüpfte Nachfolgeschicht vorbereiten. Frühere Belegung und die Folgen einer Schichtrücknahme sind in der Dispo sichtbar.
- Die Dispo kann tatsächliche Einsatzzeiten pro bestätigter Person erfassen. Der Entscheidungsverlauf zeigt Einteilungen und Freigaben.
- Geprüfte Qualifikationen lassen sich nach ihrer heutigen Gültigkeit filtern. Für neue Einteilungen prüft Crew die Gültigkeit am Schichttermin separat. Ungültige importierte Ablaufdaten erfüllen Pflichtqualifikationen bei Bewerbung und Einteilung nicht mehr. Beim Korrigieren kann die vorhandene PDF erhalten bleiben.
- Einsatzkarten mit ihren Schichten sowie Einladungen mit den zugehörigen Rückmeldungen verwenden je Ansicht konsistente Lesestände. Sortierung und Zeitgrenzen richten sich nach dem tatsächlichen Schichtbeginn.

### Betrieb

- Beim Update von 0.1.3.0 wechselt die Datenbank von PostgreSQL-Schema 10 auf 14. Halte den Zugriff bis zur Abnahme geschlossen. Für den Rückweg stelle die Vorupdate-Sicherung getrennt mit Crew 0.1.3.0 wieder her. [Update und Rückweg](docs/installation.md#wechsel-von-0130-auf-0200)
- Der Versionslink in der Seitenleiste zeigt die installierte Crew-Version und den vollständigen Git-Commit aus dem Build. Beide Angaben lassen sich gemeinsam kopieren.
- Eine fehlerhafte optionale Desk-Konfiguration wird im Betriebsprotokoll kenntlich gemacht.
- Die englische README ergänzt den Einstieg für internationale Mitwirkende. Der verlinkte Produktablauf zeigt Bewerbung und bestätigte Schicht mit synthetischen Daten.

## 0.1.3.0

### Personalportal

- Offene Schichtangebote lassen sich nach Kalendertag in der Crew-Zeitzone filtern. Der Filter erfasst auch Schichten, die über Mitternacht laufen.
- Die Detail-Links offener Angebote nennen Einsatz, Schicht und Termin für Screenreader. Wenn Angebote gleich heißen und dieselben Zeiten zeigen, steht zusätzlich die Schichtkennung auf der Karte und im Linknamen.
- Im Schichtdetail stammen die eigene Rückmeldung, der Einladungszugriff und die angezeigte Belegung aus demselben Datenbank-Lesestand.
- Offene persönliche Schichteinladungen sind im Angebot und im Schichtdetail gekennzeichnet. Bei einer abgelehnten Einladung zeigt das Detail Einsatz, Beginn und Ende.
- Schichttermine in Dispo und Personalportal nennen die Crew-Zeitzone. Doppelte Ortszeiten bei der Zeitumstellung zeigen ihren jeweiligen UTC-Offset.
- Nach einem eigenen Rückzug oder einer eigenen Absage führt „Meine Rückmeldungen“ wieder zum Schichtdetail, solange das Angebot noch offensteht.
- Gespeicherte Links zu veröffentlichten Schichten zeigen nach Rücknahme den ursprünglichen Termin und den Rücknahmestatus, wenn eine eigene Rückmeldung oder eine noch gespeicherte persönliche Einladung vorliegt.

### Disposition

- Beim Hinzufügen einer Schicht kann die Dispo eine Vorlage aus einem anderen Einsatz wählen. Der neue Entwurf übernimmt unter anderem Plätze, Vergütung, Qualifikationen und Pflichtfragen. Beginn und Ende bleiben für den neuen Termin frei.
- Wer einen Nachweis aus der gefilterten Personalliste prüft oder die Prüfung zurücknimmt, kann von der Prüfkarte zur gleichen Filterauswahl zurückkehren. Die Liste zeigt die aktuellen Treffer.
- Während veröffentlichte Schichten laufen, zeigt die Dispo den Status „Läuft“ neben dem Empfängerkreis.
- Die Personalansicht liest Nachweise und Nachforderungen je Profil gemeinsam, damit bei parallelen Prüfungen keine widersprüchlichen Zustände erscheinen.
- Mehrzeilige Einsatzhinweise lassen sich bis zur gleichen Textgrenze wie einzeilige Hinweise speichern.

### Betrieb

- Das PostgreSQL-Schema bleibt gegenüber 0.1.2.0 auf Version 10. Verwende beim Wechsel zum neuen Quellpaket dieselbe Compose-Projektkennung, Betriebsumgebung und Datenbank. [Update und Rückweg auf 0.1.2.0](docs/installation.md#wechsel-zwischen-0120-und-0130)

## 0.1.2.0

### Personalportal

- Personal kann eine Schichteinladung persönlich ablehnen. Die Dispo kann unbeantwortete Einladungen einzeln zurücknehmen. Eine identisch wiederholte Absage oder ein Interessenrückzug wird bei neu gespeicherten Rückzügen erkannt.
- Schichtangebote, eigene Rückmeldungen und die angezeigte Belegung verwenden in der Portalübersicht einen gemeinsamen Lesestand. Wenn ein Schichtlink ohne Netz aufgerufen wird, bietet die installierte App einen erneuten Aufruf derselben Adresse an.
- Offene Nachweisaufgaben sind in der Personalübersicht sichtbar. Erledigte Aufgaben sind einklappbar. Wenn zur offenen Nachforderung bereits ein eigener Nachweis vorliegt, führt der Aufgabenlink zur Bearbeitung. Ein geprüfter, abgelaufener Nachweis lässt die Aufgabe offen, bis gültiger Ersatz geprüft wurde.

### Disposition

- Die Dispo kann unveröffentlichte Schichtentwürfe bearbeiten und bestehende Schichten im selben Einsatz als Vorlage verwenden. Für die Kopie gibt sie den neuen Termin ein. In der Veröffentlichungsvorschau stehen Beginn und Ende zur Kontrolle. Schichtentwürfe speichern bis zu zehn Pflichtfragen mit je 200 Zeichen.
- Die Dispo kann nach Personal mit Nachweisen in Prüfung filtern. Nachweisfilter und zugehöriger Profilstatus bleiben bei parallelen Änderungen konsistent. Nach einer Prüfung oder ihrer Rücknahme öffnet Crew die aktualisierte Prüfkarte. Die Freigabe einer Poolbewerbung bezieht sich auf die angezeigte Verfügbarkeit.
- Die verbindliche Einteilung, Bewerbungen, Einladungen, Rücknahmen und Korrekturen berücksichtigen die tatsächlichen Zeitgrenzen beim Speichern. Zeitgleiche Buchungen und die Zahl freier Plätze werden bei der Einteilung geprüft.

### Betrieb und Schnittstellen

- Optional kann die Dispo ein Desk-Projekt beim Anlegen eines Einsatzes lesend übernehmen. Bereits eingegebene Einsatzdaten bleiben bei der Vorschau erhalten. Schichten werden in Crew geplant.
- Der PostgreSQL-Profilexport verwendet auch bei laufendem Betrieb einen konsistenten Datenstand. Die Bereitschaftsprüfung erkennt unter anderem unvollständige Migrationen und Fehler bei Nachforderungszuständen. Bei einem Betriebsfehler mit HTTP 500 nennt das Protokoll die betroffene Prüfgruppe.
- Beim Update von 0.1.1.0 wechselt die Datenbank von Schema 5 auf 10. Stoppe vor der Sicherung den bisherigen Webdienst und führe danach die Migration im neuen Stand aus. Halte den Zugriff bis zur Prüfung von `/ready` und der fachlichen Abnahme geschlossen. Für den Rückweg auf 0.1.1.0 stelle die Vorupdate-Sicherung aus Schema 5 getrennt wieder her. Prüfe zwischenzeitliche Änderungen vor der Freigabe anhand des dokumentierten Rückwegs. [Update-Anleitung](docs/installation.md#bestehende-postgresql-installation-aktualisieren) · [Rückweg auf 0.1.1.0](docs/sicherung.md#rückweg-von-0120-auf-0110)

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
