# Sicherung und Wiederanlauf

Sichere PostgreSQL regelmäßig mit `pg_dump`. Ein logischer Dump ist auch im laufenden Betrieb konsistent. Halte bei einer geplanten Umstellung den Webdienst vor der letzten Sicherung an, damit später keine Änderungen fehlen. Der Dump enthält Personaldaten, Passwort-Hashes, Sitzungen und PDF-Nachweise. Beschränke den Zugriff und verwahre den stabilen Sitzungsschlüssel separat in der Betriebsumgebung.

## Sicherung unter Docker Compose

Die Befehle laufen im Projekt der vorhandenen Installation. Ergänze `-p`, wenn du einen eigenen Projektnamen verwendest. Eine POSIX-Shell mit `umask 077` legt neue Sicherungsdateien nur für deinen Benutzer lesbar an.

```sh
backup="/geschuetzt/crew-sicherung-$(date -u +%Y%m%dT%H%M%SZ).sql"
(
  umask 077
  set -C
  docker compose exec -T postgres pg_dump -U crew -d crew --no-owner --no-acl > "$backup" &&
  sha256sum "$backup" > "$backup.sha256"
)
```

Prüfe, dass der Dump erfolgreich erstellt wurde. Bei nativer Installation verwende die zur Serverversion passenden PostgreSQL-Clientwerkzeuge und die Verbindungsdaten der vorgesehenen Quelldatenbank.

## Wiederherstellung auf einem getrennten Ziel

Wähle eine erfolgreich erstellte Sicherungsdatei aus und prüfe die zugehörige SHA-256-Summe. Lege für das Ziel ein leeres PostgreSQL-Volume, passende Zugangsdaten und einen separaten Host-Port fest. Die Beispiele verwenden den Projektnamen `crew-restore`. Halte den Dienst bis nach der Abnahme für andere Nutzer unerreichbar.

Ein früherer Dump kann öffentliche Anzeigenlinks im Stand vor ihrer Schließung enthalten. Schließe ab Schema 20 alle übernommenen offenen Links nach der Migration auf der isolierten Zieldatenbank und vor dem Webstart.

```sh
backup=/geschuetzt/crew-sicherung-20260101T120000Z.sql
sha256sum --check "$backup.sha256" &&
docker compose -p crew-restore build crew &&
docker compose -p crew-restore up -d --wait postgres &&
docker compose -p crew-restore exec -T postgres psql -X -U crew -d crew \
  --single-transaction -v ON_ERROR_STOP=1 < "$backup" &&
docker compose -p crew-restore run --rm -T --no-deps crew bun run migrate
```

Schließe bei einem Wiederanlauf mit Schema 20 oder neuer die übernommenen öffentlichen Anzeigenlinks.

```sh
docker compose -p crew-restore exec -T postgres psql -X -U crew -d crew \
  -v ON_ERROR_STOP=1 -c "UPDATE public_advertisements SET closed_at=clock_timestamp(), closure='withdrawn' WHERE closed_at IS NULL"
```

Setze mit dem Sitzungswiderruf und Webstart fort, sobald die vorherigen Schritte für die verwendete Schemaversion erfolgreich sind. Prüfe nach dem Start auf dem weiterhin abgeschotteten Ziel einen bekannten übernommenen Link ohne Konto. Crew zeigt die Anzeige als geschlossen und gibt ihren früheren Inhalt nicht aus.

```sh
docker compose -p crew-restore run --rm -T --no-deps crew bun run admin invalidate-sessions &&
docker compose -p crew-restore up -d crew
```

Für einen nativen Restore verwende `psql` mit denselben Optionen und der Verbindungsadresse der leeren Zieldatenbank. Führe `bun run migrate` mit dem Crew-Stand des neuen Webdienstes aus, damit auch ältere PostgreSQL-Dumps das passende Schema erhalten. Führe bei Schema 20 oder neuer nach der Migration auch das gezeigte Schließen der öffentlichen Links auf der isolierten Zielinstanz aus. Beende alle aus dem Dump übernommenen Sitzungen mit `bun run admin invalidate-sessions`, bevor der Webdienst erreichbar wird. Prüfe die Anmeldung, Planung und stichprobenartig PDF-Nachweise. Prüfe auf dem abgeschotteten Ziel auch gespeicherte nicht verfügbare Tage und den Hinweis an bevorstehenden Schichten, sofern der Dump solche Daten enthält. Führe zwischen Sicherung und Wiederanlauf erfolgte Profilbereinigungen erneut aus. [Profilbereinigung](personendaten.md)

Prüfe vor der Freigabe `/ready`. Die lesende Prüfung kontrolliert unter anderem, ob PostgreSQL Einladungen über das Paar aus Schicht und Person unmittelbar und für alle Zeilen eindeutig hält. Fehlt diese Zuordnung, antwortet der Endpunkt trotz vollständiger Versionshistorie mit HTTP 500. Zur Abnahme gehören weiterhin die Anmeldung und ein praktischer Planungstest.

`bun scripts/check-restore.ts` erzeugt in der CI und lokal synthetische Daten in getrennten Compose-Projekten. Die Probe prüft einen beschädigten Dump, den Wiederanlauf und den Sitzungswiderruf. Eine nach der Sicherung erfolgte Einzelrücknahme wird im Test auf dem abgeschotteten Wiederanlaufziel über die Dispo wiederholt. Die Probe prüft den persönlichen Schichtlink auf der Quelle, auf dem behandelten Ziel und auf einer unveränderten Vergleichskopie. Eine zweite Einladung und ein fremdes Konto dienen als Gegenprobe. Die Probe prüft außerdem einen gespeicherten Anzeigenentwurf, die gespeicherte Tagesliste und die Trennung von zwei synthetischen Personalprofilen. Die Probe entfernt danach die Container und Volumes der Prüfprojekte.

