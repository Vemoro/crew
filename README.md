# Dispo-Standardprofil bei einer parallelen Nachweisprüfung

[Aktuelle Aufgabe](https://github.com/Vemoro/crew/issues/353)

- Basis `6e0aa7590c0615d9c90807bff9d0a1d8d87fac41`, Änderung `effd2b3f5f33f5f6e98074fe23f1b96ffd033543`.
- Beide Stände rendern aus getrennten PostgreSQL-Datenbanken mit denselben synthetischen Profilen. Die zweite Datenbankverbindung speichert die Prüfung nach der relevanten Leseabfrage. Beide Profile erscheinen in der Standardansicht ohne Nachweisfilter.
- Auf der Basis erscheint „Prüfung offen“ zusammen mit „Erledigt“ oder „Ersatz erforderlich“. Mit der gemeinsamen Abfrage erscheint „Prüfung offen“ zusammen mit „In Prüfung“. Der folgende Abruf zeigt die inzwischen gespeicherte Prüfung.
- Chromium und WebKit, Desktop 1280 × 1000 und Smartphone 360 × 900 in Hell und Dunkel. Die geöffnete Profilkarte steht in beiden Ständen am oberen Rand. Die Aufnahmen zeigen das gerenderte HTML mit Crew-CSS. Der HTTP-Test prüft die Navigation getrennt.
