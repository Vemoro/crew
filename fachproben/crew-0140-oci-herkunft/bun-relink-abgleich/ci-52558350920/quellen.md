# Quellenabgleich für das Crew-Prüfimage

Der [OCI-Lauf 52558350920](https://github.com/Vemoro/crew/actions/runs/52558350920) prüfte Commit `ed4b509e67527ff99d57d00265faee588f9924c3` mit Image-Digest `sha256:96de70a4c1b49407fb077edb43b43a7a5b7549621259f7fb6e6eff4527a2b4b5` und Quellarchiv-SHA-256 `cc38bbaa451371e6b6ffe1b1c35c3e450e8948750b90b6104e69c05759db68ba`.

Die beiden GitHub-Quellarchive wurden vollständig gelesen. Für ausgewählte Dateien stimmen die Git-Blob-IDs mit der GitHub-API am gepinnten Stand überein. Die Archivprüfsummen gelten für die empfangenen komprimierten Bytes. [GitHub zum Quellarchivformat](https://docs.github.com/en/repositories/working-with-files/using-files/downloading-source-code-archives)

| Repository | Git-Commit | Reguläre Dateien | SHA-256 |
| --- | --- | ---: | --- |
| oven-sh/bun | `a7733435cf40429e3b35c36072769df2052b80f1` | 24729 | `f9815b6fbf8459d39936cf42cfd1f632b0e90eb5cd56af7437cac4b540bb6cf8` |
| oven-sh/tinycc | `05f0fafaa3be31e31d7b4b5c17dc60f62c991171` | 542 | `50750680312923a59fdd36ae41f7091d8e35e51909d0e0b25b0b33ea9534bc08` |

Der vollständige WebKit-Quellbaum `26b64acb953715409b4b484443baec30789eee75` wurde im GitHub-Runner ausgecheckt. `git fsck --connectivity-only` bestand für den gepinnten Stand. Der anschließende CMake-Linktest stoppte bei `crtend.o`. [Runner-Lauf](https://github.com/Vemoro/crew/actions/runs/52565880431) Die Quellarchiv-URLs für diesen WebKit-Stand lieferten HTTP 422. [WebKit-Tag](https://github.com/oven-sh/WebKit/tree/autobuild-d6375c72affe0f70222cdcb45012b10f0bf3a9d5)

Für den Relink-Test ist der Patch auf `JSONObject.cpp` am gepinnten WebKit-Stand anwendbar. Die Bun-Datei mit derselben SHA-256 wie im Kandidaten liefert die ursprüngliche JavaScriptCore-Fehlermeldung. Der Test lehnt diese Datei ab, wenn er die geänderte Meldung erwartet. Damit lässt sich bei einem späteren Build unterscheiden, ob Bun die geänderte WebKit-Bibliothek enthält. [Kontrolltest](bun-relink-marker.json)

Die SHA-256-Werte und Symlink-Ziele von 41 Einträgen aus `alpine-keys` und fünf Einträgen aus `alpine-release` stimmen mit der öffentlich abrufbaren Basisschicht des Kandidaten überein. Alle regulären Schlüsseldateien stimmen außerdem mit den gepinnten Git-Dateien und den SHA-512-Werten aus der Bauanweisung überein. Die Funktion `release()` im geprüften Alpine-Rezept erzeugte die vier Textdateien und den Symlink erneut mit identischem Inhalt. Die Pakete deklarieren MIT in `.PKGINFO` und enthalten keinen gesonderten Hinweistext. [Paketabgleich](alpine-mit-payloads.json)

Für BusyBox `1.37.0-r31` aus der Basisschicht und `1.37.0-r35` aus dem offiziellen APK enthält die jeweilige Datei die beiden utmps-Socketpfade. In den dynamischen ELF-Abhängigkeiten steht nur musl. Die passenden Alpine-Bauanweisungen ziehen `libutmps` statisch heran. Das aktuellere `.pc`-File nennt `libskarnet` als privaten Link-Eingang. Die ISC-Texte für utmps und skalibs liegen für beide revisionsgebundenen Quellstände im ZIP. Der Vergleich für `r35` verbindet das veröffentlichte APK bytegleich mit dem lokalen Prüfimage. Die exakten bei Alpine installierten Build-Abhängigkeiten sind über die Rezeptstände eingeordnet. Separate Build-Protokolle wurden dafür noch nicht geprüft. [BusyBox-Nachweis](alpine-busybox-static-notices.json)

Die erneute Paketprüfung am genannten Digest erfasst 27 APK-Paketstände einschließlich der geerbten Schichten, npm-Laufzeitpakete und Vite-Bundles. Sie vergleicht die ausgelieferte Bun-Datei (SHA-256 `cf5d285ddbe256785a5121a3c113191a6b577504976374c7cfd5aedca609b720`) mit der offiziellen Linux-x64-musl-Datei und ordnet sie der Linker-Map zu. Der lokale ZIP-Entwurf enthält 180 Einträge. Deren SHA-256-Werte wurden aus dem ZIP zurückgelesen und vollständig abgeglichen. Der ZIP-Hash ist `6678a3827e7a5b9fa6ed5f08e39862d903d499e6e0e65fc507d76db1c11f1005`.

Offen sind der praktische Neubau mit geänderter WebKit-Komponente, die vollständigen Unterlagen für die statisch gelinkten Bibliotheken und die ergänzenden Hinweise für Alpine. Die geprüften Bauvorgaben verwenden LLVM `23.1.1` und Rust `nightly-2026-09-15`. Vor der öffentlichen Verteilung müssen Lizenzunterlagen und Nachweise dem vorgesehenen Distributions-Digest zugeordnet und abgenommen werden. [Bun-Lizenzhinweise](https://github.com/oven-sh/bun/blob/a7733435cf40429e3b35c36072769df2052b80f1/LICENSE.md)
