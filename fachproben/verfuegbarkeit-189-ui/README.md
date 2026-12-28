# Typische Verfügbarkeit bei Schichtinteressen

Vergleich für [Crew #189](https://github.com/Vemoro/crew/issues/189). Vorher `276ecde34d21ffe1371449765bd296b7fb5e9aa2`, nachher `ef9d32fe8a95883cd9980b2875bb0f41d7f12dc1`. Der Ausgangsbuild `8ce3e1efd668d7bdb2568099340c4538097366ab` enthält den gleichen Anwendungscode wie die Basis. Dazwischen änderte sich nur die Test-Fixture zur zurückgenommenen Schicht.

Die Dispo sieht in beiden Ständen dieselbe veröffentlichte künftige Schicht und dieselben zwei fiktiven offenen Interessen. Die Angabe von Mira enthält einen Zeilenwechsel. Kims Angabe enthält eine lange Zeichenfolge ohne Leerzeichen. Das Menü ist geschlossen. Die Karte wird in allen Aufnahmen an ihrer Oberkante ausgerichtet. Die Laufzeitdaten liegen im Juni 2099.

| Browser | Links vorher, rechts nachher |
| --- | --- |
| Chromium | [Vergleich](kontakt-chromium.png) |
| WebKit | [Vergleich](kontakt-webkit.png) |

Die Einzelaufnahmen zeigen den Schichtabschnitt bei einer Browserbreite von 1280 und 360 CSS-Pixeln, jeweils in Hell und Dunkel. Das [Prüfskript](vergleich.ts) belegt die beiden Profilangaben, die unveränderten Einteilungsaktionen und den Umbruch der langen Angabe ohne horizontalen Überlauf.
