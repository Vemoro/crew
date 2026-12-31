<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/marke/crew-logo-dunkel.svg">
  <img src="docs/marke/crew-logo-hell.svg" alt="Crew" width="206">
</picture>

# Schichten aus dem Personalpool besetzen

Deutsch · [English](README.en.md)

**Crew ist die selbst gehostete Personalplanung für Teams mit wechselnden Einsätzen.** Die Dispo nimmt Personal auf, prüft Qualifikationen und besetzt Schichten. Poolmitglieder melden Interesse und sehen Zusagen, Aufgaben und erwartete Vergütung im eigenen Portal. Crew lässt sich auf dem Smartphone und Desktop als Web-App installieren.

[Produktseite](https://vemoro.de/crew/) · [Schnellstart](#schnellstart) · [Releases](https://github.com/Vemoro/crew/releases) · [Mitwirken](CONTRIBUTING.md)

[![Lizenz AGPL-3.0-only](docs/marke/badge-lizenz.svg)](LICENSE)
[![Betrieb mit Docker](docs/marke/badge-betrieb.svg)](docs/installation.md#docker-compose)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/marke/crew-einsatzablauf-dunkel.svg">
  <img src="docs/marke/crew-einsatzablauf-hell.svg" alt="Crew verbindet drei Schritte: Bewerbungen und Nachweise prüfen, Schichten für den Pool oder per Einladung anbieten und Plätze verbindlich besetzen." width="960">
</picture>

[Warum Crew?](#warum-crew) · [Einsatzablauf](#so-läuft-ein-einsatz) · [Funktionsübersicht](#funktionen) · [Desk und Haben](#desk-und-haben) · [Schnellstart](#schnellstart) · [FAQ](#häufige-fragen)

> [!NOTE]
> Diese README beschreibt den Entwicklungsstand auf `main`. Die Versionshinweise zeigen, was bereits veröffentlicht wurde. Aus dem geprüften Quellarchiv kannst du Crew selbst installieren. [Aktueller Release](https://github.com/Vemoro/crew/releases/latest) · [Quellpaket prüfen](docs/quellpaket.md) · [Schnellstart](#schnellstart)

Der 34-Sekunden-Clip zeigt Aufnahme, Schichtangebot und bestätigte Einteilung in Crew 0.1.3.0 mit fiktiven Daten. [Ablauf herunterladen (MP4)](docs/ansichten/crew-ablauf-0.1.3.0.mp4?raw=true) · [Beide Rollen lokal ausprobieren](docs/demo.md#lokale-probe-mit-beiden-rollen)

## Warum Crew?

Bei wiederkehrenden Veranstaltungen ändern sich Ort, Uhrzeit und Besetzung. Die Dispo muss wissen, wer für eine Schicht infrage kommt, welche Nachweise fehlen und welche Zusagen bereits verbindlich sind. In Crew hängen diese Informationen am jeweiligen Poolprofil und an der Schicht. Frei gewordene Plätze können gezielt neu besetzt werden.

Das Personal hat eine eigene Übersicht für offene Angebote, Einladungen und bestätigte Einsätze. Crew kennzeichnet laufende Einteilungen mit „Läuft“. Die Kennzahl für bevorstehende Schichten zählt die noch nicht begonnenen Einteilungen. Offene Angebote zeigen, welche geprüften Nachweise bereits für die Bewerbung fehlen. Fragen zur Schicht beantwortet das Personal direkt bei der Bewerbung. Bei laufenden und bevorstehenden bestätigten Schichten zeigt die Übersicht fehlende geprüfte Nachweise an der Einteilung. Das Detail einer laufenden Einteilung zeigt denselben Hinweis und verlinkt auf die eigenen Qualifikationen. Eine durch einen gültig geprüften Nachweis erfüllte Nachforderung bleibt im Portal als erledigt sichtbar. Nimmt die Dispo eine offene Nachforderung zurück, verschwindet die Aufgabe. Unter **Aufgaben** öffnet **Nachweis bearbeiten** bei **Ersatz erforderlich** den vorhandenen passenden Nachweis. Ist der Nachweis inzwischen nicht mehr verfügbar, führt **Zum aktuellen Profil** zurück.

Wenn die Verfügbarkeit seit dem Öffnen des Personalprofils erneut gespeichert wurde, zeigt Crew beim Speichern den aktuellen Stand und den eigenen Entwurf. Das Personal kann den Entwurf übernehmen oder verwerfen.

Öffne unter „Als Nächstes“ bei deiner laufenden oder bevorstehenden bestätigten Schicht „Schicht ansehen“. Wenn die Dispo einen Treffpunkt oder Hinweise hinterlegt hat, findest du den Text im Abschnitt „Treffpunkt und Hinweise“.

Für einen neuen Eintrag wähle im Profil „Qualifikation einreichen“. Öffne einen vorhandenen Eintrag über „Nachweis bearbeiten“. Markiere „Vorhandene PDF behalten“, wenn du die Datei weiterverwenden möchtest. Wähle eine neue PDF aus, wenn du die Datei ersetzen möchtest. „Änderungen prüfen“ öffnet die Rückfrage. Nach der Bestätigung prüft die Dispo den neuen Stand. Ohne JavaScript bestätigst du die Änderungen über das Kontrollkästchen im Formular. Wenn sich der Nachweis inzwischen geändert hat, öffne den aktuellen Stand erneut.

Bei einer offenen Nachforderung führt „Bezeichnung übernehmen“ zum vorausgefüllten Formular „Qualifikation einreichen“. Dort kannst du Ablaufdatum und PDF ergänzen. Ist bereits ein gleichnamiger Nachweis vorhanden, öffnet „Nachweis bearbeiten“ an der Aufgabe den vorhandenen Eintrag. Ältere Bezeichnungen kannst du auch aus einer für dich zugänglichen Schichtanforderung übernehmen, wenn Crew dort einen Link anzeigt. Öffne die Aufgabe oder Schicht erneut, wenn der gewählte Bezug inzwischen geändert wurde.

Unter „Aufgaben“ stehen fehlende Nachweise zu offenen Bewerbungen beim jeweiligen Einsatz, Schichttitel und Termin. Bei einer für dich sichtbaren Schicht führt der Titel direkt zur Bewerbung. Über „Qualifikationen ansehen“ gelangst du zu deinen Nachweisen.

## So läuft ein Einsatz

1. **Personal aufnehmen.** Bewerbende geben ihre Grunddaten und typische Verfügbarkeit an. Falls nach dem Speichern der Bewerbung die automatische Anmeldung scheitert, zeigt Crew einen Weg zur Anmeldung mit dem gewählten Passwort. Die Dispo kann den Personalabschnitt nach Name, Kontaktadresse und Bewerbungsstatus filtern. Unter **Nachweisaufgaben** zeigt **Nachweis in Prüfung** die Profile mit mindestens einer eingereichten Nachforderung. Der Filter lässt sich mit Suche und Bewerbungsstatus kombinieren. Die Dispo öffnet das gewünschte Profil über den Namen. Erst dort lädt Crew die Nachweise und Nachforderungen. Die Dispo entscheidet über die Aufnahme in den Pool und prüft Qualifikationen und PDF-Nachweise. Über „Zur Personalliste“ kehrt sie zu den gewählten Filtern und den aktuellen Treffern zurück. Nach einer Prüfung oder ihrer Rücknahme öffnet Crew die aktualisierte Prüfkarte. Nach einer Prüfung aus der gefilterten Liste führt „Zur gefilterten Personalliste“ von der Prüfkarte zurück zu den zuvor gewählten Filtern und zeigt die aktuellen Treffer. Das gilt auch beim Zurücknehmen der Prüfung. Der PDF-Link an der Prüfkarte gehört zum angezeigten Nachweisstand. Wenn sich der Nachweis geändert hat, führt Crew zurück zum Personalprofil für die aktuelle Fassung.
2. **Schichten vorbereiten.** Die Dispo erfasst Ort, Zeitraum, Plätze und Pauschale. Je Schicht kann sie Qualifikationen und Pflichtfragen festlegen. Die gespeicherten Pflichtfragen lassen sich am Entwurf aufklappen. Einen künftigen, nicht zurückgenommenen Entwurf kann die Dispo bis zur Veröffentlichung bearbeiten. Danach wählt sie „Aktiver Pool“ oder „Nur eingeladene Personen“ und prüft auf der Bestätigungsseite, wer die Schicht sehen wird. Neue Qualifikationsbezeichnungen dürfen vor und nach der automatischen Vereinheitlichung höchstens 100 Zeichen haben. Crew markiert ältere Bezeichnungen, die vor dem Kopieren oder Veröffentlichen korrigiert werden müssen. Wenn Crew ein vor dem Update geöffnetes Anlageformular zurückweist, öffne das Schichtformular oder die gewünschte Vorlage erneut. Nach einer Änderung des Entwurfs oder einem Sitzungswechsel prüft sie die Veröffentlichung erneut. Eine Einladungsschicht erscheint erst für einzeln eingeladene Personen. Der Dialog bietet aktive, ungesperrte Poolmitglieder an, die für diese Schicht noch keine Einladung haben.
3. **Verbindlich einteilen.** Poolmitglieder melden Interesse und beantworten die Fragen zur Schicht. Im Schichtdetail sehen sie, welche geprüften Nachweise vor der Bewerbung und welche erst vor der Einteilung fehlen. Crew weist die Dispo an der Bewerbung auf überschneidende Zusagen hin. Bei der Vergabe prüft Crew Plätze, Überschneidungen und die fälligen Qualifikationen erneut. Vor Beginn kann die Dispo bei veröffentlichten Schichten über „Platzanzahl korrigieren“ freie Plätze hinzufügen oder entfernen. Bestätigte Einteilungen und archivierte anonyme Plätze bestimmen, wie weit sich die Platzanzahl absenken lässt. Hat sich die Belegung seit dem Öffnen des Formulars geändert, prüft die Dispo den aktuellen Stand und bestätigt erneut. Ein vor dem Update geöffnetes Einteilungsformular weist Crew bei einer neuen Einteilung zurück. Öffne in diesem Fall die aktuelle Schicht und bestätige erneut.
4. **Änderungen koordinieren.** Die Dispo kann künftige Einsatzdetails korrigieren, einen Platz freigeben oder eine Schicht zurücknehmen. Öffne nach einem Sitzungswechsel die Rückfrage zur Schichtrücknahme erneut an der aktuellen Schicht. „Frühere und zurückgenommene Schichten“ öffnet den Verlauf des gewählten Einsatzes. Crew lädt die historischen Karten erst beim Öffnen. Über „Zum Einsatz“ kehrst du zur Planung zurück. An zurückgenommenen Schichten zeigt „Frühere Belegung“ auch die Plätze, deren Personalprofile später bereinigt wurden. Gibt die Dispo einen Platz frei, sieht die betroffene Person den Status auch im Schichtdetail. Sind die Bewerbungsvoraussetzungen erfüllt, kann sie erneut Interesse melden. Wenn Personal eine Zusage absagt, kann die Dispo den Platz neu besetzen. Das Portal zeigt die aktualisierte erwartete Vergütung.

Beim fiktiven **Stadtfest West** schreibt die Dispo den Aufbau für den Personalpool aus. Zum Abbau lädt sie ausgewählte Personen ein. Mira beantwortet für den Aufbau die Frage nach dem Treffpunkt. Nach ihrer Einteilung stehen die bestätigte Schicht und 80 € erwartete Vergütung im Portal. [Durchgespielter Musterfall](scripts/check-browser.ts)

Vor der Absage einer eigenen Einteilung zeigt die Rückfrage Beginn, Ende und Schichtnummer. Mit „Abbrechen“ bleibt die Einteilung bestehen. Ist JavaScript nicht verfügbar, öffnet Crew die Rückfrage auf einer eigenen Seite.

Vor der Bestätigung einer Schichtrücknahme zeigt Crew Einsatz, Termin und die bereits belegten Plätze. Bei einem Konflikt führt „Zur Schicht mit der Fehlermeldung“ zum betroffenen Eintrag. Solange die Schicht bevorsteht und noch offen ist, lässt sich die Rückfrage dort mit der aktuellen Belegung erneut öffnen.

Mit „Nachfolgetermin vorbereiten“ kann die Dispo einen neuen Beginn oder ein neues Ende für eine veröffentlichte Schicht vor ihrem Beginn prüfen. Die Bestätigung zeigt beide Termine und die betroffenen Rückmeldungen. Beim Bestätigen nimmt Crew die alte Schicht zurück und legt einen verknüpften Entwurf im selben Einsatz an. Die Dispo veröffentlicht ihn separat und lädt bei Bedarf erneut ein. Rückmeldungen und Zusagen bleiben beim alten Termin. Im Personalportal führt „Rücknahme ansehen“ zum bisherigen Termin. Crew zeigt dort den neuen Termin erst nach Veröffentlichung und mit aktuellem Zugriff auf das neue Angebot.

Unter „Meine Rückmeldungen“ öffnet „Vergangene Rückmeldungen“ den eigenen Verlauf. Über „Ältere Rückmeldungen“ blätterst du weiter. Endet beim Blättern eine Schicht, zu der du eine Rückmeldung abgegeben hast, öffne den Verlauf erneut, um sie zu sehen. Nach 30 Minuten führt ein älterer Fortsetzungslink wieder zu den neuesten Rückmeldungen. „Zu meinen Rückmeldungen“ bringt dich zur Übersicht zurück.

Der Status „Ohne Einteilung beendet“ erscheint im Verlauf, wenn dein zuletzt gemeldetes Interesse an einer regulär beendeten Schicht bis zum Ende offen blieb. Sind zu deiner Bewerbung vollständige Frage-Antwort-Paare gespeichert, kannst du sie nach Schichtende im Verlauf unter „Meine Antworten“ aufklappen. Hast du dich erneut auf dieselbe Schicht beworben, zeigt der Verlauf deine neueren Antworten.

Enthält die alte Schicht ältere Qualifikationsbezeichnungen, markiert Crew sie beim Vorbereiten zur Korrektur. Die korrigierten Bezeichnungen gelten für den neuen Entwurf. Die Anforderungen am ursprünglichen Termin bleiben erhalten.

Die Aufzeichnung beginnt mit der ersten Einteilung oder Platzfreigabe nach dem Update. Sobald ein Eintrag vorliegt, kannst du in der Dispo an der Schicht „Besetzungsentscheidungen“ öffnen. „Einteilung bestätigt“ und „Platz freigegeben“ zeigen jeweils die betroffene Person und den Zeitpunkt.

Öffne nach dem geplanten Schichtende den Einsatzverlauf. Unter **Ist-Zeiten bearbeiten** kann die Dispo den tatsächlichen Beginn und das tatsächliche Ende pro bestätigter Person erfassen und korrigieren. Crew verwendet für die erwartete Vergütung weiterhin die Schichtpauschale.

## Funktionen

| Bereich | Was du in Crew erledigst |
| --- | --- |
| **Bewerbung und Personalpool** | Bei geöffneter Selbstregistrierung gibt Personal seine Grunddaten und auf Wunsch seine typische Verfügbarkeit an. Die Dispo durchsucht den Pool, filtert nach Bewerbungsstatus und entscheidet über die Aufnahme. Sie kann Zugänge sperren und wieder freigeben. |
| **Qualifikationen und Aufgaben** | Personal reicht Qualifikationen ein und kann Ablaufdatum und PDF ergänzen. Die Dispo filtert nach einer heute gültigen, geprüften Qualifikation. Die Schichteinteilung prüft die Eignung für den Schichttermin separat. Die Dispo prüft Nachweise, kann Prüfungen zurücknehmen und fordert fehlende Nachweise an. Personal sieht offene und erledigte Aufgaben. Prüft die Dispo einen Nachweis mit abgelaufenem oder ungültigem Ablaufdatum für eine Nachforderung „In Prüfung“, wechselt die Aufgabe zu „Ersatz erforderlich“. Ein ungültiges importiertes Datum lässt sich unter „Nachweis bearbeiten“ mit einem gültigen Datum oder der ausdrücklichen Auswahl „Unbegrenzt“ korrigieren. Die PDF kann dabei erhalten bleiben. Die Dispo prüft anschließend den neuen Stand. |
| **Einsatz- und Schichtplanung** | Die Dispo hinterlegt Ort und Treffpunkthinweise am Einsatz. Für jede Schicht plant sie Zeit, Plätze und Vergütungspauschale. Im selben Einsatz nutzt sie an der vorhandenen Schicht „Als Vorlage verwenden“. Für eine Vorlage aus einem anderen Einsatz öffnet sie im Zieleinsatz „Schicht hinzufügen“ und wählt „Vorlage aus anderem Einsatz wählen“. Beginn und Ende des neuen Entwurfs trägt sie selbst ein. Die Einsatzübersicht lässt sich auf künftige veröffentlichte Schichten mit freien Plätzen begrenzen. |
| **Angebote und Einladungen** | Die Dispo bietet Schichten dem aktiven Pool oder einzelnen Eingeladenen an. Im Einladungsdialog kann sie auswählbare Poolmitglieder nach Name oder E-Mail-Adresse suchen. Unter „Eingeladen“ sieht sie den Antwortstand jeder eingeladenen Person. Sie legt Qualifikationen für Bewerbung oder Einteilung sowie Pflichtfragen fest. Personal meldet Interesse, beantwortet Fragen oder lehnt eine persönliche Einladung ab. Offene persönliche Einladungen sind in der Angebotsliste und im Schichtdetail gekennzeichnet. Das Detail einer abgelehnten Einladung zeigt Einsatz und Termin. Für künftige, nicht zurückgenommene Schichten mit freien Plätzen kann die Dispo einen internen Anzeigenentwurf mit getrennten öffentlichen Angaben speichern und in Crew prüfen. Die Dispo kann eine konkrete Fassung je Kanal zur manuellen Weitergabe freigeben. Änderungen am Entwurf, Termin oder an freien Plätzen kennzeichnet Crew an der früheren Fassung. |
| **Manueller Portalstatus** | Nach der manuellen Weitergabe hält die Dispo Referenz und übertragene Fassung fest. Sie bestätigt geprüfte Sichtbarkeit und Schließung je Kanal. Bei Vollbelegung, Schichtbeginn oder Rücknahme zeigt Crew offene Schließungen an. |
| **Öffentlicher Anzeigenlink** | Die Dispo stellt eine freigegebene Fassung ausdrücklich über einen Crew-Link bereit. Der Link zeigt nur die freigegebenen Angaben und bleibt nach Schließung dauerhaft geschlossen. Nach der Poolaufnahme können berechtigte Personen denselben offenen Link erneut öffnen und für die angebotene Schicht ausdrücklich Interesse melden. |
| **Verbindliche Besetzung** | Die Dispo teilt Personal ein. Crew prüft freie Plätze, Zeitüberschneidungen und fällige Qualifikationen. Bei offenem Interesse an einer veröffentlichten, bevorstehenden Schicht kann die Dispo dort die typische Verfügbarkeit und Hinweise zu nicht verfügbaren Tagen aus dem Personalprofil lesen. Bei Vollbelegung zeigt Crew vor Beginn, wenn noch Interessen vorliegen. Vor Schichtbeginn kann Personal Interesse zurückziehen oder eine Zusage absagen. Die Dispo kann einen Platz freigeben und neu besetzen oder eine Schicht zurücknehmen. |
| **Personalportal und App** | Personal sieht offene Schichten, eigene Rückmeldungen, laufende und bevorstehende Einteilungen, Aufgaben und vergangene Rückmeldungen. Angebote lassen sich nach Einsatzort und Tag filtern. Der Rücklink aus einem Angebot und der Wechsel zwischen Schichten, Bewerbungen, Aufgaben und Profil in der Portalübersicht behalten die Filter bei. Liste und Angebotsdetail zeigen zeitgleiche eigene Einteilungen. Interesse kann weiterhin gemeldet werden. Das Detail einer eigenen bestätigten Schicht bleibt bis zu ihrem Ende erreichbar und zeigt die hinterlegten Treffpunkthinweise. Bestätigte Schichten lassen sich [einzeln als Kalenderdatei herunterladen](docs/installation.md#schicht-in-den-kalender-übernehmen). Crew ist in unterstützten Browsern als Web-App installierbar. |
| **Erwartete Vergütung** | Das Portal summiert die Schichtpauschalen der eigenen bestätigten Einteilungen, die laufen oder bevorstehen. |
| **Desk-Projektbezug** | Mit konfiguriertem Lesezugang kann die Dispo beim Anlegen eines Einsatzes ein Desk-Projekt übernehmen. Die Einsatzreferenz lässt sich auch frei erfassen. |
| **Betrieb und Personendaten** | Betreiber führen Crew mit Docker Compose oder Bun aus, sichern PostgreSQL und stellen Sicherungen wieder her. Einzelne Poolprofile lassen sich exportieren oder bereinigen. |

[App-Installation](docs/installation.md#crew-als-app-installieren) · [Kontozugang](docs/installation.md#zugang-sperren-oder-wiederherstellen) · [Desk einrichten](docs/installation.md#desk-projekt-beim-anlegen-eines-einsatzes-übernehmen) · [Personendaten](docs/personendaten.md)

### Blick ins Personalportal

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/ansichten/personalportal-dunkel.png">
  <img src="docs/ansichten/personalportal-hell.png" alt="Crew-Personalportal mit gruppierter Seitenleiste, Miras bestätigter Aufbauschicht, 80 Euro erwarteter Vergütung und einer offenen Abbauschicht." width="960">
</picture>

[Personalportal hell](docs/ansichten/personalportal-hell.png) · [Personalportal dunkel](docs/ansichten/personalportal-dunkel.png)

## Desk und Haben

| Werkzeug | Zusammenspiel mit Crew |
| --- | --- |
| **Desk** | Desk organisiert die Projektarbeit. Mit konfiguriertem Lesezugang kannst du beim Anlegen eines Einsatzes ein Desk-Projekt übernehmen. Schichten planst du in Crew. Eine freie Referenz lässt sich am Einsatz ergänzen und bearbeiten. |
| **Haben** | Haben unterstützt die Abrechnung. Crew zeigt die erwartete Vergütung aus bestätigten Schichten an. Der Austausch von Abrechnungsdaten ist geplant. |
| **Eigenständiger Betrieb** | Crew verwaltet Pool, Qualifikationen, Schichten und Einteilungen auf dem eigenen Server. Einsatzreferenzen kannst du manuell erfassen. |

[Desk](https://github.com/Vemoro/desk) · [Haben](https://haben.app/) · [Produktumfang und Roadmap](docs/roadmap.md)

## Schnellstart

Du brauchst Docker mit Compose, Bash, OpenSSL, `curl` und `sha256sum`. Lade Quellarchiv und `SHA256SUMS` aus demselben Release herunter. Führe neben dem Archiv `sha256sum --check SHA256SUMS` aus. Entpacke das Archiv nach erfolgreicher Prüfung und öffne den Projektordner. [Aktueller Release](https://github.com/Vemoro/crew/releases/latest) · [Quellpaket prüfen](docs/quellpaket.md#paket-prüfen-und-installieren)

Compose baut Crew aus dem Quellcode. Crew führt die Datenbankmigrationen beim Start aus. Für eine dauerhaft betriebene Instanz bewahrst du Datenbankpasswort und Sitzungsschlüssel in einer geschützten Umgebung auf. Wähle für das Dispo-Konto ein eigenes Passwort mit 12 bis 128 Zeichen ohne Zeilenumbruch.

```sh
export CREW_DB_PASSWORD="$(openssl rand -hex 32)"
export CREW_AUTH_SECRET="$(openssl rand -hex 32)"
docker compose up --build -d
curl --fail --retry 5 --retry-all-errors http://localhost:8080/ready
```

Fahre mit der Dispo-Anlage fort, sobald `/ready` erfolgreich antwortet.

```sh
IFS= read -r -s -p 'Passwort für die Dispo eingeben: ' CREW_ADMIN_PASSWORD
printf '\n'
export CREW_ADMIN_PASSWORD
docker compose run --rm -e CREW_ADMIN_PASSWORD crew bun run admin dispo@example.test "Crew Dispo"
unset CREW_ADMIN_PASSWORD
```

1. Öffne `http://localhost:8080` und melde dich als Dispo an.
2. Registriere in einem zweiten Browserprofil eine fiktive Person und nimm sie in den Pool auf.
3. Lege einen Mustereinsatz und eine Schicht an. Veröffentliche sie für den Pool, melde als Personal Interesse und teile die Person als Dispo ein.

Zum Anhalten führst du `docker compose stop` aus. Die Container und das PostgreSQL-Volume bleiben erhalten. Falls du die Shell schließen willst, hinterlege vorher die beiden bereits erzeugten Werte für `CREW_DB_PASSWORD` und `CREW_AUTH_SECRET` in der [geschützten lokalen `.env`](docs/installation.md#docker-compose). Verwende eine vorhandene geschützte Datei weiter. Legst du auf einem Linux-Dateisystem eine neue Datei an, schütze die leere Datei mit `chmod 600 .env`, bevor du die Werte einträgst.

Compose liest die Datei beim nächsten Aufruf im selben Projektordner. Nutze für `stop` und `start` dieselbe Compose-Projektkennung wie beim ersten Start. Falls du sie mit `-p` oder `COMPOSE_PROJECT_NAME` gesetzt hast, gib sie erneut an.

```sh
docker compose start
curl --fail --retry 5 --retry-all-errors http://localhost:8080/ready
```

Sobald `/ready` wieder erfolgreich antwortet, melde dich mit deinem bestehenden Dispo-Konto an und öffne den Mustereinsatz.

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

Crew steht unter der AGPL-3.0-only. Fehlerberichte, Vorschläge und Beiträge sind willkommen. Auf der Crew Roadmap siehst du den Stand geplanter Aufgaben und der nächsten Auslieferung. [Issueboard](https://github.com/orgs/Vemoro/projects/3/views/1) · [Fehler oder Vorschlag melden](https://github.com/Vemoro/crew/issues/new/choose) · [Mitwirken](CONTRIBUTING.md) · [Discussions](https://github.com/Vemoro/crew/discussions) · [Entwicklungsregeln](docs/entwicklung.md) · [Sicherheitsmeldungen](SECURITY.md) · [Versionshinweise](CHANGELOG.md) · [Lizenz](LICENSE)
