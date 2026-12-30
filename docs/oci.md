# Crew aus einem OCI-Image installieren

Verwende diesen Weg, sobald ein [Crew-Release](https://github.com/Vemoro/crew/releases) ein öffentliches Image mit Digest und die zugehörige `compose.release.yaml` nennt. Bis dahin steht das [geprüfte Quellpaket](quellpaket.md) zur Verfügung. Der erste Image-Kandidat verwendet `linux/amd64`.

## Start aus den Release-Dateien

Lege die veröffentlichte `compose.release.yaml` in einen eigenen Ordner. Prüfe die Prüfsumme der Datei anhand der Release-Angaben. Übernimm aus dem Release den vollständigen Imageverweis mit `@sha256:`. Die Beispiele verwenden eine POSIX-Shell, OpenSSL, Docker Engine und Compose.

```sh
printf 'Vollständiger Imageverweis aus dem Release: '
IFS= read -r crew_image
if printf '%s\n' "$crew_image" | grep -Eq '^ghcr\.io/vemoro/crew@sha256:[0-9a-f]{64}$'; then
  (
    umask 077
    set -C
    printf 'CREW_IMAGE_DIGEST=%s\nCREW_AUTH_SECRET=%s\nCREW_DB_PASSWORD=%s\n' \
      "${crew_image#*@sha256:}" "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" > .env
  )
fi
```

Prüfe, dass `.env` mit dem vorgesehenen Digest und zwei unterschiedlichen Zufallswerten angelegt wurde. Bewahre die Werte geschützt auf. Beschränke Docker-Zugriff auf Betreiber der Instanz. Containerumgebungen sind für Nutzer mit Docker-Zugriff einsehbar. Gib die Umgebungsdatei und die Ausgabe von `docker compose config` mit eingesetzten Geheimnissen nicht weiter.

```sh
docker compose -p crew -f compose.release.yaml pull &&
docker compose -p crew -f compose.release.yaml up --no-build -d
curl --fail --retry 5 --retry-all-errors http://localhost:8080/ready
```

Wähle ein Administrationspasswort mit 12 bis 128 Zeichen ohne Zeilenumbruch. In Bash liest `read -s` das Passwort ohne Anzeige ein. Die Variable gilt nur für den einmaligen Befehl und wird anschließend entfernt.

```bash
read -rs -p 'Crew-Administrationspasswort: ' password
printf '\n'
CREW_ADMIN_PASSWORD="$password" docker compose -p crew -f compose.release.yaml \
  run --rm -e CREW_ADMIN_PASSWORD crew bun run admin dispo@example.test 'Crew Dispo'
unset password
```

Öffne `http://localhost:8080` und melde dich mit diesem Konto an. Nutze ein zweites Browserprofil für den Personaleinstieg. Für einen externen Zugang gelten die vorhandenen [HTTPS- und Proxy-Einstellungen](installation.md#https-hinter-einem-reverse-proxy).

## Update und Rückweg

Halte den Webzugriff geschlossen. Stoppe den alten Crew-Dienst und erstelle eine [Vorupdate-Sicherung](sicherung.md#sicherung-unter-docker-compose) mit den bisher eingesetzten Compose-Dateien, Overrides, Einstellungen und derselben Projektkennung. Sichere den bisherigen Quellstand oder Image-Digest und die Compose-Konfiguration. Verwende erst nach der Sicherung die neue `compose.release.yaml`. Übernimm für dieselbe Datenbank die bisherige Projektkennung, Betriebsumgebung und das vorhandene Volume.

Trage den neuen geprüften Digest ein, rufe die Images mit `pull` ab und führe `run --rm -T --no-deps crew bun run migrate` aus. Starte erst nach erfolgreicher Migration mit `up --no-build -d`. Prüfe `/ready`, die Anmeldung und einen bekannten Einsatz hinter der Zugriffssperre. Gleiche die Einschränkungen für die konkrete Schemaänderung mit den [Updatehinweisen](installation.md#bestehende-postgresql-installation-aktualisieren) ab.

Für einen Rückweg über eine Schemaänderung stelle die Vorupdate-Sicherung in einem getrennten Compose-Projekt mit einem neuen Volume und Host-Port wieder her. Beim Rückweg auf einen Quellrelease verwende dessen verifiziertes Quellarchiv, bisherige Compose-Dateien und den Build-Schritt des [Wiederanlaufs](sicherung.md#wiederherstellung-auf-einem-getrennten-ziel). Beim Rückweg auf ein OCI-Release verwende dessen Image-Digest, führe `pull` aus und starte mit `up --no-build`. Führe in beiden Fällen Migration und Sitzungswiderruf wie in der Wiederanlaufanleitung beschrieben aus. Sichere den aktuellen Stand und gleiche spätere Änderungen vor der Umschaltung ab.

## OCI-Kandidat und Veröffentlichung

Änderungen an Container-, Paket-, Lizenz- und Build-Dateien starten den Kandidatenlauf im Pull Request. Dort prüft GitHub den zusammengeführten PR-Stand. Bei Änderungen am App-Code deckt die reguläre CI den Anwendungs- und Quellpakettest ab. Für jedes zur Veröffentlichung vorgesehene Image ist zusätzlich **OCI-Kandidaten prüfen** am exakten Release-Commit Pflicht. Starte den Lauf über den Kandidatenbranch und gib dessen vollständigen Git-Commit sowie `v` plus die vierteilige `crewVersion` aus `package.json` ein. Der Lauf bricht vor dem Build ab, wenn der Commit von der ausgewählten Referenz abweicht. Der Lauf nutzt das geprüfte, nur aus Git-Dateien bestehende Quellpaket. Er baut das Image einmal, scannt den Digest in einer temporären Loopback-Registry und prüft Pull, frische Installation, Kontoanlage, Anmeldung, Neustart und Wiederanlauf mit einer getrennten Datenbank. Er gleicht installierte Crew-Version und vollständigen Git-Commit mit dem Kandidaten sowie den OCI-Labels ab. Die Sicherheitsprüfung schlägt bei gefundenen Geheimnissen, hohen oder kritischen Schwachstellen oder einem abgekündigten Basisbetriebssystem fehl. Der Actions-Nachweis enthält Commit, Digest, Quellprüfsumme, Compose-Datei mit Prüfsumme und SBOM. Die Registry und die synthetischen Testdaten werden nach dem Lauf entfernt.

`candidate.json` ordnet dem Image-Digest die Quellprüfsumme, die SHA-256-Prüfsumme von `crew-sbom.cdx.json` und unter `runtime` die Bun-Version, den Upstream-Commit, die gepinnten Basis- und Bun-Images sowie die Links zu Quelle und Lizenzdatei zu. Der Lauf vergleicht Version und Revision mit den Angaben des gepinnten Bun-Images. Pfad und SHA-256-Prüfsumme der aufgerufenen Bun-Datei müssen darin und im Kandidaten übereinstimmen. Lade `crew-oci-nachweis` aus demselben Lauf herunter und vergleiche `sbom_sha256` mit der Prüfsumme der heruntergeladenen SBOM.

Die Crew-Laufzeit basiert auf dem per Digest gepinnten Ubuntu-24.04-Image `runtime-deps:noble-chiseled-extra` mit glibc, CA-Zertifikaten und Zeitzonendaten. Bun stammt aus dem gepinnten Bun-Image. Für die bestehenden `bun run`-Betriebsbefehle ergänzt das Image Dash aus dem gepinnten Ubuntu-24.04-Quellimage sowie dessen Paket- und Lizenznachweis. Crew startet als UID `1654` und migriert das Schema vor dem Start des Servers. Bei bestehenden Bind-Mounts für Personenexporte prüfe das Schreibrecht dieser UID. Compose bezieht PostgreSQL separat. [Microsofts Chiseled-Varianten](https://github.com/dotnet/dotnet-docker/blob/main/documentation/distroless.md)

Der OCI-Export verwendet den Git-Commit-Zeitpunkt als `SOURCE_DATE_EPOCH` für Image- und Dateizeitstempel. Der OCI-Build übernimmt ihn außerdem in Nitros Buildmetadaten und setzt die Zeitstempel der statischen Dateien vor der Erzeugung des Nitro-Servers. `candidate.json` protokolliert den Zeitwert, die Image-Erstellungszeit sowie Datum und Prüfsumme des Nitro-Buildausgangs. Beim Vergleich von OCI-Läufen mit identischem Quellstand bleiben der tatsächliche Digest und die Layerfolge maßgeblich. [BuildKit-Zeitstempel](https://github.com/moby/buildkit/blob/master/docs/build-repro.md#source_date_epoch)

`dpkg-layer-inventory.json` erfasst Quell- und Binärversionen sowie Architektur der mitgelieferten Ubuntu-Pakete. Die Prüfung kontrolliert die Digestfolge der geerbten Basis-Layer und gleicht die Paketidentitäten mit der SBOM ab. Die Paketdatenbank darf nur um Dash ergänzt werden. `candidate.json` hält das Quellimage und die dort verifizierte SHA-256-Prüfsumme der mitgelieferten Dash-Binärdatei fest. Vor der Veröffentlichung sind die Originalhinweise und passenden Bauquellen für alle mitgelieferten Pakete und die kopierte Bun-Binärdatei gesondert nachzuweisen. Historische Alpine-Nachweise bleiben ihrem ursprünglichen Digest zugeordnet.

Die Laufzeit enthält die von Ubuntu-Pakethinweisen referenzierten Gemeinlizenztexte sowie die Originalhinweise von [ICU 74.2](https://github.com/unicode-org/icu/blob/2d029329c82c7792b985024b2bdab5fc7278fbc8/LICENSE) und [Bun 1.4.5](https://github.com/oven-sh/bun/blob/a7733435cf40429e3b35c36072769df2052b80f1/LICENSE.md). Die nativen Bindings von Rolldown und Lightning CSS werden im Build verwendet. Der Produktionsinstallationsschritt lässt optionale Abhängigkeiten aus und prüft, dass diese beiden Bindings weder in den Laufzeitpaketen noch in der gebauten Anwendung enthalten sind.

`bundle-license-notices.json` enthält die Lizenztexte der Vite-Bundles aus Client, SSR und Nitro. Der Container-Build legt diese Texte unter `/usr/share/licenses/crew/bundles/` im Image ab. Der Prüflauf liest sie aus dem gescannten Image per Digest, prüft die Vollständigkeit der Einträge und erfasst die Prüfsummen der drei Dateien. Nutze das Artefakt zusammen mit dem dpkg-Inventar, der Laufzeitangabe und der SBOM für die separate Herkunfts- und Lizenzabnahme.

`npm-license-inventory.json` verknüpft die npm-Einträge aus der SBOM mit den installierten Paketmanifesten, dem Integritätswert aus `bun.lock` und den Prüfsummen der Lizenzdateien im geprüften Image. Die README-Texte für `pg-types` und `pgpass` werden gegen die zugeordneten Quellrevisionen geprüft. Fehlende oder widersprüchliche Nachweise lassen die Prüfung fehlschlagen.

`system-data-inventory.json` enthält Prüfsummen für die Gemeinlizenztexte, die ICU- und Bun-Originalhinweise, das CA-Bundle, die darin enthaltenen Zertifikate und ausgewählte IANA-Zeitzonendateien. Optionale Netzwerktabellen werden mit Prüfsumme oder als fehlend aufgeführt. Der Nachweis erfasst zusätzlich, ob die Zeitzonenprogramme `posixtz`, `zic` oder `zdump` im ausführbaren Suchpfad des Kandidaten liegen.

`oci-demo-smoke.json` belegt für denselben Digest den Start zweier interner Demo-Generationen aus dem Image. Der Lauf prüft den gesperrten Loopback-Besucherzugang, den privaten TLS-Prüfzugang, das schreibgeschützte Portal und den Wechsel der Generation. Die [Abnahme am vorgesehenen Demo-Host](demo.md#abnahme-vor-freischaltung) bleibt ein eigener Schritt.

Wähle für eine Veröffentlichung eine neue vierteilige Crew-Version. Ein bereits veröffentlichter Git- oder Registry-Tag wird nicht wiederverwendet. Der PR-Lauf dient allein der Prüfung seines zusammengeführten Stands.

Vor einer Veröffentlichung gelten die vollständige [Release-Abnahme](release-abnahme.md) und die ausdrückliche Maintainer-Freigabe. Prüfe SBOM, Lizenz- und Herkunftsnachweise aller enthaltenen Bestandteile, Quellverfügbarkeit und veröffentlichbare Inhalte. Der CI-Lauf besitzt ausschließlich Leserechte für die Release-Daten. Er schiebt kein Image in eine öffentliche Registry. Pull Requests und reguläre Prüfläufe geben nur den Prüfnachweis als Artefakt aus.

Nach ausdrücklicher Inhalts- und Lizenzfreigabe und Veröffentlichung des zugehörigen Quellarchivs kann ein Maintainer den exakt geprüften Digest aus demselben CI-Lauf exportieren. Setze `tag` auf den veröffentlichten Git-Tag und `commit` auf die vollständige Commit-ID des freigegebenen Quellarchivs. Setze `approved_digest` auf den vollständigen Digest in der Maintainer-Freigabe. Wähle diesen Tag als Workflow-Referenz und aktiviere die Freigabeoption. Das Actions-Archiv ist für angemeldete Personen mit Leserechten auf das Repository abrufbar.

```sh
gh workflow run oci-candidate.yml --ref "$tag" -f tag="$tag" -f commit="$commit" \
  -F export_approved_image=true -f approved_image_digest="$approved_digest"
```

Der Kandidatenlauf überprüft den Archivexport per Digest im temporären Arbeitsverzeichnis. Beim freigegebenen Export prüft der Workflow zusätzlich, dass Referenz, Commit und Prüfsumme zum veröffentlichten Quellarchiv gehören. Weicht der neue Build vom eingegebenen Freigabe-Digest ab, bricht der Workflow vor dem Archivexport ab. Bei Übereinstimmung stellt er nach den Prüfungen `crew-oci-freigabearchiv` samt Prüfsumme bereit. Lade dieses Archiv und `crew-oci-nachweis` aus demselben erfolgreichen Lauf in einen lokalen Ordner herunter und setze `output` auf dessen absoluten Pfad.

Prüfe das heruntergeladene Archiv vor dem Registry-Transfer gegen denselben `approved_digest`. Führe die Prüfung aus dem freigegebenen Crew-Quellstand mit Python 3 aus.

```sh
python3 scripts/verify-oci-distribution.py "$output" "$approved_digest"
```

Die Prüfung vergleicht den erwarteten Digest mit dem Manifest im OCI-Archiv, den zugehörigen Blobs, dem Layer-Inventar und den Nachweisen zu npm, Vite und Systempaketen. Sie prüft auch die Prüfsummen von Archiv, Compose-Datei und SBOM sowie die Crew-Version und den Commit im Image. Führe den Transfer erst nach erfolgreicher Prüfung aus.

Prüfe vor dem Transfer, dass der Registry-Tag noch frei ist. Übertrage das Archiv mit `skopeo copy --preserve-digests --digestfile publish.digest "oci-archive:$output/crew.oci.tar" "docker://ghcr.io/vemoro/crew:$tag"`. Verwende dafür ein autorisiertes Registry-Konto und vergleiche `publish.digest` mit `approved_digest`.

GHCR legt neue Pakete zunächst privat an. Ein Paket-Admin verknüpft das Paket mit Crew, falls nötig, und schaltet es nach der Inhaltsfreigabe öffentlich. Prüfe danach auf einem frischen, abgemeldeten Docker-Client den anonymen Pull per Digest und wiederhole den obigen Start und die Anmeldung. Veröffentliche im Release den Digest, die Prüfsummen, die passende Compose-Datei, die SBOM, den Laufzeitnachweis aus `candidate.json` und den Link zum zugehörigen Quellarchiv mit `SHA256SUMS`. [GitHub Container Registry](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry)
