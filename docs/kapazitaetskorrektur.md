# Kapazität einer veröffentlichten Schicht korrigieren

Entscheidungsvorlage zu [#235](https://github.com/Vemoro/crew/issues/235). Auf dem geprüften Anwendungsstand `1d80b23c931f749135506a7f0fe6fce9e43c6c11` kann die Dispo die Platzanzahl nur im Entwurf ändern. Die Vorlage prüft die Korrektur an einer veröffentlichten Schicht sowie ihre Folgen auf einem getrennten Anzeigenstand. Die Umsetzung für veröffentlichte Schichten in Crew wird in [#404](https://github.com/Vemoro/crew/issues/404) verfolgt.

## Empfehlung

Erlaube der Dispo für veröffentlichte, noch nicht begonnene Pool- und Einladungsschichten eine Änderung der Platzanzahl an derselben Schicht. Die Maske zeigt belegte und freie Plätze zum Zeitpunkt der Bestätigung. Sie sendet den angezeigten Besetzungsstand mit. Nach einer zwischenzeitlichen Änderung zeigt sie die aktuelle Belegung und die erneut zu prüfende Eingabe. Entscheidung und Mindestwert sind in [#404](https://github.com/Vemoro/crew/issues/404) festgehalten.

Die neue Platzanzahl beträgt mindestens einen Platz sowie mindestens die Summe der namentlichen Einteilungen und archivierten anonymen Plätze. Bei abgesenkter Kapazität bis zur bestehenden Belegung bleiben die Einteilungen bestehen. Die geplante Vergütung je Person bleibt erhalten. Änderungen einer veröffentlichten Vergütung behandelt [#236](https://github.com/Vemoro/crew/issues/236).

| Variante | Schicht, Einteilungen, Antworten und Vergütung | Einsatzbereich |
| --- | --- | --- |
| Plätze derselben Schicht korrigieren | Dieselbe ID sowie unveränderte Einteilungen, Fragebögen, Antworten und Pauschale. | Geänderte Platzanzahl am bestehenden Termin. |
| Zusatzschicht anlegen | Neue ID mit eigenen Einteilungen, Antworten und ausdrücklich festgelegter Vergütung. Die Originalschicht und ihr Betrag bleiben erhalten. | Weiterer Bedarf für einen getrennten Termin oder andere Anforderungen. |
| Verknüpften Nachfolgetermin anlegen | Der alte Termin erhält seinen eigenen Abschluss und bewahrt Antworten, Einteilungen und Betrag im Verlauf. Der Nachfolger beginnt als neuer Entwurf. | Tatsächlich verlegter Termin. Crew verlangt einen geänderten Zeitraum. Die Dispo prüft Antworten und Einteilungen am Nachfolger neu. [Umsetzung #383](https://github.com/Vemoro/crew/pull/383) |

## Gleichzeitige Änderungen

Der Prototyp verwendet dieselbe serialisierte Schreibtransaktion wie die Einteilung. Die Korrektur prüft den Besetzungsstand, die aktuelle Belegung, Rücknahme und Beginn. Für die spätere Umsetzung empfiehlt die Vorlage, beim Einteilen zusätzlich zur bisherigen Rückmeldungsrevision den angezeigten Besetzungsstand zu prüfen. Nach einer Änderung bestätigt die Dispo auf aktualisierter Grundlage. Ein bereits erfolgreicher Wiederholungsversuch für dieselbe Einteilung soll weiterhin wirkungsgleich sein.

| Schreibreihenfolge | Ergebnis der Probe |
| --- | --- |
| Einteilung zuerst | Die bestätigte Belegung steigt. Eine parallel geöffnete Korrektur auf der alten Revision wird abgewiesen. Mit frischer Revision bleibt eine Korrektur oberhalb der Belegung möglich. |
| Kapazitätskorrektur zuerst | Die geprüfte Absenkung auf die tatsächliche Belegung greift. Das parallel geöffnete Einteilungsformular ist veraltet. Auch bei frischem Stand verhindert die Vollbelegung die Einteilung. Eine spätere Erhöhung ermöglicht eine Einteilung auf dem aktuellen Stand. |
| Mindestwert, Rücknahme oder Beginn | Die Korrektur wird abgewiesen. Die gespeicherten Plätze und Rückmeldungen bleiben erhalten. |

Die [synthetische PostgreSQL-Probe](https://github.com/Vemoro/crew/tree/a00337c7471eb00c24e485e198fb358aff431314/fachproben/kapazitaet-main) hält die jeweils erste Transaktion vor dem Commit. PostgreSQL bestätigt, dass die zweite Verbindung auf sie wartet. Nach dem Commit prüft der zweite Schreibvorgang die neue Revision. Die Fälle enthalten benannte sowie archivierte anonyme Plätze und erhalten Antworten, bereits zugesagte Einteilungen und Pauschale. Der [Test des verknüpften Nachfolgetermins](../test/shift-replacement.test.ts) und der [Test der manuellen Rücknahme mit separat angelegter Schicht](../test/shift-replacement-workflow.test.ts) bestätigen die vorhandenen Alternativen auf derselben Basis.

## Öffentliche Freigaben

Der historische Kombinationsstand von [PR #221](https://github.com/Vemoro/crew/pull/221) bei `bbec21e6eac060ff227e61b46114c1439a376641` bietet bereits Crew-Links für freigegebene Anzeigen. Dieser Stand ist ungemergt. Die Probe auf main deckt die Besetzung und die Alternativen ohne öffentlichen Anzeigenweg ab.

Bei weiterhin freien Plätzen zeigt der öffentliche Link auf dem Kombinationsstand den Stand „Freie Plätze bei der Freigabe“. Die Dispo prüft veränderte Zahlen vor einer neuen Freigabe. Bei der Absenkung auf die aktuelle Belegung wird der Link in derselben Transaktion als voll belegt geschlossen. Eine spätere Erhöhung lässt den alten Link geschlossen. Für ein neues Angebot nach Vollbelegung empfiehlt die Vorlage eine ausdrückliche neue Freigabe. Der Kombinationsstand erlaubt die ausdrückliche Anlage einer neuen URL aus der bisherigen Freigabe, sofern ihre Angaben wieder passen. Die künftige Umsetzung der Kapazitätskorrektur muss festlegen, ob dafür zusätzlich eine neue fachliche Freigabe nötig ist.

Die [historische synthetische Probe](https://github.com/Vemoro/crew/blob/09cac7c30adcce7fb0564563e2b308e2a2c1724b/fachproben/kapazitaetsprobe.ts) wurde auf genau diesem Kombinationsstand mit Bun 1.4.5 und einer temporären PostgreSQL-18-Datenbank wiederholt. Bei freien Plätzen blieb der Link mit HTTP 200 erreichbar. Vor der Absenkung von drei auf zwei Plätze lieferte er HTTP 200. Die Probe erhöhte ohne Zwischenaufruf auf vier Plätze. Nach Neustart lieferte der alte Link HTTP 410 mit dem gespeicherten Schließgrund `filled`. Der [separate Test des geschützten Nachbesetzungswegs](https://github.com/Vemoro/crew/blob/bbec21e6eac060ff227e61b46114c1439a376641/test/interest-revision.test.ts#L116-L127) bestätigt auf demselben Git-Stand, dass berechtigtes Personal bei Vollbelegung im Portal Interesse melden kann. Eine Zusatzschicht oder ein Ersatztermin brauchen jeweils eine eigene geprüfte Anzeigenfassung.
