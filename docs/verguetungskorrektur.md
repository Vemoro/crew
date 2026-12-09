# Vergütung einer veröffentlichten Schicht korrigieren

Entscheidungsvorlage zu [#236](https://github.com/Vemoro/crew/issues/236). Ausgangspunkt ist `adc13183ea964224fcccb6022c39d03f16325c8f`. Für die öffentliche Freigabe und den Crew-Link verwendet die Probe den offenen Stack [#213](https://github.com/Vemoro/crew/pull/213) · [#221](https://github.com/Vemoro/crew/pull/221).

## Empfehlung

Vor der ersten gespeicherten Rückmeldung kann die Dispo den Betrag einer künftigen, weiterhin veröffentlichten Schicht nach einer Vorschau korrigieren. Die Vorschau zeigt bisherigen und neuen Betrag je Person. Der Schreibvorgang prüft in der bestehenden serialisierten Transaktion die Angebotsrevision, den Status und ob inzwischen eine Antwort vorliegt. Die Revision steigt bei jeder fachlichen Änderung, auch wenn ein späterer Betrag wieder dem früheren entspricht. Das Personal bestätigt ein geändertes Angebot ausdrücklich über das neu geöffnete Formular. Gespeicherte Einteilungen für andere Schichten behalten ihre Beträge.

Sobald Interesse oder eine andere frühere Antwort vorliegt, bleibt der Betrag an der bestehenden Schicht erhalten. Das gilt auch nach Rückzug einer Antwort. Falls der Betrag für denselben Bedarf zwingend geändert werden muss, führt die Dispo den Korrekturbedarf als verknüpftes Ersatzangebot mit eigener Einwilligung und eigener Einteilung. Sind bereits Personen eingeteilt, klärt die Dispo deren bestehende Zusage vor dem Ersatz. Kapazität und Überschneidungen sind beim Wechsel erneut zu prüfen. Das alte Angebot bleibt mit seiner Identität, seinem Betrag und seiner Rückmeldung nachvollziehbar. Neue Interessierte brauchen im Ersatzangebot eine eindeutige Zuordnung; die Dispo muss dabei auch den Bewerbungsweg für die alte Fassung schließen. Entwicklung und Entscheidung über Ersatzangebote gehören in eine eigene Aufgabe.

| Zeitpunkt | Erhöhung oder Absenkung |
| --- | --- |
| Künftige Schicht ohne Rückmeldung | In derselben Schicht zulässig. Das Angebot zeigt den korrigierten Betrag und verlangt nach Änderung eine neue Bestätigung. In der erwarteten Vergütung erscheint der Betrag erst nach Einteilung. |
| Interesse oder frühere Antwort gespeichert | Die alte Rückmeldung behält Betrag und Schichtbezug. Für veränderte Konditionen ist ein verknüpftes Angebot mit neuer Rückmeldung möglich. |
| Einteilung bestätigt | Die bestehende Zusage und die erwartete Vergütung bleiben beim vereinbarten Betrag. Ein Wechsel zu neuen Konditionen braucht eine ausdrückliche Zustimmung und eine neue Einteilung. |
| Schicht begonnen oder zurückgenommen | Der vorhandene Betrag bleibt als früherer Stand nachvollziehbar. Etwaige Abrechnungskorrekturen gehören zur dafür vorgesehenen Integration. |

Eine versionierte Zustimmung direkt in derselben Schicht wäre eine spätere Alternative zum Ersatzangebot. Dafür müsste Crew pro Antwort und Einteilung den akzeptierten Betrag speichern, übergangsweise mehrere Beträge in derselben Schicht darstellen und offene Zustimmungen von bestehenden Zusagen unterscheiden. Der heutige Export liest `shift_cents` aus der Schicht. Mit dem empfohlenen Ersatzangebot führt er den früheren Betrag weiterhin unter der alten Schicht-ID. [Personenexport](https://github.com/Vemoro/crew/blob/adc13183ea964224fcccb6022c39d03f16325c8f/src/cli/people.ts#L17-L28) · [Vergütung im Personalportal](https://github.com/Vemoro/crew/blob/adc13183ea964224fcccb6022c39d03f16325c8f/src/views/staff.tsx#L173-L190)

## Alte Formulare und konkurrierende Aktionen

- **Korrektur vor Interessenmeldung.** Das alte Formular mit Betrag A und alter Angebotsrevision scheitert. Crew zeigt das aktuelle Angebot B mit dem Hinweis „Die Vergütung wurde geändert. Prüfe den aktuellen Betrag.“ Erst ein erneuter Versand mit der aktuellen Revision kann Interesse speichern. Die Antworten aus dem früheren Formular bleiben ungespeichert.
- **Interessenmeldung vor Korrektur.** Die gespeicherte Antwort sperrt die Korrektur an dieser Schicht. Das Interesse gilt weiter für A. Die Dispo sieht den Hinweis auf vorhandene Rückmeldungen und kann bei Bedarf den gesonderten Ersatz abstimmen.
- **Einteilung vor Korrektur.** Die Einteilung gilt für A. Eine vorhandene Antwort sperrt bereits die direkte Korrektur und die gespeicherte Einteilung bleibt erhalten.
- **Korrektur vor Einteilung.** Die Korrektur auf B ist nur vor Antworten möglich. Ein bei A geöffnetes Einteilungsformular mit gültiger Antwort kann daher mit derselben Schicht keine erfolgreiche Korrektur erleben. Die Probe reicht zusätzlich eine alte Angebotsrevision gegen ein nachträglich eingegangenes B-Interesse ein. Dieser Vorgang scheitert, die Dispo kann mit dem aktuell geöffneten B-Formular einteilen. Die Einteilung prüft weiterhin die Revision der konkreten Antwort.

## Öffentliche Freigaben

Eine Anzeigenfreigabe enthält eine separat eingegebene Vergütungsbeschreibung. Der Anzeigenlink gibt die gespeicherte Fassung aus. Für eine korrigierte öffentliche Vergütung zieht die Dispo die alte Fassung zurück, prüft die Angaben der neuen Fassung und bestätigt deren Freigabe ausdrücklich. Bei der späteren Implementierung soll die Betragskorrektur einen vorhandenen Crew-Link vor der Freigabe des neuen Betrags schließen. Der externe Kanal bleibt als noch zu schließender oder zu korrigierender Vorgang sichtbar, bis die Dispo den öffentlichen Stand dort bestätigt. Der alte Anzeigenstand bleibt intern erhalten. [Freigabe einer konkreten Fassung](https://github.com/Vemoro/crew/pull/213) · [Externer Anzeigenstatus](https://github.com/Vemoro/crew/issues/216)

## Synthetische Probe

Auf dem Stand von #221 `bbec21e6eac060ff227e61b46114c1439a376641` prüfte ein isolierter SQL-Prototyp die Angebotsrevision. Mit A = 80,00 € und B = 95,00 € oder 65,00 € deckte die Probe beide Korrekturrichtungen, beide Schreibreihenfolgen für Interesse und Einteilung, den Wechsel A → B → A, Beginn und Rücknahme ab. Das Personalportal zeigte 80,00 € in der bestätigten alten Schicht und in der Vergütungsschätzung. Der Export enthielt 8000 Cent für die alte Einteilung und 9500 Cent für die separate neue Rückmeldung. Nach zusätzlicher Einteilung zu 95,00 € zeigte die Summe 175,00 €.

Vor Rückzug lieferte der alte öffentliche Link auch nach einer Änderung des Crew-Betrags weiterhin HTTP 200 mit „80 EUR je Schicht“. Nach Rückzug lieferte er HTTP 410. Eine neue freigegebene Fassung lieferte unter einer neuen Referenz HTTP 200 mit „95 EUR je Schicht“. Die Probe entscheidet über die künftigen Arbeitsregeln. Die Anwendung erhält über diesen Doku-PR keinen neuen Schreibweg.

Zur Wiederholung lege die [Probendatei](https://github.com/Vemoro/crew/blob/5d5026c10a1fd58bb2657c18ac8cd1ed08826761/fachproben/verguetungsprobe.ts) in ein Geschwisterverzeichnis des Checkouts `crew-r35-oeffentliche-anzeige`. Baue den Checkout und führe von dort mit Bun 1.4.5 `bun ../<probe>/verguetungsprobe.ts` aus. `CREW_TEST_DATABASE_URL` verweist auf separates Test-PostgreSQL. Die Probe erstellt und entfernt ihre eigene Testdatenbank und ihren temporären Personenexport.
