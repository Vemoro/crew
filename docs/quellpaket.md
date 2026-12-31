# Crew-Quellpaket

Der veröffentlichte Release enthält das Quellarchiv und `SHA256SUMS`. Die vierteilige Crew-Version steht als `crewVersion` in `package.json` und bildet mit dem Präfix `v` den Git-Tag. Die interne Paketversion verwendet SemVer. Das Quellpaket enthält den vollständigen Git-Stand mit [Lizenz](../LICENSE), [Installation](installation.md) und [Versionshinweisen](../CHANGELOG.md). [Aktueller Release](https://github.com/Vemoro/crew/releases/latest)

## Versionsvergabe

Der Release-Vorbereitungsbeitrag aktualisiert `crewVersion`, `version` und die Versionshinweise im [Changelog](../CHANGELOG.md) zusammen. `version` enthält die ersten drei Stellen der Produktversion. Build und Quellpaketierung prüfen das Paar. Der Maintainer legt die Versionsnummer in diesem Beitrag fest.

Für reguläre neue Entwicklungsstände erhöht Crew nach Desk-Vorbild die zweite Stelle um eins und setzt die dritte und vierte Stelle auf null. Lege abweichende Wartungsversionen im jeweiligen Vorbereitungsbeitrag ausdrücklich fest. Frühere Crew-Versionen behalten ihre Nummern und Tags. [Desk-Versionen](https://github.com/Vemoro/desk/releases) · [Desk-Vorbereitungscommit](https://github.com/Vemoro/desk/commit/01c6d95a91e095ad31dcc59ca3c4faebc5643653)

## Paket prüfen und installieren

Lege das Quellarchiv und `SHA256SUMS` aus demselben Release in einen Ordner. Prüfe dort mit `sha256sum --check SHA256SUMS`, dass der Inhalt zum angegebenen Hash passt. Unter PowerShell führst du im Downloadordner diesen Block aus.

```powershell
$checksums = Get-Content -LiteralPath 'SHA256SUMS' -Raw -ErrorAction Stop
$entry = [regex]::Match([string]$checksums, '\A(?<hash>[0-9a-fA-F]{64})  (?<name>crew-[0-9]+(?:\.[0-9]+){3}-[0-9a-f]{40}\.tar\.gz)(?:\r?\n)?\z')
if (-not $entry.Success) {
    throw 'SHA256SUMS muss genau einen Eintrag mit einem Crew-Quellarchiv enthalten.'
}
$archive = $entry.Groups['name'].Value
if (-not (Test-Path -LiteralPath $archive -PathType Leaf)) {
    throw "Das erwartete Archiv fehlt unter seinem Originalnamen: $archive"
}
$actualHash = (Get-FileHash -LiteralPath $archive -Algorithm SHA256 -ErrorAction Stop).Hash
if ($actualHash -ne $entry.Groups['hash'].Value) {
    throw "Die SHA-256-Pruefsumme von $archive stimmt nicht. Lade das Archiv erneut herunter."
}
Write-Output "Archiv geprueft: $archive"
```

Entpacke das bestätigte Archiv nach erfolgreicher Prüfung und folge der [Installationsanleitung](installation.md). Die Laufzeit benötigt Bun 1.4.5 und PostgreSQL 18. Docker Compose stellt beide über die im Paket angegebenen Images bereit.

Übernimm für den Bau aus dem geprüften Quellpaket die vollständige Commit-ID zwischen der letzten Trennmarke `-` und `.tar.gz` im Dateinamen aus `SHA256SUMS`. Setze `CREW_BUILD_COMMIT` vor `docker compose up --build -d` oder `bun run build` auf diese ID. Unter PowerShell setzt du die Variable mit `$env:CREW_BUILD_COMMIT = '<vollständige-commit-id>'`. Ein vorhandenes Archiv behält den Ablauf aus seiner mitgelieferten Anleitung.

Bei einem sauberen Git-Checkout nimmst du unter Bash `export CREW_BUILD_COMMIT="$(git rev-parse HEAD)"` und unter PowerShell `$env:CREW_BUILD_COMMIT = git rev-parse HEAD`. Crew speichert die Angabe beim Build. In einer normalen angemeldeten Sitzung öffnet der Versionslink in der Seitenleiste, zum Beispiel **Crew 0.2.0.0**, die installierte Produktversion mit vollständigem Git-Commit. Bei Builds ohne diese Angabe erscheint „Stand unbekannt“. Die öffentliche Demo zeigt die Produktversion als Text.

## Einen Kandidaten lokal vorbereiten

Erzeuge das Paket in einem Checkout mit Python 3.11 oder neuer. Ersetze `<vollständige-commit-id>` durch die 40-stellige ID des zu prüfenden Git-Commits. Der Befehl gibt den Ordner mit Archiv und Prüfsummendatei aus.

```sh
python3 scripts/package-release-source.py <vollständige-commit-id> build/release
```

Prüfe die Prüfsumme wie oben. Für die automatisierte Installationsprobe brauchst du auf dem Prüfhost Bash, Bun 1.4.5, `sha256sum`, `tar`, `curl` und Docker mit Compose. Übergib den ausgegebenen Ordner mit Archiv und Prüfsumme an `bash scripts/check-release-source.sh <Paketordner>`. Die Probe startet aus dem geprüften Archiv in einem getrennten Compose-Projekt und prüft Kontoanlage, Anmeldung, Produktversion und vollständigen Git-Commit mit synthetischen Daten.

Der Workflow **Prüfungen** führt dieselbe Paket- und Installationsprobe für `$GITHUB_SHA` aus. Bei einem Pull Request kann das der von GitHub erzeugte Merge-Commit sein. Verwende den Lauf als Nachweis für einen Release-Kandidaten, wenn der geprüfte Commit mit der vorgesehenen Kandidaten-ID übereinstimmt. Die Browserartefakte dokumentieren die Bedienung auf demselben Prüfstand.

Der Packprozess übernimmt Dateien aus dem gewählten Git-Commit und vergleicht archivierte Dateien mit ihren Git-Blobs. Er basiert auf dem AGPL-3.0-only-Werkzeug aus Desk. [Desk-Quellpaketierung](https://github.com/Vemoro/desk/blob/00d01308b16c4d7d975f7c2224b1e213a6697d5e/scripts/package-release-source.py)

Für private Repositories kann **Privates Quellpaket prüfen** auf deren `main` manuell gestartet werden. Der Workflow prüft den Kandidaten und legt Archiv und `SHA256SUMS` als privates Workflow-Artefakt ab. Im öffentlichen Crew-Repository wird dafür der lokale Vorbereitungsschritt verwendet.

## Prüfung vor der Veröffentlichung

- Erfasse den Commit, das Archiv, seine Prüfsumme und den Lauf mit der Installationsprobe im Kandidatenprotokoll.
- Prüfe veröffentlichte Beiträge und geplante Auslieferungsdateien einschließlich Git-Historie, Autorenmetadaten, Issues, PRs und Prüfartefakten. Verwende synthetische Beispiele und halte Zugangsdaten, personenbezogene Angaben und interne Infrastrukturdetails aus diesen Flächen heraus.
- Prüfe die Versionshinweise, die Lizenzangaben für Crew und den enthaltenen Quellstand. Behandle sensible Befunde über den [vertraulichen Meldeweg](../SECURITY.md).
- Halte den geprüften Kandidaten und die spätere Freigabe getrennt im [Abnahmeprotokoll](release-abnahme.md) fest. Setze den Tag und veröffentliche das Quellarchiv samt Prüfsumme erst nach ausdrücklicher Freigabe.
