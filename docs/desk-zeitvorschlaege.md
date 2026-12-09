# Desk-Reservierungen als Zeitvorschläge prüfen

Entscheidungsvorlage zu [#195](https://github.com/Vemoro/crew/issues/195). Geprüft auf Desk `282dead1057844dc655871c700d76bb8153c6aac` und Crew `adc13183ea964224fcccb6022c39d03f16325c8f`. [Crew #50](https://github.com/Vemoro/crew/issues/50) behandelt den Projektbezug am Einsatz.

## Entscheidungsvorschlag

Die Dispo übernimmt Schichtzeiten vorerst manuell aus Desks Wochenplanung. Ein späterer lesender Adapter kann Zeitvorschläge unterstützen, wenn der Betreiber den Abruf projektübergreifender Daten ausdrücklich für diesen Fall erlaubt und den passenden Crew-Einsatz auswählt. Wo diese Freigabe fehlt, braucht es zuerst einen projektscharfen Desk-Vertrag. Desks Suche in der Wochenplanung filtert bereits geladene Einträge und eignet sich für den manuellen Übertrag. [Desk-Wochenplanung](https://github.com/Vemoro/desk/blob/282dead1057844dc655871c700d76bb8153c6aac/docs/desk.md#wochenplanung) · [Desk PR #284](https://github.com/Vemoro/desk/pull/284)

## Vertrag und Grenzen

`GET /api/v1/planning/reservations` akzeptiert ein Lesetoken. Das Zeitfenster schließt den Beginn ein und das Ende aus. Eine Reservierung erscheint bei zeitlicher Überschneidung. Endet sie genau zu Beginn des Fensters oder beginnt sie am Fensterende, fehlt sie im Ergebnis. Die Antwort sortiert nach Startzeit und ID. Die Parameter `limit` und `offset` blättern in der projektübergreifenden Liste. Die heutige Abfrage unterstützt keine Einschränkung per Projekt-ID. Ein leerer Ausschnitt kann auch bedeuten, dass das Zielprojekt erst auf einer Folgeseite erscheint. [Desk-Route](https://github.com/Vemoro/desk/blob/282dead1057844dc655871c700d76bb8153c6aac/src/server/api.ts#L116-L119) · [Datenabfrage](https://github.com/Vemoro/desk/blob/282dead1057844dc655871c700d76bb8153c6aac/src/server/stock.ts#L303-L319)

Desk liefert neben Zeiten und Reservierungsstatus auch Projekt- und Ressourcenkennungen und -namen sowie bei Artikelreservierungen den Lagerbezug. Ein Crew-Adapter braucht zur Anzeige nur die Zielprojekt-ID zum Filtern, die Zeiten und gegebenenfalls den Status und die Ressourcenart als Kontext. Die Rohantwort und Daten fremder Projekte gehören weder in die Crew-Ansicht noch in Logs oder dauerhafte Speicher. Die allgemeinen Desk-Leserechte sind für Betreiber mit getrennten Projektberechtigungen kein Ersatz für einen projektscharfen Vertrag. [Desk-Antwortvertrag](https://github.com/Vemoro/desk/blob/282dead1057844dc655871c700d76bb8153c6aac/src/server/contracts.ts#L73-L88) · [Desk-Token](https://github.com/Vemoro/desk/blob/282dead1057844dc655871c700d76bb8153c6aac/src/server/auth.ts#L68-L85)

Offset-Seiten bieten keinen gemeinsamen Schnappschuss. Zwischenzeitliche Änderungen können Einträge verschieben. Ein technischer Fehler, ein ungültiges Antwortformat oder das Erreichen der Offsetgrenze muss als unvollständiger Abruf erkennbar sein. Zwischenergebnisse dürfen in diesem Fall nicht als bestätigt angeboten werden. Auch bei vollständigem Abruf prüft die Dispo Vorschläge vor der Verwendung anhand der aktuellen Planung. [Seitennavigation](https://github.com/Vemoro/desk/blob/282dead1057844dc655871c700d76bb8153c6aac/src/server/api.ts#L164-L168) · [Dokumentierter API-Ablauf](https://github.com/Vemoro/desk/blob/282dead1057844dc655871c700d76bb8153c6aac/docs/desk.md#seitennavigation-der-rest-api)

## Synthetische Vertragsprobe

Die lokale Probe verwendete Desk mit Bun 1.4.5 und PostgreSQL 17. Sie fragte den echten Desk-Handler mit einem synthetischen Lesetoken ab. Das Zeitfenster war der 24. März 2041 von 08:00 bis 12:00 UTC. Jede Seite enthielt höchstens eine Reservierung. Die Probe richtete zwei fiktive Projekte ein und erzeugte keine Crew-Schicht.

| Abruf oder Zustand | Beobachtetes Ergebnis |
| --- | --- |
| Erste Seite, Start 08:00 | Die Antwort enthielt eine Reservierung des anderen Projekts. Sie wurde vor der Vorschlagsausgabe verworfen. |
| Zweite Seite | Die vorgemerkte Artikelreservierung des Zielprojekts ergab 09:00 bis 10:00. Der Lagerort blieb außerhalb des Vorschlags. |
| Dritte Seite | Die feste Personenreservierung des Zielprojekts ergab 10:00 bis 11:00. Der Personenname blieb außerhalb des Vorschlags. |
| Vierte Seite und Zeitgrenzen | Die letzte Seite blieb leer. Zwei Reservierungen am äußeren Zeitfenster berührten dessen Grenze lediglich und erschienen nicht. |
| Vollständiger Scan mit unbekannter Zielprojekt-ID | Das Ergebnis war vollständig und ohne Zieltreffer. |
| Simulierter HTTP 503 auf der dritten Seite | Die Probe hielt den Abruf als unvollständig fest und gab auch die zuvor gefundene Zeit nicht frei. |
| Fehlendes Lesetoken | Der Desk-Handler antwortete mit HTTP 401. |

Der tatsächliche Desk-Vertrag lieferte Zeitstempel mit sechs Stellen nach dem Sekundenpunkt. Die Probe behielt sie im Vergleich bei. Desk-Reservierungen beschreiben vorhandene Planungsbelegungen. Die Dispo erfasst in Crew weiterhin den tatsächlichen Einsatzort, Schichtbezeichnung, Plätze, Vergütung, Anforderungen und Sichtbarkeit. Bei mehreren Crew-Einsätzen zum selben Desk-Projekt wählt sie vor einem späteren Vorschlag den konkreten Einsatz aus.

Der vorhandene Vertrag trägt damit die lokale Probe und einen möglichen Leseadapter unter der genannten Freigabe. Ein projektscharfer Abruf erfordert bei Bedarf eine eigene Desk-Änderung an der oben verlinkten Route und Datenabfrage. Erst dann oder nach ausdrücklich akzeptiertem Abrufumfang folgt eine gesonderte Crew-Adapteraufgabe. Eine produktive Verbindung oder Übernahme von Ressourcen ist damit noch nicht abgenommen.
