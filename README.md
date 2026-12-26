# Schichtdetail bei einer parallelen Einteilung

[Aufgabe #309](https://github.com/Vemoro/crew/issues/309)

Basis `6e0aa7590c0615d9c90807bff9d0a1d8d87fac41`, Head `f3bf4c6f7d64acff1cdad38661604f787d4a8d4d`. Die Dispo bestätigt die Rückmeldung in einer zweiten PostgreSQL-Verbindung unmittelbar nach der beobachteten Leseabfrage. Beide Stände verwenden getrennte synthetische Datenbanken und dieselben Testdaten. Die Terminangaben sind fest.

- `pool` und `invite` zeigen den laufenden Abruf einer Pool- beziehungsweise einer Einladungsschicht. Die Basis zeigt „Eingeteilt“ mit null besetzten Plätzen. Im Head zeigt derselbe Abruf „Interesse gemeldet“ mit null besetzten Plätzen.
- `refreshed-pool` und `refreshed-invite` zeigen den folgenden Abruf. In beiden Ständen sind Einteilung und volle Belegung sichtbar. Die zugehörigen Treffpunkthinweise bleiben bei bestätigter Einteilung sichtbar.
- Chromium und WebKit, Desktop 1280 × 1000 und Smartphone 360 × 900 in Hell und Dunkel. Aufnahmen zeigen das geöffnete Detail aus dem gerenderten HTML mit Crew-CSS. Der Browser erhält ausschließlich synthetische Daten.
