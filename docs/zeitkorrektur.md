# Zeitänderungen an veröffentlichten Schichten

Entscheidungsvorlage zu [#211](https://github.com/Vemoro/crew/issues/211). Der heutige Ablauf ist auf Basis [7c981cd](https://github.com/Vemoro/crew/commit/7c981cd5318f362640d20fe0594b54ede1df2f9e) geprüft. Ein verknüpfter Nachfolgetermin ist ein Vorschlag für eine eigene Umsetzung.

## Empfehlung

Ergänze die bestehende Rücknahme und Vorlagenübernahme um eine ausdrücklich angelegte Nachfolgeschicht mit eigener Kennung. Der alte Termin, Einladungen, Antworten, Einteilungen und anonyme Altbesetzungen bleiben bei der alten Schicht. Die neue Schicht beginnt als Entwurf mit dem neuen Termin und ohne Belegung. Die Dispo prüft und veröffentlicht sie für den vorgesehenen Empfängerkreis. Für eine verbindliche Zusage zum neuen Termin sind erneut Interesse und Einteilung nötig.

| Weg | Bedienung und Folgen |
| --- | --- |
| Rücknahme und Neuanlage aus Vorlage | Heute möglich. „Als Vorlage verwenden“ übernimmt fachliche Angaben wie Kapazität, Vergütung, Anforderungen und Fragen. Die Dispo erfasst Zeiten und Empfängerkreis neu. In Crew fehlt die dauerhafte Beziehung zwischen Vorgänger und Nachfolger. |
| Verknüpfte Nachfolgeschicht | Gleiche Grenzen für Zusagen. Crew kann der Dispo den Vorgänger und den neuen Entwurf dauerhaft zeigen. Berechtigtes Personal kann beide Termine auseinanderhalten. Bei Einladungsschichten entscheidet die Dispo erneut über jede Einladung. |
| Korrektur des bestehenden Angebots | Könnte bei einem unberührten Angebot Aufwand sparen. Crew müsste unter der gemeinsamen Schreibsperre sicherstellen, dass keine Einladungen, Rückmeldungen, Belegungen oder relevante Anzeigenfreigaben vorliegen. Eine eigene Angebotsrevision müsste alte Interessen- und Einteilungsformulare abweisen. Ein gespeicherter Link würde danach einen anderen Termin zeigen. |

Die Schichtanlage speichert Beginn und Ende. Der Veröffentlichungsdialog zeigt den Termin. Die Einsatzkorrektur ändert Ort und Hinweise. Rücknahme ist bis zum Schichtbeginn möglich. Nach Beginn bleibt der Solltermin erhalten. Tatsächlich geleistete Zeiten sind eine eigene Aufgabe. [Schichtvorlage](https://github.com/Vemoro/crew/pull/327) · [Termin im Veröffentlichungsdialog](https://github.com/Vemoro/crew/pull/322) · [Ist-Zeiten](https://github.com/Vemoro/crew/issues/166)

Ab Schema 16 lässt sich auch der Einsatzname korrigieren. Crew zeigt bei bereits begonnenen oder zurückgenommenen Schichten den Namen, der vor der Änderung galt. [Namenskorrektur #89](https://github.com/Vemoro/crew/issues/89)

## Geprüfter Ablauf für Personal und Dispo

**Pool-Schicht „Aufbau“ am 3. Januar 2099.** Mira ist für 80 Euro eingeteilt. Ein weiterer Platz ist aus dem Altbestand anonym belegt und Kim hat Interesse gemeldet. Die Dispo sieht Einsatz, Termin und zwei von drei belegten Plätzen in der Rücknahmebestätigung. Nach der Rücknahme bleiben ursprünglicher Termin und benannte Rückmeldungen in der Dispo-Historie. Der anonyme Platz bleibt gespeichert. Seine Anzeige im Verlauf ist Gegenstand von #90. Mira und Kim sehen den alten Termin am bereits gespeicherten Detail-Link mit dem Rücknahmestatus. Eine unbeteiligte Person erhält HTTP 404. Alte POSTs für Interesse und Einteilung scheitern, die bisherigen Antworten bleiben erhalten. Miras erwartete Vergütung sinkt von 140 auf 60 Euro, weil nur der bestätigte Einlass am Folgetag zählt. [Rücknahmedialog](https://github.com/Vemoro/crew/pull/377) · [Historische Belegung](https://github.com/Vemoro/crew/issues/90) · [Gespeicherter Link](https://github.com/Vemoro/crew/issues/234)

Die Dispo legt über „Als Vorlage verwenden“ einen neuen Aufbau am 4. Januar an. Im Pool ist er nach Veröffentlichung als separates Angebot mit null Belegung sichtbar. Mira meldet erneut Interesse. Ihre Einteilung scheitert zuerst am nur bis zum 3. Januar gültigen Staplerschein. Nach Einreichung und Prüfung des verlängerten Nachweises scheitert sie an der Überschneidung mit dem Einlass. Erst nach Freigabe des kollidierenden Platzes gelingt die neue Einteilung. Die erwartete Vergütung beträgt dann 80 Euro. Ein angebotener Nachfolgelink wäre eine zusätzliche Verbindung zwischen diesen beiden Schichten. Die neue Einteilung bleibt eine eigene Entscheidung.

**Einladungsschicht „Technik“ am 5. Januar 2099.** Kim sieht die Einladung zum Vormittag. Die Dispo sieht Kims Namen am alten Termin. Nach der Rücknahme zeigt der gespeicherte Detail-Link Kim weiterhin den alten Termin und den Rücknahmestatus. Der neue Nachmittagstermin hat einen leeren Einladungskreis. Erst eine erneut gespeicherte Einladung gibt Kim Zugriff auf das neue Angebot. Ein anderes Poolkonto erhält davon weder Termin noch Detail-Link. Im Vorschlag gilt dieselbe Prüfung auch für einen Nachfolgelink am alten Rücknahmedetail.

**Schichtbeginn.** Beim bereits begonnenen Termin weist die Datenbank die Rücknahme ab. Ein verknüpfter Ersatzablauf muss dieselbe zeitliche Grenze in der Schreibtransaktion prüfen.

Die synthetische Probe führt Anlage aus Vorlage, Veröffentlichung, Einladung, Interesse, Einteilung, Freigabe und Rücknahme über die heutigen HTTP-Aufrufwege gegen PostgreSQL aus.

```sh
bun test test/shift-replacement-workflow.test.ts
```

Setze dafür `CREW_TEST_DATABASE_URL` auf eine getrennte PostgreSQL-Testinstanz. [Crew-Prüfumgebung](entwicklung.md#befehle-und-screenshot-workflow)

## Kalender und Anzeigen

Der Kalenderdownload ist in dieser Zielbasis noch offen. Auf dem separaten [Kombinationsstand 11b89eb](https://github.com/Vemoro/crew/commit/11b89eb1c991c6e4b3e94588273cfc5c923b8fd9) enthielt die zuvor abgerufene Datei weiterhin den 3. Januar. Nach der Rücknahme lieferte das alte HTML-Detail weiter HTTP 200, der alte Kalenderabruf HTTP 404. Der neue Abruf blieb auch nach der Interessenmeldung gesperrt. Erst nach neuer Einteilung enthielt die neue Datei den 4. Januar und eine eigene Kennung. Geprüft wurde der Abruf als berechtigtes Konto, einschließlich Rücknahme, erneuter Interessenmeldung und Einteilung. Ein Kalender-Import wurde nicht erprobt. Eine bereits übertragene statische Datei erhält aus Crew keine Aktualisierung. Bis zu einer eigenen Kalenderfunktion braucht das Personal eine klare Mitteilung zum alten und zum neuen Termin. [Kalenderaufgabe](https://github.com/Vemoro/crew/issues/39) · [Gemeinsame Kalenderprüfung](https://github.com/Vemoro/crew/issues/234#issuecomment-8119125167)

Ein neuer Termin braucht im vorgeschlagenen Anzeigenablauf einen getrennten Anzeigenentwurf und eine ausdrückliche Fassungsfreigabe je Kanal. Die Dispo muss eine bereits veröffentlichte Fassung zum alten Termin im jeweiligen Portal korrigieren oder schließen können. Ob und wie ein Adapter diese Änderung an ein Anzeigenportal überträgt, ist eine eigene Aufgabe. Öffentlicher Crew-Link und Portalstatus folgen den gesonderten Entscheidungen zum Anzeigenablauf. [Anzeigenkonzept](https://github.com/Vemoro/crew/issues/170) · [Interner Entwurf](https://github.com/Vemoro/crew/issues/184) · [Fassungsfreigabe](https://github.com/Vemoro/crew/issues/202) · [Portalstatus](https://github.com/Vemoro/crew/issues/216) · [Öffentlicher Link](https://github.com/Vemoro/crew/issues/217)

## Nächster Umsetzungsschritt

1. Rücknahme und Anlage der Nachfolgeschicht in einer Transaktion speichern. Der Vorgänger muss weiterhin veröffentlicht, offen und vor seinem Beginn sein. Verknüpfe den neuen Entwurf eindeutig mit dem Vorgänger. Eine wiederholte Übermittlung derselben Aktion liefert dieselbe Nachfolge. Eine konkurrierende Aktion mit einem anderen Termin muss auf dem aktuellen Stand neu entschieden werden.
2. In der Bestätigung die Besetzungsrevision und die angezeigten Interessen absichern. Einteilungen, Platzfreigaben und Einladungen ändern bereits die Besetzungsrevision. Neue Interessen können hinzukommen, ohne sie zu ändern. Prüfe deshalb unter der bestehenden Schreibsperre zusätzlich die Menge und Revisionen der angezeigten Rückmeldungen. Hat sich die Übersicht geändert, zeige die aktuelle Besetzung und verlange eine neue Bestätigung. Alte Interessen- und Einteilungsformulare für den Vorgänger scheitern nach der Rücknahme am Status der alten Schicht. Für den Nachfolger sind eigene Formulare erforderlich.
3. Beide Termine und den Status des neuen Entwurfs in der Dispo zeigen. Personal sieht die Rücknahme. Den Termin und Link des Nachfolgers zeigt Crew erst bei aktueller Berechtigung für dieses veröffentlichte Angebot. Ein alter Einladungsbezug berechtigt nur zum berechtigten Altverlauf. Ob die Dispo bisher Eingeladene gesammelt für neue Einladungen auswählen kann, bleibt eine eigene Bedienentscheidung.
4. Vor einer produktiven Nutzung klären, wie die Dispo betroffene Personen erreicht, die Crew zwischen Veröffentlichung und Beginn nicht öffnen. Der erste Beitrag verbindet beide Schichten im Portal. Benachrichtigung, Kalenderaktualisierung und Schreiben an ein Anzeigenportal brauchen eigene Abnahmen.
