# Schichtdetail bei einer parallelen Einteilung

[Aufgabe #309](https://github.com/Vemoro/crew/issues/309)

Basis `6e0aa7590c0615d9c90807bff9d0a1d8d87fac41`, Head `f3bf4c6f7d64acff1cdad38661604f787d4a8d4d`. Die Dispo bestätigt die Rückmeldung in einer zweiten PostgreSQL-Verbindung unmittelbar nach der beobachteten Leseabfrage. Beide Stände verwenden getrennte synthetische Datenbanken und dieselben Testdaten. Die Terminangaben sind fest.

- `pool` und `invite` zeigen den laufenden Abruf einer Pool- beziehungsweise einer Einladungsschicht. Die Basis zeigt „Eingeteilt“ mit null besetzten Plätzen. Im Head zeigt derselbe Abruf „Interesse gemeldet“ mit null besetzten Plätzen.
- `refreshed-pool` und `refreshed-invite` zeigen den folgenden Abruf. In beiden Ständen sind Einteilung und volle Belegung sichtbar. Die zugehörigen Treffpunkthinweise bleiben bei bestätigter Einteilung sichtbar.
- Chromium und WebKit, Desktop 1280 × 1000 und Smartphone 360 × 900 in Hell und Dunkel. Aufnahmen zeigen das geöffnete Detail aus dem gerenderten HTML mit Crew-CSS. Der Browser erhält ausschließlich synthetische Daten.

# Offene Schichten am gewählten Kalendertag

[Aufgabe #358](https://github.com/Vemoro/crew/issues/358)

Basis `6e0aa7590c0615d9c90807bff9d0a1d8d87fac41`, Head `d01476d4f994a85977cb58448b4d436083cfcf73`. Getrennte Datenbanken mit identischen synthetischen Konten, Angeboten und eigener Einteilung.

- `day-before` zeigt alle offenen Angebote. Die Basis wertet noch keinen Tagesfilter aus.
- `day-after` zeigt die unbeschränkte Liste und die Suche für den 25. Oktober 2099 in Europe/Berlin. Die um Mitternacht endende Schicht entfällt. Eine über Mitternacht laufende Schicht und eine Einladung in der letzten Stunde dieses 25-Stunden-Tags erscheinen.
- Chromium und WebKit, Desktop 1280 × 1000 und Smartphone 360 × 900 in Hell und Dunkel. Die Aufnahmen zeigen das gerenderte HTML mit Crew-CSS. Der GET-Formularablauf samt Detail-Link und Rücksetzen wurde getrennt in beiden Browsern ohne Anwendungs-JavaScript verwendet.
