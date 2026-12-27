# Ist-Zeiten im Dispo-Verlauf

Basis `2da32d08d5f85735cabd84ab1cdbdbfd90d6f897`. Änderung `574c3b71f73d18dda00672b7b4d3e97c285a118e`, identischer Anwendungscode wie `f39ddfb8a6959e1636db684448fabd4d603bdb1c`.

Die Schichtkarte „Abbau am Abend“ verwendet in beiden Builds dieselben synthetischen Profile, das gleiche Schichtdatum und dieselbe Scrollposition. 1280 × 900 und 360 × 900 in Hell und Dunkel, jeweils Chromium und WebKit, Sprache de-DE, fester Browserzeitpunkt 2. Januar 2029, 10 Uhr UTC und Crew-Zeitzone Europe/Berlin. Die Darstellung der Datumseingaben folgt dem nativen Browserfeld.

Vergleiche je Engine die Dateien `verlauf-*.png`. `formular-*.png` und `zeitfehler-*.png` zeigen die neuen Bedienzustände. Die Browserprobe öffnet per Enter oder Touch, prüft den Tab-Fokus am Desktop, provoziert einen Zeitfehler, korrigiert die Eingabe, speichert und kehrt zum Einsatzverlauf zurück.

Zum Wiederholen starte `bun PFAD/vergleich.ts vorher chromium` im gebauten Basischeckout und `bun PFAD/vergleich.ts nachher chromium` im gebauten Änderungscheckout. Wiederhole mit `webkit`. Verwende Playwright und eine getrennte PostgreSQL-Testinstanz mit `CREW_TEST_DATABASE_URL`.
