# Kapazität einer veröffentlichten Schicht korrigieren

Entscheidungsvorlage zu [#235](https://github.com/Vemoro/crew/issues/235). Ausgangspunkt ist `adc13183ea964224fcccb6022c39d03f16325c8f`. Für den Anzeigenlink verwendet die Probe den offenen Stack [#221](https://github.com/Vemoro/crew/pull/221) bei `bbec21e6eac060ff227e61b46114c1439a376641`.

## Empfehlung

Erlaube der Dispo für offene, noch nicht begonnene Pool- und Einladungsschichten eine Änderung der Platzanzahl an derselben Schicht. Die Maske zeigt belegte und freie Plätze zum Zeitpunkt der Bestätigung. Sie sendet den angezeigten Besetzungsstand mit und zeigt bei einer zwischenzeitlichen Änderung die aktuelle Belegung und die erneut zu prüfende Eingabe. Übernimm die Entscheidung und den Mindestwert in ein eigenes Umsetzungsissue.

Die neue Platzanzahl beträgt mindestens einen Platz und mindestens die Summe der namentlichen Einteilungen und archivierten anonymen Plätze. Eine zusätzliche Schicht eignet sich für einen weiteren Termin oder getrennte Anforderungen. Ein verknüpfter Nachfolgetermin eignet sich für einen tatsächlich ersetzten oder abgesagten Einsatztermin. Für eine geänderte Platzanzahl am selben Termin hält die Korrektur den bestehenden Besetzungsvorgang zusammen.

| Variante | Schicht, Einteilungen, Antworten und Vergütung | Öffentliche Anzeige und Nachbesetzung |
| --- | --- | --- |
| Platzanzahl an derselben Schicht korrigieren | Dieselbe ID sowie unveränderte Einteilungen, Fragebögen und Antworten. Der Betrag je Person bleibt erhalten. | Bei weiterhin freien Plätzen bleibt die freigegebene Momentaufnahme lesbar. Bei Vollbelegung schließt der öffentliche Link. Berechtigtes Personal kann sich im geschützten Portal für die Nachbesetzung vormerken. |
| Zusatzschicht | Neue ID mit eigenen Einteilungen, Antworten und ausdrücklich festgelegter Vergütung. Die Originalschicht und ihr Betrag bleiben erhalten. | Der Anzeigenstand der Originalschicht bleibt an deren Belegung gebunden. Die Zusatzschicht braucht eine eigene geprüfte und eindeutig zuordenbare Fassung. Geschütztes Nachbesetzungsinteresse gilt jeweils für die gewählte Schicht. |
| Verknüpfter Nachfolgetermin | Neue ID und eigene Vergütung. Der alte Termin erhält seinen eigenen Abschluss und bewahrt alte Antworten, Einteilungen und Betrag im Verlauf. Die Dispo prüft neue Antworten und Einteilungen für den Nachfolger. | Nach Rücknahme schließt der alte Link. Der Nachfolger erhält bei Bedarf eine separat freigegebene Anzeige und seinen eigenen Nachbesetzungsweg. Die alte URL zeigt nur den Abschluss. |

## Gleichzeitige Änderungen

Die Platzänderung verwendet dieselbe serialisierte Schreibtransaktion wie die Einteilung. Sie prüft darin den Besetzungsstand, die aktuelle Belegung und den Beginn. Die Einteilung verwendet zusätzlich zur vorhandenen Revision der Rückmeldung den angezeigten Besetzungsstand. Damit wird nach einer Korrektur neu bestätigt, auch wenn durch eine Erhöhung inzwischen genug Plätze frei sind.

| Vorgang | Ergebnis der vorgeschlagenen Regel |
| --- | --- |
| Einteilung wird zuerst gespeichert | Die Kapazitätskorrektur mit dem alten Besetzungsstand schlägt fehl. Eine frisch bestätigte Korrektur respektiert die erhöhte Belegung. |
| Absenkung wird zuerst gespeichert | Die alte Einteilung scheitert am Besetzungsstand. Bei noch immer voller Schicht scheitert auch die frische Einteilung an der Belegung. Das Interesse für die Nachbesetzung bleibt erhalten. |
| Erhöhung wird zuerst gespeichert | Eine Einteilung mit altem Besetzungsstand schlägt fehl. Das neu geöffnete Formular kann bei weiterhin vorliegendem Interesse und erfüllten Anforderungen einteilen. |
| Die Schicht ist begonnen oder zurückgenommen | Die Platzanzahl bleibt erhalten. |

Heute übermittelt das Einteilungsformular die Revision der Rückmeldung. Der Prototyp ergänzt die Prüfung des angezeigten Besetzungsstands vor der Einteilung. Ein Wiederholungsversuch für dieselbe bereits bestätigte Person und dieselbe Rückmeldungsrevision bleibt wirkungsgleich. In der Probe stieg die Besetzungsrevision beim Wiederholungsversuch kein zweites Mal. [Aktuelle Einteilung](https://github.com/Vemoro/crew/blob/adc13183ea964224fcccb6022c39d03f16325c8f/src/server/planning.ts#L109-L126) · [Schichtdetails der Dispo](https://github.com/Vemoro/crew/blob/adc13183ea964224fcccb6022c39d03f16325c8f/src/views/admin.tsx)

## Öffentliche Freigaben

Bei einer Korrektur mit weiterhin freien Plätzen zeigt ein bereits aktiver Link weiter die beschriftete Momentaufnahme „Freie Plätze bei der Freigabe“. Die Dispo erkennt den veränderten Stand und braucht für eine aktuell ausgeschriebene Zahl eine neue Freigabe. Bei der Absenkung auf die aktuelle Belegung wird der Link in derselben Transaktion als voll belegt geschlossen. Eine spätere Erhöhung lässt den alten Link geschlossen. Für ein neues öffentliches Angebot nach Vollbelegung empfiehlt die Vorlage eine neue ausdrückliche Freigabe, auch wenn dieselbe Zahl freier Plätze wieder erreicht wird. #221 erlaubt in diesem Fall bereits die ausdrückliche Anlage einer neuen URL auf Basis der bestehenden Freigabe, sofern deren Fassung wieder passt. Die strengere Freigaberegel gehört zur späteren Umsetzung.

Für geschlossene öffentliche Links empfiehlt die Vorlage den bestehenden Schließhinweis. Der Hinweis „Für die Nachbesetzung vormerken“ erscheint für berechtigtes Personal im geschützten Angebot der vollen Schicht. Die Dispo prüft externe Sichtbarkeit und Schließung über den manuellen Kanalstatus. [Öffentliche Lesesicht](https://github.com/Vemoro/crew/blob/bbec21e6eac060ff227e61b46114c1439a376641/src/views/public-advertisement.tsx#L41-L54) · [Freigabe einer URL](https://github.com/Vemoro/crew/blob/bbec21e6eac060ff227e61b46114c1439a376641/src/server/public-advertisements.ts#L48-L66) · [Nachbesetzung im Personalportal](https://github.com/Vemoro/crew/blob/bbec21e6eac060ff227e61b46114c1439a376641/src/views/staff.tsx#L261-L267) · [Vorgänge im Anzeigenkanal](https://github.com/Vemoro/crew/issues/216)

## Synthetische Probe

- Je eine Pool- und Einladungsschicht mit einer namentlichen und einer anonymen Besetzung sowie weiterem Interesse. Von vier auf fünf und danach auf drei Plätze korrigiert. Die Absenkung auf einen Platz und eine Korrektur mit altem Besetzungsstand wurden abgewiesen. Antworten, Identität, Belegung und 80,00 € je Person blieben erhalten.
- Einteilung vor Korrektur und Korrektur vor Einteilung wurden getrennt ausgeführt. Eine dritte Probe zeigte, dass nach Erhöhung ein altes Einteilungsformular mit der zusätzlichen Prüfung scheitert und das frische Formular einteilt. Beginn und Rücknahme sperrten die Korrektur.
- Bei freien Plätzen blieb der öffentliche Link nach zwischenzeitlicher Erhöhung geöffnet und zeigte die unveränderte Momentaufnahme. Vor der Absenkung von drei auf zwei Plätze lieferte er HTTP 200. Die Probe erhöhte ohne Zwischenaufruf auf vier Plätze. Nach Neustart lieferte derselbe Link HTTP 410, der gespeicherte Grund war `filled`.

Die Probe lief mit Bun 1.4.5 und einer temporären PostgreSQL-18-Datenbank. Sie verwendet für die vorgeschlagene Änderung einen separaten SQL-Prototyp und ruft die vorhandene Einteilung und Anzeigenfunktionen des genannten Stands direkt auf. Zur Wiederholung lege die [Probendatei](https://github.com/Vemoro/crew/blob/09cac7c30adcce7fb0564563e2b308e2a2c1724b/fachproben/kapazitaetsprobe.ts) in ein Geschwisterverzeichnis des Checkouts `crew-r35-oeffentliche-anzeige`. Baue den Checkout und führe von dort `bun ../<probe>/kapazitaetsprobe.ts` mit `CREW_TEST_DATABASE_URL` für eine separate Testinstanz aus. Die Probe erstellt und entfernt ihre eigene Testdatenbank. [Installations- und Buildbefehle für Prüfungen](entwicklung.md#befehle-und-screenshot-workflow)
