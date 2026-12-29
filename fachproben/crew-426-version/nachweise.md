# Crew-Version in Anmeldung und Betrieb

Zielbasis `4586c397c6c609fdfe8fa8576c115a14b7f53818`, Änderungsstand `12641befe40291a4b67cee88939ed22ab2aa548c`. Der Ausgangsbuild `c420fe2b9e14ac903ca98e30785fac4e1421d085` hat denselben Git-Baum wie die Zielbasis. In der Ausgangsversion gibt es keine Versionsansicht. Die Paarungen verwenden dieselben synthetischen Konten, eine Höhe von 900 CSS-Pixeln und am Smartphone dieselbe geöffnete Navigation.

An beiden späteren Rollen gelang die Öffnung per Eingabetaste am Desktop und durch Antippen am Smartphone. Das Textfeld enthielt den vollständigen Git-Commit und verursachte kein horizontales Scrollen. Die Browserproben prüfen den Übergabewert an die Zwischenablage und bei fehlender Clipboard-API den fokussierten und ausgewählten Text als Rückfall. Ein abgemeldeter Zugriff wurde an `/anmelden` weitergeleitet. Ein direkter Demo-Aufruf ergab in der unabhängigen Handler-Probe HTTP 404.

## Upgrade

Das veröffentlichte Crew-Quellarchiv `0.1.3.0` für `9f837d046153f17e642abcd0f48451974e1d1e25` wurde mit PostgreSQL 18.7 (Schema 10) gestartet. Die isolierte Probe migrierte zweimal erfolgreich zu Schema 14. Beide Rollen konnten sich anmelden. Die Einteilung und der persönliche Schichtlink blieben erhalten. Der PDF-Inhalt blieb bytegleich, ein fremdes Profil erhielt für PDF und persönliche Schicht HTTP 404. Der getrennte Rückweg zu Schema 10 aus der Sicherung erprobte Sitzungswiderruf und erneute Anmeldung. Die zwischenzeitliche Einladungsänderung wurde auf der Kopie erkannt.

## Aufnahmen

| Rolle | Browser | Breite | Theme | Navigation vorher | Navigation nachher | Versionsansicht |
| --- | --- | --- | --- | --- | --- | --- |
| Personal | chromium | 1280 px | light | [Bild](vorher-chromium-staff/navigation-1280-light.png) | [Bild](nachher-chromium-staff/navigation-1280-light.png) | [Bild](nachher-chromium-staff/version-1280-light.png) |
| Personal | chromium | 1280 px | dark | [Bild](vorher-chromium-staff/navigation-1280-dark.png) | [Bild](nachher-chromium-staff/navigation-1280-dark.png) | [Bild](nachher-chromium-staff/version-1280-dark.png) |
| Personal | chromium | 360 px | light | [Bild](vorher-chromium-staff/navigation-360-light.png) | [Bild](nachher-chromium-staff/navigation-360-light.png) | [Bild](nachher-chromium-staff/version-360-light.png) |
| Personal | chromium | 360 px | dark | [Bild](vorher-chromium-staff/navigation-360-dark.png) | [Bild](nachher-chromium-staff/navigation-360-dark.png) | [Bild](nachher-chromium-staff/version-360-dark.png) |
| Personal | webkit | 1280 px | light | [Bild](vorher-webkit-staff/navigation-1280-light.png) | [Bild](nachher-webkit-staff/navigation-1280-light.png) | [Bild](nachher-webkit-staff/version-1280-light.png) |
| Personal | webkit | 1280 px | dark | [Bild](vorher-webkit-staff/navigation-1280-dark.png) | [Bild](nachher-webkit-staff/navigation-1280-dark.png) | [Bild](nachher-webkit-staff/version-1280-dark.png) |
| Personal | webkit | 360 px | light | [Bild](vorher-webkit-staff/navigation-360-light.png) | [Bild](nachher-webkit-staff/navigation-360-light.png) | [Bild](nachher-webkit-staff/version-360-light.png) |
| Personal | webkit | 360 px | dark | [Bild](vorher-webkit-staff/navigation-360-dark.png) | [Bild](nachher-webkit-staff/navigation-360-dark.png) | [Bild](nachher-webkit-staff/version-360-dark.png) |
| Disposition | chromium | 1280 px | light | [Bild](vorher-chromium-admin/navigation-1280-light.png) | [Bild](nachher-chromium-admin/navigation-1280-light.png) | [Bild](nachher-chromium-admin/version-1280-light.png) |
| Disposition | chromium | 1280 px | dark | [Bild](vorher-chromium-admin/navigation-1280-dark.png) | [Bild](nachher-chromium-admin/navigation-1280-dark.png) | [Bild](nachher-chromium-admin/version-1280-dark.png) |
| Disposition | chromium | 360 px | light | [Bild](vorher-chromium-admin/navigation-360-light.png) | [Bild](nachher-chromium-admin/navigation-360-light.png) | [Bild](nachher-chromium-admin/version-360-light.png) |
| Disposition | chromium | 360 px | dark | [Bild](vorher-chromium-admin/navigation-360-dark.png) | [Bild](nachher-chromium-admin/navigation-360-dark.png) | [Bild](nachher-chromium-admin/version-360-dark.png) |
| Disposition | webkit | 1280 px | light | [Bild](vorher-webkit-admin/navigation-1280-light.png) | [Bild](nachher-webkit-admin/navigation-1280-light.png) | [Bild](nachher-webkit-admin/version-1280-light.png) |
| Disposition | webkit | 1280 px | dark | [Bild](vorher-webkit-admin/navigation-1280-dark.png) | [Bild](nachher-webkit-admin/navigation-1280-dark.png) | [Bild](nachher-webkit-admin/version-1280-dark.png) |
| Disposition | webkit | 360 px | light | [Bild](vorher-webkit-admin/navigation-360-light.png) | [Bild](nachher-webkit-admin/navigation-360-light.png) | [Bild](nachher-webkit-admin/version-360-light.png) |
| Disposition | webkit | 360 px | dark | [Bild](vorher-webkit-admin/navigation-360-dark.png) | [Bild](nachher-webkit-admin/navigation-360-dark.png) | [Bild](nachher-webkit-admin/version-360-dark.png) |
