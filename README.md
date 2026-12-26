# Dispo-Standardprofil bei einer parallelen Nachweisprüfung

[Aktuelle Aufgabe](https://github.com/Vemoro/crew/issues/353)

- Basis `6e0aa7590c0615d9c90807bff9d0a1d8d87fac41`, Änderung `effd2b3f5f33f5f6e98074fe23f1b96ffd033543`.
- Beide Stände rendern aus getrennten PostgreSQL-Datenbanken mit denselben synthetischen Profilen. Die zweite Datenbankverbindung speichert die Prüfung nach der relevanten Leseabfrage. Beide Profile erscheinen in der Standardansicht ohne Nachweisfilter.
- Auf der Basis erscheint „Prüfung offen“ zusammen mit „Erledigt“ oder „Ersatz erforderlich“. Mit der gemeinsamen Abfrage erscheint „Prüfung offen“ zusammen mit „In Prüfung“. Der folgende Abruf zeigt die inzwischen gespeicherte Prüfung.
- Chromium und WebKit, Desktop 1280 × 1000 und Smartphone 360 × 900 in Hell und Dunkel. Die geöffnete Profilkarte steht in beiden Ständen am oberen Rand. Die Aufnahmen zeigen das gerenderte HTML mit Crew-CSS. Der HTTP-Test prüft die Navigation getrennt.

# Mehrzeilige Einsatzhinweise

[Aufgabe #357](https://github.com/Vemoro/crew/issues/357)

- Basis `6e0aa7590c0615d9c90807bff9d0a1d8d87fac41`, Änderung `8a36840e807a7f5df675aeb521ee6a875098369e`. Die Basis lief mit dem in allen Anwendungsdateien gleichen Build aus `eed3b7a869e7673acbb11f5610cd1155dfae5d4c`.
- Dieselbe synthetische Eingabe hat 2.000 Codeeinheiten im Textfeld. Beide nativen Formulare senden durch CRLF 2.001 Einheiten. Die Basis weist die Eingabe mit Feldmeldung ab. Der veränderte Stand antwortet mit HTTP 303 und zeigt beim erneuten Öffnen alle 2.000 sichtbaren Einheiten.
- Je Anlage und Korrektur in Chromium am Desktop 1280 × 1000 und Smartphone 360 × 900 in Hell und Dunkel. Auf der Basis zeigen die Bilder den Fehler, nach der Änderung die wieder geöffnete gespeicherte Eingabe.
