# Crew installieren

Crew läuft mit Bun, TanStack Start und React. PostgreSQL speichert die Fachdaten und die Sitzungen von Better Auth. Für einen lokalen Probelauf nutze ausschließlich Beispieldaten.

## Docker Compose

Wenn der Release ein geprüftes OCI-Image ausweist, kannst du Crew mit dessen Digest [ohne Quellbuild installieren](oci.md#start-aus-den-release-dateien).

Setze `CREW_AUTH_SECRET` für die Sitzungssignatur und `CREW_DB_PASSWORD` für PostgreSQL in einer geschützten lokalen `.env` oder deiner Shell. Erzeuge dafür zwei verschiedene Zufallswerte mit jeweils `openssl rand -hex 32`. Bewahre die Werte über Neustarts hinweg auf.

Setze für einen Build aus dem Quellcode die [Commit-ID des geprüften Quellstands](quellpaket.md#paket-prüfen-und-installieren). Setze `CREW_ADMIN_PASSWORD` in der Umgebung deiner Shell auf ein eigenes Passwort mit 12 bis 128 Zeichen ohne Zeilenumbrüche. Entferne die Variable nach der Kontoanlage wieder aus der Shell.

```sh
docker compose up --build -d
docker compose exec crew bun run migrate
docker compose run --rm -e CREW_ADMIN_PASSWORD crew bun run admin dispo@example.test "Crew Dispo"
unset CREW_ADMIN_PASSWORD
```

Öffne `http://localhost:8080` und melde dich mit dem Dispo-Konto an. Registriere ein separates Personalprofil über die Startseite in einem zweiten Browserprofil. Die PostgreSQL-Daten liegen im Compose-Volume `crew-postgres`. Der Datenbankport bleibt im internen Compose-Netz.

## Nativer Betrieb mit Bun

Installiere Bun 1.4.5. Stelle eine leere PostgreSQL-18-Datenbank bereit und setze `DATABASE_URL` auf deren Verbindungsadresse. Alternativ kannst du `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER` und `PGPASSWORD` setzen. Lege `CREW_AUTH_SECRET` und `CREW_ADMIN_PASSWORD` wie oben beschrieben fest. Übernimm die [Commit-ID des geprüften Quellstands](quellpaket.md#paket-prüfen-und-installieren) auch beim nativen Build.

```sh
bun install --frozen-lockfile
bun run build
bun run migrate
bun run admin dispo@example.test "Crew Dispo"
unset CREW_ADMIN_PASSWORD
HOST=127.0.0.1 PORT=8080 TZ=Europe/Berlin bun run start
```

Die Beispiele verwenden eine POSIX-Shell. In PowerShell entfernst du das Initialpasswort mit `Remove-Item Env:CREW_ADMIN_PASSWORD`. Starte für Entwicklungsänderungen nach der Schemaeinrichtung `bun run dev --host 127.0.0.1 --port 8080`.

Ein laufender Crew-Dienst meldet über `/ready` bei einem erreichbaren, noch leeren Datenbankschema und bei einer lückenlosen älteren Migrationshistorie HTTP 503 mit einem Migrationshinweis. Führe die Migration wie oben für deine Betriebsart beschrieben aus und prüfe anschließend auf HTTP 200. Bei lückenhafter oder neuerer Migrationshistorie, fehlender Versionsrelation in einer bestehenden Installation oder fehlenden Leserechten meldet der Endpunkt HTTP 500. Prüfe dann vor weiteren Schritten die konfigurierte Verbindung und den Datenbankbestand.

Beim ersten HTTP 500 und beim Wechsel der Fehlerkategorie schreibt Crew eine Meldung ins Betriebsprotokoll des Webprozesses. Wiederholungen derselben Kategorie bleiben stumm. Prüfe bei `datenbankabfrage` die Verbindung, den Suchpfad, die Fachrelationen und Leserechte. Prüfe bei `versionshistorie` die Versionsrelation und die gespeicherte Migrationsfolge. Prüfe bei `fachvertrag` die erwarteten Schlüssel und Nachforderungszustände. Bei aktueller Versionshistorie hat eine fehlgeschlagene Leseabfrage Vorrang vor einem gleichzeitig abweichenden Fachvertrag. Der nächste bestätigte HTTP 200 meldet die Wiederherstellung und beendet den Fehlerzustand. Ein HTTP 503 lässt den protokollierten Zustand bestehen. Die öffentliche GET-Antwort bleibt allgemein. HEAD enthält bei allen Zuständen keinen Antwortkörper.

Bei passendem Schema prüft `/ready` zusätzlich die Sitzungsrelation über beide Laufzeitverbindungen und die Rückmeldungsrelation über die Fachverbindung. Die Prüfung liest aus diesen Relationen keine Datensätze. PostgreSQL muss je Schicht und Person eine eindeutige Rückmeldung unmittelbar erzwingen können. Für Schema 11 prüft Crew auch den wirksamen unmittelbaren eindeutigen Schlüssel für `shifts.predecessor`. Fehlt einer der erforderlichen Schlüssel, meldet `/ready` einen Betriebsfehler. Dasselbe gilt, wenn die Datenbank bei aktueller Migrationshistorie die vorgesehenen Nachforderungszustände nicht exakt erzwingt. Führe nach einem Restore weiterhin die funktionale Abnahme für Anmeldung und Planung durch. [Sicherung und Wiederherstellung](sicherung.md)

## Desk-Projekt beim Anlegen eines Einsatzes übernehmen

Setze optional `CREW_DESK_ORIGIN` auf die HTTPS-Adresse deiner Desk-Installation ohne Pfad und `CREW_DESK_READ_TOKEN` auf einen Desk-Lesetoken. Unter Compose hinterlegst du beide Werte in der geschützten `.env`. Im nativen Betrieb setzt du sie in der geschützten Umgebung des Crew-Webdienstes. Der Lesetoken kann alle über die Desk-Lese-API freigegebenen Projekte lesen. Halte den Wert von Benutzeroberflächen, Protokollen und Versionsverwaltung fern.

Wenn der Desk-Abruf fehlt, prüfe das Startprotokoll des Crew-Webdienstes. Unter Compose zeigt `docker compose logs crew` das Protokoll an. Bei unvollständiger Konfiguration oder ungültiger Adresse nennt die Meldung „Crew-Desk-Konfiguration“ die zu korrigierende Einstellung ohne ihren Wert. Sind beide Einstellungen leer, bleibt der Abruf ohne Warnung deaktiviert. Crew bleibt für die manuelle Einsatzanlage verfügbar.

Übernimm eine Korrektur der Compose-`.env` mit `docker compose up -d crew`. Im nativen Betrieb starte den Webdienst mit der korrigierten Umgebung neu.

Kopiere in Desk die Adresse des geöffneten Projekts. Öffne in der Crew-Disposition **Einsatz anlegen** und wähle nach Eingabe der Adresse **Projekt aus Desk abrufen**. Prüfe den angezeigten Projektbezug, passe gegebenenfalls den Einsatznamen an und ergänze den Einsatzort. Beim Speichern bleiben Desk-Herkunft und freie Referenz getrennt. Lege Schichten anschließend in Crew an. Bei ausgefallenem Desk ist die manuelle Einsatzanlage weiterhin verfügbar.

### Desk-Projektbezug an einem bestehenden Einsatz ändern

Öffne in der Crew-Disposition am Einsatz **Desk-Projektbezug bearbeiten**. Dieser Einstieg ist verfügbar, wenn der Desk-Abruf eingerichtet ist oder bereits ein Bezug besteht. Zum Zuordnen oder Wechseln kopierst du die Projektadresse aus der eingerichteten Desk-Instanz und wählst **Projekt aus Desk abrufen**. Prüfe das neue Ziel in der Vorschau. Wenn bereits ein Bezug besteht, vergleiche Herkunft und Projektkennung. Mit **Bezug speichern** prüft Crew den Desk-Lesezugriff erneut. Ist das Projekt weiterhin verfügbar und sein Name unverändert, übernimmt Crew den Bezug und führt dich zum Einsatz zurück. Die freie Referenz und die Schichten bleiben erhalten.

Zum Entfernen der Verknüpfung wähle **Bezug lösen** und bestätige die Rückfrage. Das Lösen funktioniert auch bei ausgefallenem oder deaktiviertem Desk-Abruf. Wenn Crew zwischenzeitlich eine Änderung am Einsatz oder am Projektnamen meldet, öffne den aktuellen Projektbezug und wiederhole die Prüfung.

## Bestehende PostgreSQL-Installation aktualisieren

Halte den bisherigen Webdienst an und erstelle dann die letzte [Sicherung](sicherung.md). Unter Compose hält `docker compose stop crew` den Webdienst an. Setze vor dem Build `CREW_BUILD_COMMIT` auf die [Commit-ID des neuen Quellstands](quellpaket.md#paket-prüfen-und-installieren). Überschreibe dabei auch einen Wert aus der bisherigen Betriebsumgebung. Führe nach erfolgreicher Sicherung die Migration mit dem neuen Crew-Stand aus. Der Migrationsbefehl kann nach einem Fehler erneut ausgeführt werden. Im nativen Betrieb installierst du aus dem neuen Stand die Abhängigkeiten mit `bun install --frozen-lockfile` und erzeugst das Laufzeitartefakt mit `bun run build`. Führe dann `bun run migrate` mit der vorgesehenen PostgreSQL-Verbindung aus. Starte den Webdienst mit dem neu gebauten Artefakt nach erfolgreicher Migration.

```sh
docker compose build crew &&
docker compose run --rm crew bun run migrate &&
docker compose up -d crew
```

Die Migration auf Schema 2 erhält bestehende Bewerbungen, Rückmeldungen und Kontosperren. Nach dem Update müssen bereits geöffnete Formulare für Bewerbungsentscheidungen neu geladen werden.

Schema 3 ergänzt die Rücknahme offener Qualifikationsnachforderungen. Vorhandene Nachforderungen behalten ihren Zustand und starten mit Revision 1. Für einen Rückweg verwende den passenden älteren Crew-Stand mit der PostgreSQL-Sicherung vom Stand vor dem Update. [Sicherung und Wiederherstellung](sicherung.md)

Halte den Zugriff bis zur Abnahme geschlossen, etwa am Reverse-Proxy. Prüfe nach erfolgreicher Migration `/ready` am neuen Crew-Stand. Crew 0.1.1.0 meldet bei einer abweichenden Schemahistorie HTTP 503. Crew 0.1.0.0 prüft an diesem Endpunkt nur den Zugriff auf die Personaltabelle und kann nach der Migration auf Schema 5 noch HTTP 200 melden. Verwende beim Rückweg die Vorupdate-Sicherung mit dem dazugehörenden Crew-Stand und führe dessen Migration vor der Freigabe aus.

Schema 4 ergänzt die Kennung für neue Einsatzanlagen. Vorhandene Einsätze bleiben erhalten.

Lade eine vor dem Update geöffnete Dispo-Übersicht neu, bevor du einen Einsatz anlegst. Crew erkennt die erneute Übermittlung anhand des ursprünglichen Formularversuchs. Lade für einen bewusst identischen zweiten Einsatz die Dispo-Übersicht neu und öffne „Einsatz anlegen“.

Schema 5 ergänzt die Kennung für neue Schichtentwürfe. Vorhandene Schichten bleiben erhalten. Halte den Zugriff bis zur Abnahme einschließlich `/ready` geschlossen. Für den Rückweg auf Schema 4 gilt die verlinkte Wiederherstellung mit der Sicherung von vor dem Update. Lade eine vor dem Update geöffnete Dispo-Übersicht neu. Crew erkennt eine Wiederholung desselben gespeicherten Formularversuchs. Lade für einen bewusst identischen zweiten Entwurf die Dispo-Übersicht neu und öffne „Schicht hinzufügen“.

Schema 6 versieht vorhandene und neu importierte Einladungen mit eigenen Kennungen. Nach dem Update müssen Personal und Dispo zuvor geöffnete Formulare für Einladungsschichten neu laden. Prüfe nach `/ready` mit einer synthetischen Einladungsschicht die Einzelrücknahme und den erneuten Zugriff nach einer neuen Einladung. Verwende für den Rückweg den passenden Stand für Schema 5 und die Sicherung vor dem Update. Die Sicherung kann seitdem zurückgenommene Einladungen enthalten. Gleiche die aktuellen und gesicherten Einladungen auf einem getrennten Ziel ab. Halte den Zugriff geschlossen, bis nach der Sicherung erfolgte Rücknahmen übernommen und die betroffenen Schichtlinks geprüft sind. [Sicherung und Wiederherstellung](sicherung.md)

Schema 7 speichert persönliche Ablehnungen an der Einladung. Ältere und aus SQLite importierte Einladungen behalten ihren bisherigen Status. Prüfe mit einer synthetischen Schicht nach `/ready`, ob eine Ablehnung bei Personal und Dispo nach einem Neustart weiter sichtbar ist.

Beim Rückweg zu Schema 6 kann eine frühere Sicherung eine inzwischen abgelehnte Einladung wieder öffnen. Halte den Zugriff geschlossen und sichere den aktuellen Stand. Exportiere die betroffenen Profile mit der Schema-7-CLI aus dem aktuellen Schema-7-Bestand, bevor du auf Schema 6 umschaltest. Gleiche `invitations[].declined_at`, Schicht und Profil aus `profil.json` mit der getrennten Wiederanlaufkopie ab. Dort kann die Dispo eine wieder aufgetauchte unbeantwortete Einladung einzeln zurücknehmen. Prüfe die betroffenen Schichtlinks vor der Freigabe. Halte den Rückweg geschlossen, falls sich die Ablehnungen im alten Stand nicht zuverlässig berücksichtigen lassen. [Profilexport](personendaten.md#ein-profil-exportieren) · [Sicherung und Wiederherstellung](sicherung.md)

Schema 8 merkt bei neu gespeicherten Personalabsagen und Interessenrückzügen den bisherigen Antwortstatus. Eine identische Wiederholung kann dadurch den gespeicherten Vorgang bestätigen. Frühere Rückzüge und aus SQLite importierte Rückzüge behalten ihren Status. Bei erneuter Übermittlung für diese Altdaten zeigt Crew eine Konfliktmeldung mit einem Link zur aktuellen Rückmeldungsübersicht. Prüfe nach `/ready` mit synthetischen Konten einen neuen Rückzug, dessen Wiederholung und den Altbestand. Für einen Rückweg verwende den passenden Anwendungsstand und einen getrennten Restore der Vorupdate-Sicherung. Gleiche zwischenzeitliche Rücknahmen und Platzfreigaben mit der Dispo vor Freigabe ab. [Sicherung und Wiederherstellung](sicherung.md)

Schema 9 ergänzt den gespeicherten Desk-Projektbezug. Bestehende Einsätze behalten ihre bisherigen Referenzen. Halte beim Rückweg den Dienst geschlossen und verwende die zum Stand mit Schema 8 passende Vorupdate-Sicherung. Prüfe im Zuge des Wiederanlaufs die seit der Sicherung erfassten Einsätze und Projektzuordnungen. [Sicherung und Wiederherstellung](sicherung.md)

Schema 10 ergänzt den Aufgabenstatus „Ersatz erforderlich“. Vorhandene Nachforderungen behalten ihren Status. Fordere nach erfolgreichem `/ready` als Dispo einen Nachweis von einem aktiven synthetischen Poolmitglied an. Reiche als Personal einen gleichnamigen abgelaufenen Nachweis ein und markiere ihn als Dispo als geprüft. Beide Rollen sehen danach den offenen Ersatzbedarf. Prüfe an einer Aufgabe die Einreichung und Prüfung eines gültigen Ersatzes. Verwende für die Probe der Rücknahme eine zweite Aufgabe mit offenem Ersatzbedarf.

Für den Rückweg verwende den passenden Anwendungsstand und einen getrennten Restore der Vorupdate-Sicherung aus Schema 9. Schema 9 bildet den Status „Ersatz erforderlich“ nicht ab. Sichere vor der Umschaltung den Überblick über offene Ersatzfälle aus dem aktuellen Stand und gleiche seit der Sicherung erfasste oder bearbeitete Nachweise und Aufgaben mit der Dispo ab. [Sicherung und Wiederherstellung](sicherung.md)

Schema 11 ergänzt die Verbindung zwischen zurückgenommenen Schichten und ihren Nachfolgeterminen. Vorhandene Schichten und Rückmeldungen bleiben erhalten. Prüfe nach `/ready` mit einem synthetischen Einsatz, ob Crew Rücknahme und neuen Entwurf gemeinsam speichert. Sende dasselbe Bestätigungsformular in derselben Sitzung erneut und prüfe, ob sich derselbe Entwurf öffnet. Ein Personalprofil sieht den neuen Termin erst nach Veröffentlichung und bei entsprechender Berechtigung. Prüfe die Verknüpfung nach einem Neustart.

Für den Rückweg auf Schema 10 verwende einen getrennten Restore der Sicherung vor der Migration mit der dazu passenden Anwendung. Sichere vor der Umschaltung den aktuellen Bestand. In der Sicherung können inzwischen zurückgenommene Alttermine samt Belegung und Portalzugriff noch offen sein. Nachfolgetermine und Verknüpfungen, die erst nach der Sicherung entstanden, fehlen dort. Gleiche mit der Dispo auf der abgeschotteten Kopie beide Termine, Einteilungen, Einladungen und die tatsächlichen Portal-Links ab. Prüfe Pooltermine auch bei einem unveränderten Einladungsvergleich. Seit Schichtbeginn lässt sich eine Rücknahme in Schema 10 nicht mehr nachholen. Halte den Zugriff geschlossen, wenn sich die seit der Sicherung erfolgten Änderungen nicht vollständig und sicher berücksichtigen lassen. [Sicherung und Wiederherstellung](sicherung.md)

Schema 12 speichert neue Einteilungen und Platzfreigaben der Dispo mit Zeitpunkt. Vorhandene Einteilungen und Nachfolgetermine bleiben erhalten. Nach erfolgreichem `/ready` melde mit einem aktiven synthetischen Profil Interesse an einer offenen Schicht an. Teile das Profil ein und gib den Platz wieder frei. Öffne an der Schicht **Besetzungsentscheidungen** und prüfe beide Einträge. Prüfe an einer weiteren, bereits zurückgenommenen Schicht den vorhandenen Nachfolgelink.

Für den Rückweg sichere zuerst den Schema-12-Bestand und stelle die Vorupdate-Sicherung mit der passenden Schema-11-Anwendung getrennt wieder her. Die Entscheidungsverläufe stehen im Schema-12-Bestand zur Verfügung. Gleiche Einteilungen, Platzfreigaben, Terminwechsel und zwischenzeitliche Profilbereinigungen auf der abgeschotteten Kopie ab und berücksichtige sie vor einer Freigabe sicher. Seit Schichtbeginn lässt sich eine Platzfreigabe in Schema 11 nicht mehr nachholen. Halte den Zugriff geschlossen, wenn sich die Abweichungen nicht vollständig und sicher berücksichtigen lassen. [Profilexport](personendaten.md#ein-profil-exportieren) · [Profil bereinigen](personendaten.md#ein-profil-bereinigen) · [Sicherung und Wiederherstellung](sicherung.md)

Schema 13 ergänzt Ist-Zeiten pro bestätigter Einteilung. Öffne eine beendete Schicht mit zwei synthetischen Einteilungen im Dispo-Verlauf. Prüfe, dass ohne Eingabe „Keine Ist-Zeit erfasst“ erscheint. Speichere zwei verschiedene Zeitpaare und prüfe nach erneutem Abruf die Zuordnung sowie die unveränderten Sollzeiten und Pauschalen.

Für den Rückweg auf Schema 12 sperre den Zugriff und sichere den aktuellen Schema-13-Bestand. Stelle die Vorupdate-Sicherung getrennt mit der passenden Schema-12-Anwendung wieder her. Ist-Zeiten lassen sich ab Schema 13 in Crew speichern. Kläre mit der Dispo, wie seit dem Update erfasste und korrigierte Ist-Zeiten geschützt dokumentiert werden. Gleiche auch bereinigte Profile ab, bevor du den Zugang wieder freigibst. [Sicherung und Wiederherstellung](sicherung.md)

Schema 14 ergänzt nicht verfügbare Tage im Personalprofil. Die vorhandene typische Verfügbarkeit bleibt erhalten. Nach erfolgreichem `/ready` speichere mit einem synthetischen Personalprofil einen Kalendertag ab heute und melde Interesse an einer bevorstehenden Schicht an, die in diesen Tag hineinreicht. Die Dispo sieht den Hinweis in der Crew-Zeitzone und kann die Person weiterhin einteilen. Lösche den Tag mit demselben Profil und prüfe, ob der Hinweis verschwindet. Die Bereitschaftsprüfung prüft auch den unmittelbar wirksamen eindeutigen Schlüssel für Profil und Tag sowie den validierten Fremdschlüssel mit Löschweitergabe (`ON DELETE CASCADE`).

Für den Rückweg auf Schema 13 sperre den Zugriff und sichere den aktuellen Schema-14-Bestand getrennt. Stelle die Vorupdate-Sicherung auf einem getrennten Ziel mit der passenden Schema-13-Anwendung wieder her. Kläre vor Freigabe mit der Dispo, wie die seit dem Update erfassten und entfernten Tage geschützt berücksichtigt werden. [Sicherung und Wiederherstellung](sicherung.md)

Schema 15 ergänzt die optionale PDF-Pflicht für Nachforderungen. Vorhandene Nachforderungen bleiben ohne PDF-Pflicht. Wähle nach erfolgreichem `/ready` in der Dispo für ein synthetisches Poolprofil **PDF erforderlich**. Sende die Einreichung im Personalportal ohne Datei ab. Der Feldfehler erscheint und die Aufgabe bleibt auf **Nachweis angefordert**. Nach dem Absenden mit einer gültigen PDF wechselt sie auf **In Prüfung**.

Für den Rückweg sperre den Zugriff und sichere den aktuellen Bestand getrennt. Stelle auf einem getrennten Ziel die Vorupdate-Sicherung mit dem dazugehörenden älteren Crew-Stand wieder her. Nach einem Update von Schema 14 gehört dazu der gesicherte Schema-14-Stand. Bei einem direkten Update von Crew 0.1.3.0 gehört dazu der gesicherte Schema-10-Stand. Ältere Stände kennen die PDF-Pflicht nicht. Gleiche mit der Dispo vor der Freigabe ab, welche Nachforderungen und Dateien sich seit der Sicherung geändert haben. Verwende für einen Einladungsvergleich mit der Schema-15-Quelle das Werkzeug aus einem Schema-15-Stand. [Sicherung und Wiederherstellung](sicherung.md)

Schema 16 speichert den bisherigen Einsatznamen bei bereits begonnenen oder zurückgenommenen Schichten, sobald die Dispo die Einsatzangaben korrigiert. Ältere Schichten zeigen bis zur ersten Korrektur den bisherigen Einsatznamen. Prüfe nach der Migration mit synthetischen Schichten die Einsatzüberschrift in der Dispo, den Schichtverlauf und den Profilexport nach einer Namensänderung.

Für den Rückweg sperre den Zugriff und sichere den aktuellen Bestand getrennt. Stelle die Vorupdate-Sicherung mit dem dazugehörenden älteren Crew-Stand auf einem getrennten Ziel wieder her. Berücksichtige beim Abgleich mit der Dispo, welche Einsatznamen seit der Sicherung korrigiert wurden und welche früheren Namen im aktuellen Schichtverlauf stehen. Verwende für einen Einladungsvergleich mit der Schema-16-Quelle das Werkzeug aus einem Schema-16-Stand. [Sicherung und Wiederherstellung](sicherung.md)

Schema 17 ergänzt interne Anzeigenentwürfe je Schicht. Die Bereitschaftsprüfung verlangt einen unmittelbar wirksamen eindeutigen Schlüssel für den Entwurf je Schicht. Nach erfolgreichem `/ready` öffne in der Dispo eine synthetische künftige Schicht mit freiem Platz. Speichere einen Anzeigenentwurf und prüfe beim erneuten Öffnen die öffentlichen Angaben, den Termin und die freien Plätze. Nach der Besetzung des letzten Platzes muss dieselbe Vorschau lesbar bleiben und der Entwurf als ungeeignet gekennzeichnet sein.

Für den Rückweg stoppe den Webdienst und halte den Zugang geschlossen. Sichere den aktuellen Bestand getrennt und stelle die Vorupdate-Sicherung mit dem passenden älteren Crew-Stand auf einem getrennten Ziel wieder her. Der ältere Stand kann Anzeigenentwürfe aus Schema 17 nicht anzeigen oder übernehmen. Stelle den Schema-17-Dump zum Abgleich auf einem abgeschotteten Ziel mit dem passenden Crew-Stand wieder her. Gleiche die Entwürfe mit der Dispo ab, bevor du den Zugang wieder freigibst. [Sicherung und Wiederherstellung](sicherung.md)

Schema 18 ergänzt freigegebene Anzeigenfassungen je Schicht und Kanal. Die Bereitschaftsprüfung prüft auch den unmittelbar wirksamen eindeutigen Schlüssel für den jeweiligen Bestätigungsvorgang. Öffne nach erfolgreichem `/ready` einen synthetischen Entwurf. Trage unter **Kanal für die Weitergabe** einen Testkanal ein, öffne **Freigabe prüfen** und bestätige mit **Fassung freigeben**. Ändere danach einen öffentlichen Text und öffne den Entwurf erneut. Die bisherige Freigabe muss mit ihren ursprünglichen Angaben lesbar und als überholt gekennzeichnet sein.

Für den Rückweg stoppe den Webdienst und halte den Zugang geschlossen. Sichere den Schema-18-Bestand getrennt und stelle die Vorupdate-Sicherung mit dem passenden älteren Crew-Stand auf einem getrennten Ziel wieder her. Nutze zum Abgleich späterer Freigaben einen abgeschotteten Wiederanlauf des gesicherten Schema-18-Stands. Prüfe dabei die synthetische Freigabe mit Kanal, Zeitpunkt und Originalinhalt. Der ältere Stand kann diese Freigaben nicht anzeigen. [Sicherung und Wiederherstellung](sicherung.md)

Schema 19 speichert manuell erfasste Portalvorgänge zu bestehenden Freigaben. Öffne nach erfolgreichem `/ready` unter **Freigaben zur Weitergabe** die tatsächlich übertragene Fassung eines fiktiven Kanals. Fülle **Externe Anzeigenreferenz** aus und wähle **Übermittlung vermerken**. Prüfe anschließend im Bereich **Portalstatus**, dass sich die Sichtbarkeit oder Schließung nach dem Abgleich mit dem Portal bestätigen lässt. Bei zurückgenommener, begonnener oder voller Schicht muss der noch offene Vorgang als **Schließung ausstehend** erscheinen. Stelle für den Rückweg die Vorupdate-Sicherung mit Schema 18 getrennt wieder her. Gleiche seit der Sicherung erfasste Vorgänge, bestätigte Status und ausstehende Schließungen vor dem Wiederanlauf mit der Dispo ab. [Sicherung und Wiederherstellung](sicherung.md)

Schema 20 speichert die öffentlichen Anzeigenlinks getrennt von internen Freigaben. Prüfe nach erfolgreichem `/ready` eine synthetische Freigabe und stelle den **Öffentlichen Crew-Link** ausdrücklich bereit. Öffne ihn in einem zweiten Browser ohne Anmeldung. Die Ansicht benötigt JavaScript, damit der Browser nach der Rücknavigation keine veralteten Anzeigeninhalte zeigt. Ziehe den Link in der Dispo zurück und prüfe, dass die alte Adresse als geschlossen erscheint. Stelle für einen Rückweg die Vorupdate-Sicherung mit Schema 19 getrennt wieder her. Gleiche die seit dem Update bereitgestellten Links vor der Umschaltung mit der Dispo und dem Portalstatus ab. [Sicherung und Wiederherstellung](sicherung.md)

Schema 21 vergibt Kalenderkennungen für vorhandene und neu angelegte Schichten. `/ready` prüft, dass PostgreSQL eindeutige Kalenderkennungen unmittelbar erzwingt. Lade nach dem Update mit einem synthetischen Poolprofil eine bestätigte Schicht als Kalenderdatei herunter und prüfe Termin und Einsatzort. Bei einer Wiederherstellung aus einer Sicherung mit Schema 21 bleibt die Kennung erhalten. Für einen Rückweg auf Schema 20 benötigst du die Vorupdate-Sicherung. [Sicherung und Wiederherstellung](sicherung.md)

### Wechsel zwischen 0.1.2.0 und 0.1.3.0

Ermittle beim bisherigen Dienst mit `docker compose ls` die Compose-Projektkennung. Verwende dieselbe Kennung beim neuen Quellstand mit `-p`. Übernimm die bisherige Betriebsumgebung einschließlich `.env` oder `--env-file`, gegebenenfalls vorhandene Compose-Ergänzungen und dasselbe PostgreSQL-Volume. Der Standard-Projektname kann sich beim Entpacken in ein neues Verzeichnis ändern.

Stoppe und sichere den bisherigen Dienst wie oben beschrieben. Führe Build, Migration und Start aus dem entpackten Quellstand mit der bisherigen Projektkennung aus. Hinter der Zugriffssperre prüfst du `/ready`, die Anmeldung und einen bekannten Einsatz im vorhandenen Bestand.

Beide Versionen verwenden PostgreSQL-Schema 10. Für die Rückkehr auf 0.1.2.0 stoppe den Webdienst und sichere den aktuellen Stand. Baue das Image erneut aus dem geprüften Quellstand von 0.1.2.0 und starte es mit derselben Betriebsumgebung und Datenbank. Bei Compose erzwingt `up --build -d crew` den Build vor dem Start. So bleiben Einträge seit dem Update erhalten. Wenn die Datenbank selbst beschädigt ist, verwende den [getrennten Wiederanlauf aus einer Sicherung](sicherung.md#wiederherstellung-auf-einem-getrennten-ziel). Prüfe vor der Freigabe erneut Bereitschaft, Anmeldung, Bestand und die angezeigte Version 0.1.2.0.

### Wechsel von 0.1.3.0 auf 0.2.0.0

Crew 0.1.3.0 verwendet PostgreSQL-Schema 10. Das Update auf 0.2.0.0 führt die Migrationen bis Schema 14 aus. Verwende für neuere Quellstände die Migrations- und Rückweghinweise zum jeweiligen Schema weiter oben. Stoppe vor der Vorupdate-Sicherung den Webdienst und halte den externen Zugang geschlossen. Sichere auch die verwendeten Compose-Dateien, die geschützte Betriebsumgebung und den bisherigen Quellstand. Verwende für das Update dieselbe Compose-Projektkennung und das vorhandene PostgreSQL-Volume.

Führe Build, Migration und Start wie oben mit dem neuen Quellstand aus. Wenn dein geprüftes Release ein OCI-Image enthält, verwende stattdessen den [Updateablauf für OCI](oci.md#update-und-rückweg). Prüfe `/ready`, die Anmeldung beider Rollen, eine vorhandene Einteilung und ihren persönlichen Schichtlink sowie einen vorhandenen PDF-Nachweis. Gleiche in der Versionsansicht die angezeigte Crew-Version und den vollständigen Git-Commit mit dem neuen Quellpaket oder OCI-Kandidaten ab. Prüfe schon vor dem Betriebsupdate die Migration und die neuen Abläufe für Nachfolgetermine, Besetzungsentscheidungen, Ist-Zeiten und nicht verfügbare Tage in einem getrennten Prüfprojekt mit eigenem PostgreSQL-Volume und synthetischen Daten.

Für den Rückweg sperre den Zugriff und sichere zuerst den aktuellen Stand. Stelle dann die Vorupdate-Sicherung mit Schema 10 [auf einem getrennten Ziel](sicherung.md#wiederherstellung-auf-einem-getrennten-ziel) wieder her. Verwende dort Crew 0.1.3.0 für Build, Migration und Sitzungswiderruf. Prüfe Bereitschaft, Anmeldung und die angezeigte Version. Verwende das auf Schema 14 migrierte Volume weiterhin nur mit dem dazu passenden Anwendungsstand.

Gleiche vor einer Freigabe mit der Dispo die Einladungen, Einteilungen, Platzanzahlen, Terminwechsel, Nachweiskorrekturen und Profilbereinigungen seit der Sicherung ab. Verwende für den [Vergleich der Einladungen](sicherung.md#einladungen-vor-der-freigabe-vergleichen) den Befehlsstand aus Crew 0.2.0.0 mit Leserechten auf beiden Beständen, bevor du die abgeschottete Wiederanlaufkopie fachlich änderst. Sichere zwischenzeitliche Ist-Zeiten und nicht verfügbare Tage geschützt. Crew 0.1.3.0 hat für diese Angaben keinen Erfassungsweg. Prüfe die betroffenen persönlichen Schichtlinks und PDF-Nachweise auf der abgeschotteten Kopie. Halte den Zugang geschlossen, falls Änderungen seit der Sicherung nicht sicher berücksichtigt werden können.

## Schicht in den Kalender übernehmen

Unter **Als Nächstes** findest du bei deiner bestätigten Schicht **Kalenderdatei herunterladen**. Öffne die `.ics`-Datei in deinem Kalender, um die Schicht einmalig zu übernehmen. Der Download ist verfügbar, solange du eingeteilt bist und die Schicht noch läuft oder bevorsteht. Schau bei späteren Änderungen in Crew nach und übertrage sie selbst in deinen Kalender.

## Zugang sperren oder wiederherstellen

Personal und Dispo wählen unten in der Navigation bei ihrem Kontonamen **Passwort ändern**. Öffne auf dem Smartphone zuerst **Menü**. Gib das bisherige Passwort ein und bestätige das neue Passwort. Es muss sich vom bisherigen unterscheiden und 12 bis 128 Zeichen ohne Zeilenumbruch enthalten. Anschließend meldet Crew alle bisherigen Sitzungen dieses Kontos ab. Melde dich mit dem neuen Passwort wieder an.

Die Dispo öffnet das Profil eines aktiven Poolmitglieds und kann den Zugang dort sperren oder wieder freigeben. Eine Sperre beendet bestehende Sitzungen. Bevorstehende bestätigte Schichten bleiben reserviert und zeigen der Dispo den Prüfbedarf. Bei bevorstehenden Schichten zeigt die Liste **Eingeladen** den Hinweis **Zugang gesperrt** neben dem Antwortstand. Über **Personalprofil öffnen** gelangt die Dispo zum betroffenen Profil. Die Einladung bleibt bestehen. Nach der Wiederfreigabe meldet sich die Person neu an.

Betreiber mit Zugriff auf Crew und dessen Datenbank können ein verlorenes Passwort ersetzen. Setze `CREW_ADMIN_PASSWORD` für den Befehl auf ein Passwort, das sich vom bisherigen unterscheidet, und entferne die Variable anschließend aus der Shell.

```sh
docker compose run --rm -e CREW_ADMIN_PASSWORD crew bun run admin reset-password personal@example.test
unset CREW_ADMIN_PASSWORD
```

Bei nativer Installation verwende dieselbe PostgreSQL-Verbindung wie der Webdienst und führe `bun run admin reset-password personal@example.test` aus. Ein Passwortwechsel beendet die bestehenden Sitzungen. Wirksame Kontosperren bleiben bestehen.

Für bestehende SQLite-Installationen gibt es einen Import mit Erhalt der Konten und Nachweise. [Wechsel von SQLite zu PostgreSQL](migration.md)

## Adresse und Zeitzone

Die Beispiele binden den Host-Port an `127.0.0.1:8080`. Setze `PORT` beim nativen Start oder `CREW_PORT` für Compose, wenn ein anderer Host-Port benötigt wird. Setze auch `CREW_ORIGIN` auf die im Browser verwendete Adresse. HTTP ist ausschließlich für die lokale Loopback-Adresse vorgesehen. Eine externe Adresse braucht HTTPS. In Compose kannst du die Werte in der Shell oder einer lokalen `.env` konfigurieren.

`TZ` legt die Zeitzone für alle Schichten auf dieser Instanz fest. Das Compose-Setup verwendet standardmäßig `Europe/Berlin`. Die Dispo erfasst lokale Uhrzeiten, Crew speichert Schichtgrenzen in UTC. Kommt eine Ortszeit bei einer Zeitumstellung doppelt vor, wählt die Dispo nach dem ersten Absenden das gewünschte Vorkommen für Beginn oder Ende anhand des UTC-Offsets aus. Die Schichtübersicht zeigt den Offset bei solchen Uhrzeiten an. Übersprungene Ortszeiten sind ungültig.

Betreibe Crew mit genau einer Anwendungsinstanz. Schütze Datenbank und Sicherungen durch passende Zugriffsrechte. [Sicherung und Wiederanlauf](sicherung.md) · [Personendaten exportieren und bereinigen](personendaten.md)

## HTTPS hinter einem Reverse-Proxy

Beende TLS am Reverse-Proxy und setze `CREW_ORIGIN` auf seine HTTPS-Origin. Crew erstellt dafür sichere Sitzungscookies. Halte den HTTP-Upstream nur für den Proxy erreichbar und leite Browser auf HTTPS um. Setze `CREW_TRUSTED_PROXY` nur auf die einzelne IP-Adresse, mit der sich der unmittelbar vorgeschaltete Proxy bei Crew meldet. Bei nativer Installation mit einem Proxy auf demselben Host kann das `127.0.0.1` sein. In Compose kann sich die intern sichtbare Adresse von der Hostadresse unterscheiden.

Vertraue einer Loopback- oder Gateway-IP nur, wenn alle über diese IP sichtbaren Zugriffe durch den Proxy kontrolliert werden. Sonst lasse die Einstellung leer. Nach einer Konfigurationsänderung übernimmt `docker compose up -d` die geänderten Werte in einen neu erstellten Container. Bei nativer Installation starte den Prozess mit den neuen Werten neu.

Der vertrauenswürdige Proxy überschreibt `X-Forwarded-For` mit genau der Client-IP. Ein Nginx-Abschnitt für einen nativen Crew-Dienst auf demselben Rechner kann so aussehen:

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
}
```

Die Anmeldebegrenzung zählt Versuche getrennt pro Client-IP und pro Konto. Ohne konfigurierten vertrauenswürdigen Proxy oder bei einem ungültigen weitergeleiteten Wert verwendet Crew die direkt verbundene IP. Direkte Verbindungen aus dem öffentlichen Netz gehören nicht an den HTTP-Upstream.

## Kontowechsel und Erstanmeldung

Beim Kontowechsel speichert Crew die neue Sitzung und beendet die bisherige in derselben PostgreSQL-Transaktion. Von zwei gleichzeitig gestarteten Wechseln aus derselben gültigen Sitzung kann nur einer diese Sitzung ersetzen. Zeigt Crew den Hinweis, dass die bisherige Sitzung beendet wurde, öffne Crew erneut und prüfe das angezeigte Konto. Falls Crew das Anmeldeformular zeigt, kannst du dich von dort anmelden.

Falls die automatische Erstanmeldung fehlschlägt, bleibt die Bewerbung gespeichert. Melde dich mit der E-Mail-Adresse und dem Passwort deiner Bewerbung an.

## Selbstregistrierung pausieren

Mit `CREW_REGISTRATION=paused` nimmt Crew keine neuen Selbstregistrierungen an. Übernimm die Änderung mit `docker compose up -d` oder starte den nativen Prozess mit dem neuen Wert. Bestehende Konten können sich weiter anmelden. Setze den Wert auf `open` und übernimm die Änderung auf demselben Weg, um den Bewerberzugang wieder zu öffnen.

`bun test test/proxy.test.ts` prüft den synthetischen HTTPS-Proxy, die abgeschaltete Registrierung und die Anmeldebegrenzung auf einem lokalen Prüfstand. Die Probe benötigt OpenSSL, einen gebauten Crew-Stand und die PostgreSQL-Testverbindung `CREW_TEST_DATABASE_URL`. Unter Windows kann `CREW_OPENSSL` auf dessen ausführbare Datei zeigen.

## Crew als App installieren

Öffne deine Crew-Instanz über HTTPS. Lokal funktioniert die Prüfung auch über `localhost` oder `127.0.0.1`. Nutze einen Browser mit Web-App-Installation.

- **Chrome und Edge am Desktop:** Wähle das Installationssymbol in der Adressleiste oder den Eintrag für die App-Installation im Browsermenü.
- **Chrome auf Android.** Öffne das Dreipunkt-Menü, wähle **Installieren und Verknüpfung erstellen** und dann **Installieren**. Je nach Chrome-Version ist der Einstieg als **Zum Startbildschirm hinzufügen** beschriftet. [Chrome-Hilfe](https://support.google.com/chrome/answer/9658361?co=GENIE.Platform%3DAndroid&hl=de-DE)
- **Safari auf iPhone und iPad.** Öffne das Teilen-Menü und wähle **Zum Home-Bildschirm**. Aktiviere **Als Web-App öffnen**, wenn Safari die Option anbietet, und bestätige mit **Hinzufügen**. [Apple-Anleitung](https://support.apple.com/de-de/guide/iphone/iphea86e5236/ios)

Crew öffnet sich im eigenen Fenster oder vom Startbildschirm. Anmeldung, Schichten, Nachweise und Formularübermittlungen brauchen eine Verbindung zu deiner Instanz. Wenn Crew vorher online geöffnet wurde und der Service Worker aktiv ist, zeigt die App beim nächsten Öffnen ohne Verbindung einen Hinweis. Crew speichert keine Inhalte im Offline-Cache und führt keine offline abgeschickten Änderungen nachträglich aus.
