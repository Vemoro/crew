# Platzanzahl veröffentlichter Schichten

Vergleich für [Crew #404](https://github.com/Vemoro/crew/issues/404). Vorher `00043747469aac0e41c42fed3faa00bae9f7465b`, nachher `d870287866186e2f3f3fda948ce8ac72de025ede`. Der Ausgangsbuild `98ab55e41c26cad5224b89d8f31632ee0aaccdde` unterscheidet sich von der Basis in zwei Doku-Dateien. Der Nachher-Build wurde vor dem letzten Commit mit identischem Anwendungscode erstellt.

Die Dispo sieht in beiden Ständen dieselbe fiktive Poolschicht mit zwei belegten von drei Plätzen. Geräte, Browser, Uhr, Theme und gewählte Schicht stimmen überein. Das Skript richtet jede Seite an der Oberkante der Schichtkarte aus. Das Mobilmenü bleibt geschlossen. Die Kontaktbögen für Übersicht und Detail zeigen links vorher und rechts nachher. Bei der Korrektur zeigen sie links das Formular und rechts die Rückmeldung nach einer zwischenzeitlichen Änderung auf vier Plätze.

| Ansicht | Chromium | WebKit |
| --- | --- | --- |
| Dispo-Übersicht | [Vergleich](kontakt-uebersicht-chromium.png) | [Vergleich](kontakt-uebersicht-webkit.png) |
| Dispo-Schichtdetail | [Vergleich](kontakt-detail-chromium.png) | [Vergleich](kontakt-detail-webkit.png) |
| Korrektur geöffnet und Konflikt | [Prüfung](kontakt-korrektur-chromium.png) | [Prüfung](kontakt-korrektur-webkit.png) |

Die Einzelaufnahmen zeigen Desktop bei 1280 × 900 und Smartphone bei 360 × 900 CSS-Pixeln, jeweils in Hell und Dunkel. Das [Prüfskript](vergleich.ts) öffnet das Formular per Tastatur oder Touch und löst den Konflikt mit einer echten Änderung aus einem zweiten Tab aus. Die Schicht zeigt daraufhin die aktuelle Kapazität. Erst nach erneuter Eingabe und Bestätigung speichert Crew.
