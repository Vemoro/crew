<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/marke/crew-logo-dunkel.svg">
  <img src="docs/marke/crew-logo-hell.svg" alt="Crew" width="206">
</picture>

# Schichten aus dem Personalpool besetzen

**Crew ist die selbst gehostete Personalplanung für Teams mit wechselnden Einsätzen.** Die Dispo nimmt Personal auf, prüft Qualifikationen und besetzt Schichten. Poolmitglieder melden Interesse und sehen Zusagen, Aufgaben und erwartete Vergütung im eigenen Portal. Crew lässt sich auf dem Smartphone und Desktop als Web-App installieren.

[![Lizenz AGPL-3.0-only](docs/marke/badge-lizenz.svg)](LICENSE)
[![Betrieb mit Docker](docs/marke/badge-betrieb.svg)](docs/installation.md#docker-compose)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/marke/crew-einsatzablauf-dunkel.svg">
  <img src="docs/marke/crew-einsatzablauf-hell.svg" alt="Crew verbindet drei Schritte: Bewerbungen und Nachweise prüfen, Schichten für den Pool oder per Einladung anbieten und Plätze verbindlich besetzen." width="960">
</picture>

[Warum Crew?](#warum-crew) · [Einsatzablauf](#so-läuft-ein-einsatz) · [Funktionen](#funktionen) · [Desk und Haben](#desk-und-haben) · [Schnellstart](#schnellstart) · [FAQ](#häufige-fragen)

> [!NOTE]
> Die aktuelle veröffentlichte Version enthält das Quellarchiv und `SHA256SUMS`. Aus dem geprüften Archiv kannst du Crew selbst installieren. [Aktueller Release](https://github.com/Vemoro/crew/releases/latest) · [Quellpaket prüfen](docs/quellpaket.md) · [Schnellstart](#schnellstart)

## Warum Crew?

Bei wiederkehrenden Veranstaltungen ändern sich Ort, Uhrzeit und Besetzung. Die Dispo muss wissen, wer für eine Schicht infrage kommt, welche Nachweise fehlen und welche Zusagen bereits verbindlich sind. In Crew hängen diese Informationen am jeweiligen Poolprofil und an der Schicht. Frei gewordene Plätze können gezielt neu besetzt werden.

Das Personal hat eine eigene Übersicht für offene Angebote, Einladungen und bestätigte Einsätze. Crew kennzeichnet laufende Einteilungen mit „Läuft“. Die Kennzahl für bevorstehende Schichten zählt die noch nicht begonnenen Einteilungen. Offene Angebote zeigen, welche geprüften Nachweise bereits für die Bewerbung fehlen. Fragen zur Schicht beantwortet das Personal direkt bei der Bewerbung. Bei einer bevorstehenden bestätigten Schicht zeigt Crew nachträglich fehlende geprüfte Nachweise direkt an der Schicht. Geprüfte Nachforderungen bleiben im Portal als erledigt sichtbar. Nimmt die Dispo eine offene Nachforderung zurück, verschwindet die Aufgabe.

Wenn die Verfügbarkeit seit dem Öffnen des Personalprofils erneut gespeichert wurde, zeigt Crew beim Speichern den aktuellen Stand und den eigenen Entwurf. Das Personal kann den Entwurf übernehmen oder verwerfen.

Öffne unter „Als Nächstes“ bei deiner bestätigten, noch nicht begonnenen Schicht „Schicht ansehen“. Wenn die Dispo einen Treffpunkt oder Hinweise hinterlegt hat, findest du den Text im Abschnitt „Treffpunkt und Hinweise“.

Für einen neuen Eintrag wähle im Profil „Qualifikation einreichen“. Öffne einen vorhandenen Eintrag über „Nachweis bearbeiten“. Markiere „Vorhandene PDF behalten“, wenn du die Datei weiterverwenden möchtest. Wähle eine neue PDF aus, wenn du die Datei ersetzen möchtest. „Änderungen prüfen“ öffnet die Rückfrage. Nach der Bestätigung prüft die Dispo den neuen Stand. Ohne JavaScript bestätigst du die Änderungen über das Kontrollkästchen im Formular. Wenn sich der Nachweis inzwischen geändert hat, öffne den aktuellen Stand erneut.

Bei einer offenen Nachforderung führt „Bezeichnung übernehmen“ zum Formular „Qualifikation einreichen“. Crew füllt die Bezeichnung aus. Für einen neuen Eintrag kannst du Datum und PDF ergänzen und den Nachweis einreichen. Öffne einen vorhandenen gleichnamigen Nachweis im Profil über „Nachweis bearbeiten“.

## So läuft ein Einsatz

1. **Personal aufnehmen.** Bewerbende geben ihre Grunddaten und typische Verfügbarkeit an. Falls nach dem Speichern der Bewerbung die automatische Anmeldung scheitert, zeigt Crew einen Weg zur Anmeldung mit dem gewählten Passwort. Die Dispo kann den Personalabschnitt nach Name, Kontaktadresse und Bewerbungsstatus filtern. Sie entscheidet über die Aufnahme in den Pool und prüft Qualifikationen und PDF-Nachweise. Der PDF-Link an der Prüfkarte gehört zum angezeigten Nachweisstand. Wenn sich der Nachweis geändert hat, führt Crew zurück zum Personalprofil für die aktuelle Fassung.
2. **Schichten vorbereiten.** Die Dispo erfasst Ort, Zeitraum, Plätze und Pauschale. Je Schicht kann sie Qualifikationen und Pflichtfragen festlegen. Die gespeicherten Pflichtfragen lassen sich am Entwurf aufklappen. Die Dispo wählt „Aktiver Pool“ oder „Nur eingeladene Personen“ und prüft auf der Bestätigungsseite, wer die Schicht sehen wird. Nach einem Sitzungswechsel öffnet sie die Bestätigung erneut. Eine Einladungsschicht erscheint erst für einzeln eingeladene Personen. Der Dialog bietet aktive, ungesperrte Poolmitglieder an, die für diese Schicht noch keine Einladung haben.
3. **Verbindlich einteilen.** Poolmitglieder melden Interesse und beantworten die Fragen zur Schicht. Im Schichtdetail sehen sie, welche geprüften Nachweise vor der Bewerbung und welche erst vor der Einteilung fehlen. Crew weist die Dispo an der Bewerbung auf überschneidende Zusagen hin. Bei der Vergabe prüft Crew Plätze, Überschneidungen und die fälligen Qualifikationen erneut.
4. **Änderungen koordinieren.** Die Dispo kann künftige Einsatzdetails korrigieren, einen Platz freigeben oder eine Schicht zurücknehmen. Öffne nach einem Sitzungswechsel die Rückfrage zur Schichtrücknahme erneut an der aktuellen Schicht. Beendete und zurückgenommene Schichten bleiben am zugehörigen Einsatz unter „Frühere und zurückgenommene Schichten“ abrufbar. Gibt die Dispo einen Platz frei, sieht die betroffene Person den Status auch im Schichtdetail. Sind die Bewerbungsvoraussetzungen erfüllt, kann sie erneut Interesse melden. Wenn Personal eine Zusage absagt, kann die Dispo den Platz neu besetzen. Das Portal zeigt die aktualisierte erwartete Vergütung.

Beim fiktiven **Stadtfest West** schreibt die Dispo den Aufbau für den Personalpool aus. Zum Abbau lädt sie ausgewählte Personen ein. Mira beantwortet für den Aufbau die Frage nach dem Treffpunkt. Nach ihrer Einteilung stehen die bestätigte Schicht und 80 € erwartete Vergütung im Portal. [Durchgespielter Musterfall](scripts/check-browser.ts)

Bei einer künftigen Schicht mit freien Plätzen kann die Dispo über **Anzeigenentwurf** eine getrennte Fassung vorbereiten. Sie erfasst Titel, Ort, Aufgaben, Vergütung und optionale Anforderungen für die Anzeige. Nach dem Speichern zeigt die Vorschau Termin und freie Plätze. Bei Vollbelegung, Schichtbeginn oder Rücknahme bleibt der gespeicherte Entwurf lesbar. Speichern ändert die Sichtbarkeit der Schicht nicht. Die Vorschau ist nur in der Dispo zugänglich.

Solange die Schicht bevorsteht, freie Plätze hat und nicht zurückgenommen wurde, kannst du in der gespeicherten Vorschau einen Kanal angeben. Wähle „Freigabe prüfen“, kontrolliere Kanal und Inhalt und bestätige mit „Fassung freigeben“. Crew speichert den bestätigten Stand für die manuelle Weitergabe. In „Freigaben zur Weitergabe“ stehen die letzte und die früheren Fassungen je Kanal. Änderungen an den öffentlichen Angaben kennzeichnet Crew als überholt. Nach Vollbelegung, Schichtbeginn oder Rücknahme kennzeichnet Crew sämtliche bereits freigegebenen Fassungen als nicht mehr zur Weitergabe geeignet.

Öffne nach einer manuellen Weitergabe die tatsächlich übertragene Fassung und trage über „Übermittlung vermerken“ die externe Anzeigenreferenz ein. Bestätige die Sichtbarkeit unter „Portalstatus“, wenn der öffentlich sichtbare Inhalt mit der übertragenen Fassung übereinstimmt. Crew zeigt bei Vollbelegung, Schichtbeginn oder Rücknahme eine ausstehende Schließung an. Bestätige erst nach geprüfter Deaktivierung und öffentlicher Ansicht oder nach einem vom Portal bestätigten Rückzug aus der Moderation. Erfasse eine erneute Übermittlung nach bestätigter Schließung mit der tatsächlich übertragenen, bisher unbenutzten Freigabe.

Öffne unter „Freigaben zur Weitergabe“ die aktuelle Fassung und bestätige „Öffentlichen Crew-Link bereitstellen“, wenn der Kanal eine verlinkte Anzeige zulässt. Interessierte können die bestätigten Angaben ohne Anmeldung lesen. Prüfe vor dem Bereitstellen alle Freitexte, denn auch Treffpunkt oder Kontaktdaten wären öffentlich sichtbar, wenn du sie in einen Anzeigentext einträgst. Interessenmeldungen laufen über das geschützte Personalportal. Der öffentliche Link öffnet die Anzeigenfassung zum Lesen. Ein Crew-Link schließt dauerhaft bei Vollbelegung, Schichtbeginn, Schichtrücknahme, manuellem Rückzug oder wenn du ihn ersetzt. Für eine erneute Weitergabe stellt Crew einen neuen Link bereit. Die Dispo hält den tatsächlich sichtbaren Stand im externen Portal weiterhin separat fest.

## Funktionen

| Bereich | Was du in Crew erledigst |
| --- | --- |
| **Bewerbung und Pool** | Grunddaten und typische Verfügbarkeit erfassen, Bewerbungen prüfen und Personen in den Pool aufnehmen. Zugänge bei Bedarf sperren und wieder freigeben. |
| **Qualifikationen und Aufgaben** | PDF-Nachweise einreichen, prüfen und frühere Prüfungen zurücknehmen. Abgelaufene Nachweise sind neben dem Prüfstatus gekennzeichnet. Fehlende Nachweise anfordern, offene Nachforderungen im Poolprofil zurücknehmen und Aufgaben im Personalportal verfolgen. |
| **Einsätze und Schichten** | Mehrere Schichten pro Einsatz planen, Sichtbarkeit und Voraussetzungen festlegen, Fragen stellen und Plätze verbindlich besetzen. Künftige Details korrigieren und freigegebene Plätze neu besetzen. |
| **Personalportal und PWA** | Angebote, Einladungen, Zusagen und Aufgaben ansehen. Interesse melden, Nachweise hochladen und eigene Einteilungen absagen. Crew aus einem unterstützten Browser als App öffnen. |
| **Erwartete Vergütung** | Pauschalen je Schicht hinterlegen. Das Portal addiert die Beträge der bestätigten Schichten, die noch laufen oder bevorstehen. |
| **Betrieb und Personendaten** | Crew mit Docker Compose oder Bun betreiben, PostgreSQL sichern und wiederherstellen sowie einzelne Poolprofile exportieren und bereinigen. |

[App-Installation](docs/installation.md#crew-als-app-installieren) · [Kontozugang](docs/installation.md#zugang-sperren-oder-wiederherstellen) · [Personendaten](docs/personendaten.md)

### Blick ins Personalportal

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/ansichten/personalportal-dunkel.png">
  <img src="docs/ansichten/personalportal-hell.png" alt="Crew-Personalportal mit gruppierter Seitenleiste, Miras bestätigter Aufbauschicht, 80 Euro erwarteter Vergütung und der Einladung zum Abbau." width="960">
</picture>

[Personalportal hell](docs/ansichten/personalportal-hell.png) · [Personalportal dunkel](docs/ansichten/personalportal-dunkel.png)

## Desk und Haben

| Werkzeug | Zusammenspiel mit Crew |
| --- | --- |
| **Desk** | Desk organisiert die Projektarbeit. In der Dispo kannst du am Einsatz unter **Externe Referenz bearbeiten** zum Beispiel eine Desk-Projektkennung nachtragen, korrigieren oder entfernen. Die automatische Übernahme von Einsätzen ist geplant. |
| **Haben** | Haben unterstützt die Abrechnung. Crew zeigt die erwartete Vergütung aus bestätigten Schichten an. Der Austausch von Abrechnungsdaten ist geplant. |
| **Eigenständiger Betrieb** | Crew verwaltet Pool, Qualifikationen, Schichten und Einteilungen auf dem eigenen Server. Einsatzreferenzen kannst du manuell erfassen. |

[Desk](https://github.com/Vemoro/desk) · [Haben](https://haben.app/) · [Produktumfang und Roadmap](docs/roadmap.md)

## Schnellstart

Du brauchst Docker Compose und für dieses Beispiel Bash und OpenSSL. Führe die Befehle im entpackten Quellstand oder Checkout aus. Für eine dauerhaft betriebene Instanz bewahrst du Datenbankpasswort und Sitzungsschlüssel in einer geschützten Umgebung auf. Wähle für das Dispo-Konto ein eigenes Passwort mit 12 bis 128 Zeichen ohne Zeilenumbruch.

```sh
export CREW_DB_PASSWORD="$(openssl rand -hex 32)"
export CREW_AUTH_SECRET="$(openssl rand -hex 32)"
docker compose up --build -d
docker compose exec crew bun run migrate
read -r -s -p 'Passwort für die Dispo eingeben: ' CREW_ADMIN_PASSWORD
printf '\n'
export CREW_ADMIN_PASSWORD
docker compose run --rm -e CREW_ADMIN_PASSWORD crew bun run admin dispo@example.test "Crew Dispo"
unset CREW_ADMIN_PASSWORD
```

1. Öffne `http://localhost:8080` und melde dich als Dispo an.
2. Registriere in einem zweiten Browserprofil eine fiktive Person und nimm sie in den Pool auf.
3. Lege einen Mustereinsatz und eine Schicht an. Veröffentliche sie für den Pool, melde als Personal Interesse und teile die Person als Dispo ein.

[Nativer Start mit Bun und PostgreSQL](docs/installation.md#nativer-betrieb-mit-bun) · [HTTPS und Reverse-Proxy](docs/installation.md#https-hinter-einem-reverse-proxy) · [SQLite-Migration](docs/migration.md) · [Sicherung und Wiederanlauf](docs/sicherung.md)

## Häufige Fragen

**Eignet sich Crew für mehrere Einsatzorte und kurzfristige Schichten?**

Ja. Du legst Ort und Hinweise am Einsatz sowie Beginn, Ende und Plätze je Schicht fest. Einzelne Angebote können für den ganzen Pool oder für ausgewählte Personen sichtbar sein.

**Kann ich die Selbstregistrierung pausieren?**

Ja. Betreiber können die Selbstregistrierung in der Konfiguration pausieren. Vorhandene Konten können sich weiterhin anmelden. [Registrierung konfigurieren](docs/installation.md#selbstregistrierung-pausieren)

**Kann ich Crew als App nutzen?**

Ja. Öffne deine Instanz über HTTPS in einem unterstützten Browser und installiere die Web-App. Schichten, Nachweise, Anmeldung und Formularübermittlungen brauchen eine Verbindung zur Instanz. Beim nächsten Öffnen ohne Verbindung erscheint ein Hinweis, wenn Crew zuvor online geöffnet wurde und der Service Worker aktiv ist. [Installationswege für Desktop und Smartphone](docs/installation.md#crew-als-app-installieren)

**Wie berechnet Crew die erwartete Vergütung?**

Crew addiert die hinterlegten Pauschalen der bestätigten und noch nicht beendeten Schichten. Wenn ein Platz zurückgegeben wird oder die Dispo ihn freigibt, passt Crew die Summe an. Abrechnung und Lohnlauf erfolgen in deinem Abrechnungssystem.

## Mitwirken

Crew steht unter der AGPL-3.0-only. Fehlerberichte, Vorschläge und Beiträge sind willkommen. Auf der Crew Roadmap siehst du den Stand geplanter Aufgaben und der nächsten Auslieferung. [Issueboard](https://github.com/orgs/Vemoro/projects/3/views/1) · [Fehler oder Vorschlag melden](https://github.com/Vemoro/crew/issues/new/choose) · [Mitwirken](CONTRIBUTING.md) · [Entwicklungsregeln](docs/entwicklung.md) · [Sicherheitsmeldungen](SECURITY.md) · [Versionshinweise](CHANGELOG.md) · [Lizenz](LICENSE)