Eine zweite synthetische Probe spielt eine nach der Sicherung gespeicherte persönliche Ablehnung auf dem Prüfziel ein. Der Abgleich erhält den Zeitpunkt und gilt nur für den passenden Einladungsversuch. Personalportal, Dispo und Profilexport zeigen die Ablehnung. Eine Wiederholung, ein abweichender Einladungsversuch und eine fehlende Einladung verändern den jeweiligen Prüfbestand nicht.

Für die Rückkehr zu einem älteren PostgreSQL-Stand stelle die Sicherung von vor dem Update in einer separaten Datenbank wieder her. Sichere bei Schreibzugriffen nach der Vorupdate-Sicherung zuerst auch den aktuellen Stand. Kläre vor der Umschaltung, wie die späteren Änderungen übernommen werden. Verwende zum Wiederanlauf den Anwendungscode, der zur Vorupdate-Sicherung gehört, auch für den Image-Build, die Migration und den Sitzungswiderruf. Das Zurücksetzen des Anwendungscodes allein rollt das Datenbankschema nicht zurück.

Für die Rückkehr zum letzten SQLite-Stand benötigst du dessen Anwendung sowie eine separate Kopie der Vorupdate-Sicherung. [Wechsel von SQLite zu PostgreSQL](migration.md#freigabe-und-rückweg)

## Rückweg von 0.1.2.0 auf 0.1.1.0

Stoppe bei Schreibzugriffen seit der Vorupdate-Sicherung zuerst den aktuellen Webdienst und sichere den aktuellen Betrieb getrennt. Stelle die Vorupdate-Sicherung mit Schema 5 auf einem eigenen PostgreSQL-Ziel wieder her. Baue Crew 0.1.1.0 aus dem veröffentlichten Quellstand, führe mit diesem Stand die Migration und den Sitzungswiderruf aus und prüfe `/ready`, Anmeldung, Planung und Nachweise auf der abgeschotteten Kopie.

Gleiche zwischenzeitliche Änderungen vor der Freigabe mit der Dispo ab. Dazu zählen zurückgenommene und persönlich abgelehnte Einladungen, erneute Einladungen, geänderte Einteilungen und gespeicherter Ersatzbedarf für Nachweise. Crew 0.1.1.0 kann persönliche Ablehnungen und den Status „Ersatz erforderlich“ nicht darstellen. Der automatische Einladungsvergleich unterstützt Schema 5 als Wiederanlaufziel nicht. Prüfe die betroffenen Schichten und Aufgaben daher anhand beider getrennten Bestände und halte die Kopie geschlossen, wenn sich die fachlichen Änderungen nicht sicher berücksichtigen lassen.

## Einladungen vor der Freigabe vergleichen

Der Vergleich unterstützt Quellen mit Schema 7 bis 20. Verwende für eine Schema-20-Quelle den Einladungsvergleich aus dem passenden Schema-20-Quellstand. Die getrennte Kopie kann bei Schema 6 beginnen und höchstens den Schemastand der Quelle haben. Prüfe anhand der Sicherungs- und Wiederanlaufdaten, dass die Kopie aus einer Sicherung der Quelle ab Schema 6 mit bereits vergebenen Einladungskennungen wiederhergestellt wurde. Halte den Zugriff auf das Ziel geschlossen und die Fachbestände während des Vergleichs stabil. Die Kopie kann innerhalb der unterstützten Versionen migriert werden. Der Sitzungswiderruf ist ebenfalls möglich. Wenn dort Einladungen, Profile oder Schichten fachlich geändert wurden, verwende für den Vergleich eine frische Kopie. Zwei getrennte Migrationen aus Schema 5 vergeben verschiedene Einladungskennungen. Verwende solche Bestände und getrennte Neuanlagen nicht für diesen Vergleich.

Setze `CREW_COMPARE_SOURCE_DATABASE_URL` und `CREW_COMPARE_TARGET_DATABASE_URL` in der geschützten Umgebung des Prüfprozesses. Gib jeweils einen PostgreSQL-URL mit Host, Port und Datenbanknamen an. Verwende getrennte Lesekonten mit Zugriff auf Versionsfolge und Einladungen. Die Quelle benötigt zusätzlich Lesezugriff auf die Profil-IDs. Bei getrennten Compose-Netzen müssen beide Datenbanken vom Prüfprozess aus erreichbar sein.

```sh
(
  umask 077
  set -C
  bun run compare-invitations --gemeinsamen-dump-bestaetigen > /geschuetzt/einladungsvergleich.json
)
```

Bestätige die Herkunft mit der Option erst nach der beschriebenen Prüfung. Der Befehl erzeugt einen JSON-Bericht mit der Anzahl übereinstimmender Einladungen und den abweichenden internen Schicht- und Profil-IDs mit Status. Bewahre ihn geschützt auf. Bei einem Fehler endet der Befehl mit einem Fehlerstatus und einer Meldung in der Fehlerausgabe. Die umgeleitete Berichtsdatei kann dann leer sein.

Die Dispo prüft Abweichungen vor der Freigabe an der geschützten Wiederanlaufkopie. Prüfe entfernte und zwischenzeitlich erneuerte Einladungen, nicht übernommene Ablehnungen sowie fehlende Profile getrennt. Schema 6 kann eine persönliche Ablehnung nicht speichern. Berücksichtige diesen Fall mit dem dokumentierten [Rückweg auf Schema 6](installation.md#bestehende-postgresql-installation-aktualisieren).
