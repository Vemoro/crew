# Crew-Quellpaket

Der veröffentlichte Release 0.1.0.0 trägt den Tag `v0.1.0.0` und enthält das Quellarchiv sowie `SHA256SUMS`. Die Versionsnummer für Crew steht als `crewVersion` in `package.json`. Die interne Paketversion verwendet SemVer und lautet für diesen Stand `0.1.0`. Crew wird über das Quellpaket ausgeliefert. Es enthält den vollständigen Git-Stand mit [Lizenz](../LICENSE), [Installation](installation.md) und [Versionshinweisen](../CHANGELOG.md). [Release 0.1.0.0](https://github.com/Vemoro/crew/releases/tag/v0.1.0.0)

## Paket prüfen und installieren

Lege das Quellarchiv und `SHA256SUMS` aus demselben Release in einen Ordner. Prüfe dort mit `sha256sum --check SHA256SUMS`, dass der Inhalt zum angegebenen Hash passt. Unter PowerShell vergleichst du den Wert aus `Get-FileHash -Algorithm SHA256` für das Archiv mit dem ersten Feld der Datei. Entpacke das Archiv nach erfolgreicher Prüfung und folge der [Installationsanleitung](installation.md). Die Laufzeit benötigt Bun 1.4.5 und PostgreSQL 18. Docker Compose stellt beide über die im Paket angegebenen Images bereit.

## Einen Kandidaten lokal vorbereiten

Erzeuge das Paket in einem Checkout mit Python 3.11 oder neuer. Ersetze `<vollständige-commit-id>` durch die 40-stellige ID des zu prüfenden Git-Commits. Der Befehl gibt den Ordner mit Archiv und Prüfsummendatei aus.

```sh
python3 scripts/package-release-source.py <vollständige-commit-id> build/release
```

Prüfe die Prüfsumme wie oben. Für die automatisierte Installationsprobe brauchst du auf dem Prüfhost Bash, Bun 1.4.5, `sha256sum`, `tar`, `curl` und Docker mit Compose. Übergib den ausgegebenen Ordner mit Archiv und Prüfsumme an `bash scripts/check-release-source.sh <Paketordner>`. Die Probe startet aus dem geprüften Archiv in einem getrennten Compose-Projekt und prüft Kontoanlage und Anmeldung mit synthetischen Daten.

Der Workflow **Prüfungen** führt dieselbe Paket- und Installationsprobe für `$GITHUB_SHA` aus. Bei einem Pull Request kann das der von GitHub erzeugte Merge-Commit sein. Verwende den Lauf als Nachweis für einen Release-Kandidaten, wenn der geprüfte Commit mit der vorgesehenen Kandidaten-ID übereinstimmt. Die Browserartefakte dokumentieren die Bedienung auf demselben Prüfstand.

Der Packprozess übernimmt Dateien aus dem gewählten Git-Commit und vergleicht archivierte Dateien mit ihren Git-Blobs. Er basiert auf dem AGPL-3.0-only-Werkzeug aus Desk. [Desk-Quellpaketierung](https://github.com/Vemoro/desk/blob/00d01308b16c4d7d975f7c2224b1e213a6697d5e/scripts/package-release-source.py)

Für private Repositories kann **Privates Quellpaket prüfen** auf deren `main` manuell gestartet werden. Der Workflow prüft den Kandidaten und legt Archiv und `SHA256SUMS` als privates Workflow-Artefakt ab. Im öffentlichen Crew-Repository wird dafür der lokale Vorbereitungsschritt verwendet.

## Prüfung vor der Veröffentlichung

- Erfasse den Commit, das Archiv, seine Prüfsumme und den Lauf mit der Installationsprobe im Kandidatenprotokoll.
- Prüfe veröffentlichte Beiträge und geplante Auslieferungsdateien einschließlich Git-Historie, Autorenmetadaten, Issues, PRs und Prüfartefakten. Verwende synthetische Beispiele und halte Zugangsdaten, personenbezogene Angaben und interne Infrastrukturdetails aus diesen Flächen heraus.
- Prüfe die Versionshinweise, die Lizenzangaben für Crew und den enthaltenen Quellstand. Behandle sensible Befunde über den [vertraulichen Meldeweg](../SECURITY.md).
- Halte den geprüften Kandidaten und die spätere Freigabe getrennt im [Abnahmeprotokoll](release-abnahme.md) fest. Setze den Tag und veröffentliche das Quellarchiv samt Prüfsumme erst nach ausdrücklicher Freigabe.
