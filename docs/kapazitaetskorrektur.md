# Kapazität einer veröffentlichten Schicht korrigieren

Entscheidungsvorlage zu [#235](https://github.com/Vemoro/crew/issues/235). Ausgangspunkt ist `adc13183ea964224fcccb6022c39d03f16325c8f`. Für den Anzeigenlink verwendet die Probe den offenen Stack [#221](https://github.com/Vemoro/crew/pull/221) bei `bbec21e6eac060ff227e61b46114c1439a376641`.

## Empfehlung

Erlaube der Dispo für offene, noch nicht begonnene Pool- und Einladungsschichten eine Änderung der Platzanzahl an derselben Schicht. Die Maske zeigt belegte und freie Plätze zum Zeitpunkt der Bestätigung. Sie sendet den angezeigten Besetzungsstand mit und zeigt bei einer zwischenzeitlichen Änderung die aktuelle Belegung und die erneut zu prüfende Eingabe. Übernimm die Entscheidung und den Mindestwert in ein eigenes Umsetzungsissue.

Die neue Platzanzahl beträgt mindestens einen Platz und mindestens die Summe der namentlichen Einteilungen und archivierten anonymen Plätze. Bei Vollbelegung können berechtigte Personen weiter Interesse für eine mögliche Nachbesetzung melden. Schicht-ID, Empfängerkreis, bisherige Antworten und Einteilungen, Fragebögen sowie die Vergütung je Person bleiben erhalten. Eine zusätzliche Schicht eignet sich für einen weiteren Termin oder getrennte Anforderungen. Ein verknüpfter Nachfolgetermin eignet sich für einen tatsächlich ersetzten oder abgesagten Einsatztermin. Beide Varianten brauchen eine eigene Auswahl oder Übernahme von Antworten und Einteilungen. Für eine geänderte Platzanzahl am selben Termin entsteht dadurch unnötige Dispo-Arbeit.

## Gleichzeitige Änderungen

Die Platzänderung verwendet dieselbe serialisierte Schreibtransaktion wie die Einteilung. Sie prüft darin den Besetzungsstand, die aktuelle Belegung und den Beginn. Die Einteilung verwendet zusätzlich zur vorhandenen Revision der Rückmeldung den angezeigten Besetzungsstand. Damit wird nach einer Korrektur neu bestätigt, auch wenn durch eine Erhöhung inzwischen genug Plätze frei sind.

| Vorgang | Ergebnis der vorgeschlagenen Regel |
| --- | --- |
| Einteilung wird zuerst gespeichert | Die Kapazitätskorrektur mit dem alten Besetzungsstand schlägt fehl. Eine frisch bestätigte Korrektur respektiert die erhöhte Belegung. |
| Absenkung wird zuerst gespeichert | Eine alte Einteilung wird erneut geprüft. Bei inzwischen voller Schicht bleibt die vorhandene Rückmeldung als Interesse für die Nachbesetzung erhalten. |
| Erhöhung wird zuerst gespeichert | Eine Einteilung mit altem Besetzungsstand schlägt fehl. Das neu geöffnete Formular kann bei weiterhin vorliegendem Interesse und erfüllten Anforderungen einteilen. |
| Die Schicht ist begonnen oder zurückgenommen | Die Platzanzahl bleibt erhalten. |

Heute übermittelt das Einteilungsformular die Revision der Rückmeldung. In der Probe verweigerte der bestehende Einteilungsweg nach der Absenkung bereits wegen Vollbelegung. Der geprüfte Prototyp ergänzt die Prüfung des angezeigten Besetzungsstands vor der Einteilung. [Aktuelle Einteilung](https://github.com/Vemoro/crew/blob/adc13183ea964224fcccb6022c39d03f16325c8f/src/server/planning.ts#L109-L126) · [Schichtdetails der Dispo](https://github.com/Vemoro/crew/blob/adc13183ea964224fcccb6022c39d03f16325c8f/src/views/admin.tsx)

## Öffentliche Freigaben

Bei einer Korrektur mit weiterhin freien Plätzen zeigt ein bereits aktiver Link weiter die beschriftete Momentaufnahme „Freie Plätze bei der Freigabe“. Die Dispo erkennt den veränderten Stand und braucht für eine aktuell ausgeschriebene Zahl eine neue Freigabe. Bei der Absenkung auf die aktuelle Belegung wird der Link in derselben Transaktion als voll belegt geschlossen. Eine spätere Erhöhung lässt den alten Link geschlossen. Für ein neues öffentliches Angebot prüft die Dispo eine neue Fassung. Der geschützte Nachbesetzungsweg und der manuell bestätigte externe Kanalstatus bleiben getrennte Vorgänge. [Öffentliche Lesesicht](https://github.com/Vemoro/crew/blob/bbec21e6eac060ff227e61b46114c1439a376641/src/views/public-advertisement.tsx#L49-L50) · [Vorgänge im Anzeigenkanal](https://github.com/Vemoro/crew/issues/216)

## Synthetische Probe

- Je eine Pool- und Einladungsschicht mit einer namentlichen und einer anonymen Besetzung sowie weiterem Interesse. Von vier auf fünf und danach auf drei Plätze korrigiert. Die Absenkung auf einen Platz und eine Korrektur mit altem Besetzungsstand wurden abgewiesen. Antworten, Identität, Belegung und 80,00 € je Person blieben erhalten.
- Einteilung vor Korrektur und Korrektur vor Einteilung wurden getrennt ausgeführt. Eine dritte Probe zeigte, dass nach Erhöhung ein altes Einteilungsformular mit der zusätzlichen Prüfung scheitert und das frische Formular einteilt. Beginn und Rücknahme sperrten die Korrektur.
- Der öffentliche Link lieferte HTTP 200 vor der Absenkung von drei auf zwei Plätze. Die Probe erhöhte ohne Zwischenaufruf auf vier Plätze. Nach Neustart lieferte derselbe Link HTTP 410, der gespeicherte Grund war `filled`.

Die Probe lief mit Bun 1.4.5 und einer temporären PostgreSQL-18-Datenbank. Sie verwendet für die vorgeschlagene Änderung einen separaten SQL-Prototyp und ruft die vorhandene Einteilung und Anzeigenfunktionen des genannten Stands direkt auf. Zur Wiederholung lege die [Probendatei](https://github.com/Vemoro/crew/blob/ca21b4d6f05503b29a1fd923b6cc4ca682f9f898/fachproben/kapazitaetsprobe.ts) in ein Geschwisterverzeichnis des Checkouts `crew-r35-oeffentliche-anzeige`. Baue den Checkout und führe von dort `bun ../<probe>/kapazitaetsprobe.ts` mit `CREW_TEST_DATABASE_URL` für eine separate Testinstanz aus. Die Probe erstellt und entfernt ihre eigene Testdatenbank.
