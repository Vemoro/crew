# Fortsetzung des Quellenabgleichs zu Crew #434

Basis ist das verifizierte Quellarchiv 0.1.4.0 aus a9f07f5731c6979439fe49349d332327b64a095c. Der [bisherige Befund](../nachweise.md) unterscheidet den lokalen Linux/amd64-Build vom CI-Kandidaten und dessen Image-Digest. Der hier dokumentierte Abgleich ist eine lokale Vorabprüfung.

## Alpine

Die 16 revisionsgebundenen APKBUILD-Dateien stimmen mit ihrem jeweiligen Git-Blob überein. Paketversion und Revision der Bauanweisungen stimmen mit den Paketmetadaten überein. Aus den Prüfsummenblöcken wurden 171 eindeutige versionierte Quelldateien und Patches sowie 16 externe Dateien oder Archive geprüft. Alle SHA-512-Vergleiche waren erfolgreich. Die externen Dateien wurden mit insgesamt 216.330.550 Bytes direkt gehasht, ohne sie dauerhaft zu speichern.

In zwölf der 14 Quellarchive mit Tar-Format wurden separat benannte Lizenz- oder Hinweisdateien gefunden, unter anderem in den Archiven zu BusyBox, APK Tools, OpenSSL und zlib. Die Datei enthält Pfade und Prüfsummen der gefundenen Texte, keine Entscheidung, welche einzelnen Texte für die Verteilung mitzuführen sind. Für CA-Zertifikate und posixtz ergab die Suche keine entsprechend benannte Datei. Im lokalen Image stammt der Zertifikatsbestand aus ca-certificates-bundle. posixtz ist ein Bauinput im Alpine-tzdata-APKBUILD und als Programm im lokalen Crew-Image nicht vorhanden. Eingebettete Marker in Quellen sind separat dokumentiert.

## Installierte npm-Komponenten

Alle 143 npm-Einträge aus der CI-SBOM wurden nach Name und Version in den Paketmanifesten des lokalen Images bestätigt. 140 Paketverzeichnisse enthalten separat benannte Lizenz- oder Hinweisdateien. Bei pg-types und pgpass stimmt die README im Image bytegenau mit der jeweiligen Upstream-Revision überein und enthält den MIT-Text. Die drei npm-Tarballs ohne separate Hinweisdatei stimmen mit den Integritätswerten im Crew-Lockfile überein.

Die native Rolldown-Datei im lokalen Image stimmt per SHA-256 mit der Datei im offiziellen Paketarchiv überein. Eine separate Linux/amd64-musl-Probe mit npm 11.12.1 installierte dieses eine Paket ohne Installationsskripte. Die offizielle npm-Signatur- und Provenienzprüfung meldete keine fehlenden oder ungültigen Nachweise. Die Attestierung verbindet den SHA-512 des Paketarchivs mit Rolldown-Commit b9c75ddc8bd50f2c1a4c7be0b548bdab5cba85ab und dessen verfügbarer LICENSE-Datei. Der Link zur Ursprungsdatei ergänzt das Inventar. [Provenienzprüfung von npm](https://docs.npmjs.com/viewing-package-provenance/) · [Rolldown-Lizenz am Quellcommit](https://github.com/rolldown/rolldown/blob/b9c75ddc8bd50f2c1a4c7be0b548bdab5cba85ab/LICENSE)

Die npm-Liste umfasst die vom Scanner erkannten installierten Pakete. Eine vollständige Zuordnung aller in den Anwendungsausgaben gebündelten Drittanbieterbestandteile, die Zusammenstellung der auszuliefernden Hinweise und die Gegenprüfung am endgültigen OCI-Digest bleiben Teil von #434. Es gab keinen Paket- oder Release-Upload.
