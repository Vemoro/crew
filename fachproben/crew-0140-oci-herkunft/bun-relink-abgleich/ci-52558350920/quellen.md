# Quellenabgleich für das Crew-Prüfimage

Der [OCI-Lauf 52558350920](https://github.com/Vemoro/crew/actions/runs/52558350920) prüfte Commit `ed4b509e67527ff99d57d00265faee588f9924c3` mit Image-Digest `sha256:96de70a4c1b49407fb077edb43b43a7a5b7549621259f7fb6e6eff4527a2b4b5` und Quellarchiv-SHA-256 `cc38bbaa451371e6b6ffe1b1c35c3e450e8948750b90b6104e69c05759db68ba`.

Die beiden GitHub-Quellarchive wurden vollständig gelesen. Für ausgewählte Dateien stimmen die Git-Blob-IDs mit der GitHub-API am gepinnten Stand überein. Die Archivprüfsummen gelten für die empfangenen komprimierten Bytes. [GitHub zum Quellarchivformat](https://docs.github.com/en/repositories/working-with-files/using-files/downloading-source-code-archives)

| Repository | Git-Commit | Reguläre Dateien | SHA-256 |
| --- | --- | ---: | --- |
| oven-sh/bun | `a7733435cf40429e3b35c36072769df2052b80f1` | 24729 | `f9815b6fbf8459d39936cf42cfd1f632b0e90eb5cd56af7437cac4b540bb6cf8` |
| oven-sh/tinycc | `05f0fafaa3be31e31d7b4b5c17dc60f62c991171` | 542 | `50750680312923a59fdd36ae41f7091d8e35e51909d0e0b25b0b33ea9534bc08` |

Der öffentliche WebKit-Tag und die GitHub-API bestätigen `d6375c72affe0f70222cdcb45012b10f0bf3a9d5`. Vier Bau- und Lizenzdateien sind mit Git-Blob und SHA-256 erfasst. Der vollständige Git-Abruf ist noch nicht bestätigt. Die Quellarchiv-URLs für diesen WebKit-Stand lieferten HTTP 422. [WebKit-Tag](https://github.com/oven-sh/WebKit/tree/autobuild-d6375c72affe0f70222cdcb45012b10f0bf3a9d5)

Die erneute Paketprüfung am genannten Digest erfasst 27 APK-Paketstände einschließlich der geerbten Schichten, npm-Laufzeitpakete und Vite-Bundles. Sie vergleicht die ausgelieferte Bun-Datei (SHA-256 `cf5d285ddbe256785a5121a3c113191a6b577504976374c7cfd5aedca609b720`) mit der offiziellen Linux-x64-musl-Datei und ordnet sie der Linker-Map zu. Der lokale ZIP-Entwurf enthält 170 Einträge. Deren SHA-256-Werte wurden aus dem ZIP zurückgelesen und vollständig abgeglichen. Der ZIP-Hash ist `6c8af28536867d277bdee96fcfecf9d1d32b510fbedd0ef534d9381e3a896584`.

Offen sind der praktische Neubau mit geänderter WebKit-Komponente, die vollständigen Unterlagen für die statisch gelinkten Bibliotheken und die ergänzenden Hinweise für Alpine. Die geprüften Bauvorgaben verwenden LLVM `23.1.1` und Rust `nightly-2026-09-15`. Vor der öffentlichen Verteilung müssen Lizenzunterlagen und Nachweise dem vorgesehenen Distributions-Digest zugeordnet und abgenommen werden. [Bun-Lizenzhinweise](https://github.com/oven-sh/bun/blob/a7733435cf40429e3b35c36072769df2052b80f1/LICENSE.md)
