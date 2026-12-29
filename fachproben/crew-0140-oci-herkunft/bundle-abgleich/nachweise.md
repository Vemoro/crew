# Lizenzabgleich der ausgelieferten JavaScript-Bundles

Der Abgleich gehört zu [Crew #434](https://github.com/Vemoro/crew/issues/434). Grundlage ist Crew 0.1.4.0 am Commit `a9f07f5731c6979439fe49349d332327b64a095c`. Das geprüfte Quellarchiv hat SHA-256 `867bffe04db76b482c7f8851dd78744803fef1ac5bedc2fc9f197bb4af155763`.

Der unveränderte und der instrumentierte Linux/amd64-Build liefen im gepinnten Bun-1.4.5-Builder. Jeweils 33 von 34 ausgelieferten JS-/MJS-Dateien stimmen in Pfad und SHA-256 mit dem lokalen Image `sha256:109467e989867881eb8ddb6165e601a09c03ee08f8c7b57ccaf62b9024c138ec` überein. Bei `.output/server/index.mjs` bleibt eine Differenz. Der Vergleich gilt für dieses lokale Image. Der OCI-Kandidat aus CI und ein später veröffentlichter Digest brauchen ihren eigenen Nachweis.

| Paket im Bundle | Bytegleiche Datei im lokalen Image |
| --- | --- |
| `h3@2.0.8`, `rou3@1.0.0` | `.output/server/_libs/h3+rou3+srvx.mjs` |
| `nitro@3.0.261103-rc` | `.output/server/_chunks/ssr-renderer.mjs` |

Alle drei Paketversionen fehlen in der npm-SBOM der installierten Laufzeitpakete. Der Build weist die Module über ihren tatsächlich gerenderten Beitrag zur jeweiligen Datei zu. Die npm-Archive stimmen per SHA-512 mit `bun.lock` überein und enthalten jeweils `LICENSE`. [Chunk-Abgleich](bundle-linux-abgleich.json) · [npm-Quellen](bundle-npm-quellen.json)

[Vites Lizenzfunktion](https://vite.dev/config/build-options.html#build-license) lieferte 14 Einträge im Client und sechs im SSR-Zwischenschritt. Die explizite Aktivierung in der Nitro-Umgebung lieferte zusätzlich 45 Einträge, einschließlich des separat inventarisierten Crew-Eintrags (AGPL-3.0-only). Der Diagnose-Hook erfasste die Nachweise außerhalb des Builds. Im Ausgabeverzeichnis entstanden dadurch keine zusätzlichen Dateien. [Nachweise je Build-Umgebung](bundle-linux-separate-notices.json) · [Crew-Lizenz](bundle-crew-lizenz.json)

Der lokale Entwurf der Bundle-Lizenzhinweise enthält 52 unterschiedliche Drittanbieter-Paketversionen. Für 50 stimmen die erfassten Lizenztexte mit den Referenztexten überein. Für `pg-types@2.2.0` und `pgpass@1.0.5` stammt der MIT-Text aus der jeweiligen README des gepinnten Pakets. Der lokale Entwurf umfasst 66.353 Byte und hat SHA-256 `48e2017f55c01f7ae39b8a62bb4df59b5726ebc276bedb4b03a55ecd9028135a`. [Inventar und Textprüfsummen](bundle-hinweise-inventar.json)

Für die Freigabe bleiben die Erfassung im tatsächlichen OCI-Build, die Zusammenführung mit den Nachweisen für die übrigen Image-Bestandteile und die Prüfung am vorgesehenen Distributions-Digest offen.
