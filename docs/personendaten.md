# Poolprofile exportieren und bereinigen

Die Betreiber-CLI benötigt Zugriff auf den Crew-Datenbestand. Stelle bei einer nativen Installation sicher, dass `DATABASE_URL` auf die vorgesehene PostgreSQL-Datenbank zeigt. Verwende dieselbe Crew-Version wie der Dienst und prüfe die Zieladresse vor der Ausführung. Die Beispiele verwenden synthetische Adressen.

## Ein Profil exportieren

Einladungen, Rückmeldungen und Besetzungsentscheidungen verwenden in `event_title` den zur jeweiligen Schicht angezeigten Einsatznamen. Aufgezeichnete Einteilungen und Platzfreigaben des Profils stehen in `placement_decisions` in `profil.json`. Jeder Eintrag enthält die betroffene Schicht, die Entscheidung und den Zeitpunkt. Erfasste Ist-Zeiten stehen in `responses` als `actual_started` und `actual_ended` bei der zugehörigen Einteilung. Beide Werte sind `null`, solange die Dispo keine Ist-Zeit erfasst hat.

Crew kann während des Exports weiterlaufen. Die CLI liest Profil und Nachweise aus demselben PostgreSQL-Datenstand beim ersten Lesen und beendet die Lesetransaktion vor der Dateiausgabe. Wähle einen neuen Ordner innerhalb eines geschützten, bereits vorhandenen Verzeichnisses. Begrenze den Zugriff auf das übergeordnete Verzeichnis per Dateisystemberechtigung. Der Export enthält ein lesbares JSON-Profil und vorhandene PDF-Nachweise. Unter `unavailable_days` stehen die im Profil gespeicherten nicht verfügbaren Tage. Ein Eintrag in `qualification_requests` enthält `pdf_required` mit der gespeicherten Einstellung für die PDF-Pflicht.

```sh
bun run people export mira@example.test /geschuetzt/crew-export/mira
```

Bei Compose verwende ein zusätzliches Bind-Mount auf ein geschütztes Verzeichnis des Hosts. Das Dienstkonto aus dem Container muss dort schreiben können. Verwende dieselbe Compose-Projektkennung, Compose-Datei und Betriebsumgebung wie beim Dienst. Bei der OCI-Installation gehört dazu `-f compose.release.yaml`.

```sh
docker compose run --rm --no-deps -v /geschuetzt/crew-export:/export crew bun run people export mira@example.test /export/mira
```

Crew schreibt zuerst in einen geschützten Zwischenordner im selben übergeordneten Verzeichnis. Sobald `profil.json` und alle Nachweise vollständig geschrieben sind, erscheint der Export unter dem gewünschten Zielnamen. Ein vorhandenes Ziel bleibt erhalten. System und Dateisystem müssen ein Umbenennen ohne Überschreiben unterstützen. Die CLI verwendet dafür native Funktionen unter Windows und macOS sowie `renameat2` unter Linux auf x64 und arm64. Praktisch geprüft wurde die Bereitstellung auf x64 unter Windows und Linux. Verwende bei einem Bereitstellungsfehler einen lokalen Zielpfad mit passenden Rechten.

Der direkte Bind-Mount eines Windows-Hostverzeichnisses in Docker Desktop konnte den Exportordner im Prüflauf nicht bereitstellen. Starte Compose aus der WSL-Distribution und wähle für den Bind-Mount einen Pfad in ihrem Linux-Dateisystem, zum Beispiel unter `~/crew-export`. Alternativ kannst du die native Windows-CLI mit einem geschützten lokalen Zielverzeichnis nutzen, wenn sie den Crew-Datenbestand über den vorgesehenen Zugang erreicht.

Verwende einen eigenen geschützten Elternordner pro Export, damit Zwischenordner eindeutig einer Ausführung zugeordnet werden können. Vermeide `.crew-profilexport-` und `.crew-profilexport_` als Anfang des Zielnamens. Nach einem harten Abbruch erkennst du verbliebene Zwischenordner an diesen Präfixen. Sie können bereits Personendaten enthalten. Halte den Zugriff beschränkt und lösche einen Zwischenordner erst, wenn kein laufender Export ihn verwendet und seine Zuordnung geklärt ist. Solange das gewünschte Ziel noch frei ist, kannst du den Export mit demselben Ziel erneut ausführen.

Prüfe nach erfolgreichem Abschluss `profil.json` und die dort aufgeführten PDF-Dateien. Die Kopie kann Daten eines Profils enthalten, das nach dem ersten Lesen bereits bereinigt wurde. Schütze auch diese Kopie bei Übergabe und Aufbewahrung. Bestimme als Betreiber, wie lange du die Exportkopie brauchst und wann du sie entfernst.

## Ein Profil bereinigen

Beim Löschen des Profils entfallen auch seine aufgezeichneten Besetzungsentscheidungen und Ist-Zeiten. Die Anzahl der besetzten Plätze in alten Schichten bleibt erhalten.

Halte Crew für diese Arbeit an. Ermittle zuerst die Profil-ID mit `inspect` und prüfe sie für die vorgesehene Adresse. Bestätige beim Löschen Adresse und Profil-ID. Bei erneuter Registrierung derselben Adresse schützt die neue ID das neue Profil vor einem wiederholten Löschbefehl. Die Vorprüfung zeigt laufende und zukünftige bestätigte Einteilungen mit Schicht-ID und Zeitfenster an. Warte bei laufenden Schichten das Ende ab. Kläre künftige Schichten mit der Dispo und gib die Plätze erforderlichenfalls vor der Bereinigung frei. Starte Crew dazu bei Bedarf erneut und halte es vor Wiederholung des Befehls wieder an.

```sh
bun run people inspect mira@example.test
# Ausgabe im Beispiel: Profil-ID: 3
bun run people erase mira@example.test 3
# Alternativ in Compose nach docker compose stop crew
docker compose run --rm --no-deps crew bun run people inspect mira@example.test
docker compose run --rm --no-deps crew bun run people erase mira@example.test 3
```

Die Bereinigung entfernt das Poolprofil samt nicht verfügbaren Tagen, Einladungen, Bewerbungen und Antworten, Einteilungen, Nachforderungen, Nachweise und Sitzungen aus dem aktiven Bestand. Für alte Schichten bleibt die Anzahl der eingeteilten Plätze erhalten. Prüfe bei einem späteren Restore, welche Bereinigungen du erneut ausführen musst, bevor der Dienst zugänglich wird. Führe dafür eine zugriffsgeschützte betriebliche Aufzeichnung mit angemessener eigener Aufbewahrung. Plane alte Sicherungen, Exportkopien und Dateisystem-Snapshots mit ein. [Sicherung und Wiederanlauf](sicherung.md)

Starte nach Abschluss den angehaltenen Dienst wieder. Unter Compose verwende `docker compose up -d crew` mit demselben Projektnamen.
