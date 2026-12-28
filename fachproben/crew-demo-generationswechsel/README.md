# Lokale Demo-Probe mit Wechsel und Rückschaltung

Geprüft mit Crew 0.1.3.0 aus dem veröffentlichten Quellstand `9f837d046153f17e642abcd0f48451974e1d1e25` und der [Demo-Vorbereitung](https://github.com/Vemoro/crew/pull/399). Die veröffentlichte Anwendung und die bestehende Demo-Regeldatei wurden nicht verändert.

| Probe | Beobachtung |
| --- | --- |
| Netz und TLS | Beide Generationen hatten je ein internes Docker-Netz mit eigener PostgreSQL-Datenbank. Beide Backends hatten keine veröffentlichten Ports. Nginx war über ein separates Zugangsnetz mit TLS nur auf Loopback erreichbar. Der Proxy nutzte eindeutige Aliase je Generation und eine eigene Quelladresse in jedem Backend-Netz. |
| Ausgangsgeneration A | Anmeldung als synthetisches Poolmitglied. Das Portal zeigte die synthetischen Beispieldaten von A. |
| Wechsel auf B | `nginx -t` und Reload erfolgreich. Anmeldung und Beispieldaten von B bestätigt. Die alte Sitzung aus A wurde abgewiesen. |
| Rückschaltung auf A | Sitzungswiderruf in A vor der Rückschaltung. `nginx -t` und Reload erfolgreich. Beide früheren Sitzungen wurden abgewiesen. Ein neuer Login und die Beispieldaten von A funktionierten. |
| Aufräumen | Nur die für die Probe erzeugten Container und Netze wurden entfernt. |

Zuvor geprüft wurden HTTPS, Rollen, Schreibschutz und Portal in den Browsern des [ursprünglichen Demo-PRs](https://github.com/Vemoro/crew/pull/399#issuecomment-8150836316). Diese lokale Probe verwendet synthetische Daten und belegt keinen öffentlichen Zielhost. Die Abnahme von Routing, TLS, Lastreserve und Missbrauchsschutz auf dem vorgesehenen Host steht aus.
