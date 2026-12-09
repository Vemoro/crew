# Desk-Reservierungen als Zeitvorschläge prüfen

Entscheidungsvorlage zu [#195](https://github.com/Vemoro/crew/issues/195). Geprüft auf Desk `282dead1057844dc655871c700d76bb8153c6aac` und Crew `adc13183ea964224fcccb6022c39d03f16325c8f`. [Crew #50](https://github.com/Vemoro/crew/issues/50) behandelt den Projektbezug am Einsatz.

## Entscheidungsvorschlag

Die Dispo übernimmt Schichtzeiten vorerst manuell aus Desks Wochenplanung. Ein späterer lesender Adapter kann Zeitvorschläge unterstützen, wenn der Betreiber den projektübergreifenden Datenabruf ausdrücklich erlaubt. Die Dispo wählt den Crew-Einsatz und bestätigt den eindeutigen Projektbezug aus Desk-Ursprung und Projekt-UUID. Ohne eindeutige Zuordnung bleibt der Übertrag manuell. Wo der Querabruf unzulässig ist, braucht es zuerst einen projektscharfen Desk-Vertrag. Desks Suche in der Wochenplanung filtert bereits geladene Einträge und eignet sich für den manuellen Übertrag. [Desk-Wochenplanung](https://github.com/Vemoro/desk/blob/282dead1057844dc655871c700d76bb8153c6aac/docs/desk.md#L88-L94) · [Desk PR #284](https://github.com/Vemoro/desk/pull/284)

## Vertrag und Grenzen

`GET /api/v1/planning/reservations` akzeptiert ein Lesetoken oder eine gültige Sitzung. Das Zeitfenster schließt den Beginn ein und das Ende aus. Vorgemerkte und feste Reservierungen erscheinen bei zeitlicher Überschneidung. Enden sie genau zu Beginn des Fensters oder beginnen sie am Fensterende, fehlen sie im Ergebnis. Die Antwort sortiert nach Startzeit und ID. `limit` und `offset` blättern in der projektübergreifenden Liste. Eine Einschränkung per Projekt-ID fehlt. Eine volle Rohseite ohne Zieltreffer kann weitere passende Seiten haben. Erst eine leere oder kürzere Rohseite beendet den Durchlauf. [Desk-Route](https://github.com/Vemoro/desk/blob/282dead1057844dc655871c700d76bb8153c6aac/src/server/api.ts#L116-L119) · [Datenabfrage](https://github.com/Vemoro/desk/blob/282dead1057844dc655871c700d76bb8153c6aac/src/server/stock.ts#L303-L319)

Desk liefert Reservierungs-ID, Zeiten und Status, Projekt- und Ressourcenkennungen und -namen, Ressourcenart und Menge. Inventarnummer und Lagerbezug können zusätzlich enthalten sein. Ein Crew-Adapter braucht zur Anzeige nur die Zielprojekt-ID zum Filtern, die Zeiten und gegebenenfalls den Status und die Ressourcenart als Kontext. Die Rohantwort und Daten fremder Projekte gehören weder in die Crew-Ansicht noch in Logs oder dauerhafte Speicher. Die allgemeinen Desk-Leserechte sind für Betreiber mit getrennten Projektberechtigungen kein Ersatz für einen projektscharfen Vertrag. [Desk-Antwortvertrag](https://github.com/Vemoro/desk/blob/282dead1057844dc655871c700d76bb8153c6aac/src/server/contracts.ts#L73-L88) · [Desk-Token](https://github.com/Vemoro/desk/blob/282dead1057844dc655871c700d76bb8153c6aac/src/server/auth.ts#L68-L85)

Offset-Seiten bieten keinen gemeinsamen Schnappschuss. Zwischenzeitliche Änderungen können Einträge verschieben. Ein späterer Adapter behandelt technische Fehler, ungültige Antworten und einen nächsten erforderlichen Offset oberhalb der zulässigen Grenze als unvollständigen Abruf. Zwischenergebnisse dürfen in diesem Fall nicht als bestätigt angeboten werden. Auch bei vollständigem Abruf prüft die Dispo Vorschläge vor der Verwendung anhand der aktuellen Planung. [Seitennavigation](https://github.com/Vemoro/desk/blob/282dead1057844dc655871c700d76bb8153c6aac/src/server/api.ts#L164-L168) · [Dokumentierter API-Ablauf](https://github.com/Vemoro/desk/blob/282dead1057844dc655871c700d76bb8153c6aac/docs/desk.md#seitennavigation-der-rest-api)

## Synthetische Vertragsprobe

Die lokale Probe verwendete Desk mit Bun 1.4.5 und PostgreSQL 17. Sie fragte den echten Desk-Handler mit dem Lesetoken eines synthetischen Admin-Kontos ab. Die Route fordert im Code keine zusätzliche Desk-Rolle. Geprüft wurden das Lesetoken und der abgewiesene anonyme Zugriff. Das Zeitfenster war der 24. März 2041 von 08:00 bis 12:00 UTC. Jede Seite enthielt höchstens eine Reservierung. Die Probe richtete zwei fiktive Projekte ein und erzeugte keine Crew-Schicht. [Authentifizierung](https://github.com/Vemoro/desk/blob/282dead1057844dc655871c700d76bb8153c6aac/src/server/auth.ts#L68-L86)

| Abruf oder Zustand | Beobachtetes Ergebnis |
| --- | --- |
| Erste Seite, Start 08:00 | Die Antwort enthielt eine Reservierung des anderen Projekts. Sie wurde vor der Vorschlagsausgabe verworfen. |
| Zweite Seite | Die vorgemerkte Artikelreservierung des Zielprojekts ergab 09:00 bis 10:00. Der Lagerort blieb außerhalb des Vorschlags. |
| Dritte Seite | Die feste Personenreservierung des Zielprojekts ergab 10:00 bis 11:00. Der Personenname blieb außerhalb des Vorschlags. |
| Vierte Seite und Zeitgrenzen | Die letzte Seite blieb leer. Zwei Reservierungen am äußeren Zeitfenster berührten dessen Grenze lediglich und erschienen nicht. |
| Vollständiger Scan mit unbekannter Zielprojekt-ID | Das Ergebnis war vollständig und ohne Zieltreffer. |
| Simulierter HTTP 503 auf der dritten Seite | Die Probe hielt den Abruf als unvollständig fest und gab auch die zuvor gefundene Zeit nicht frei. |
| Ohne Authentifizierung | Der Desk-Handler antwortete mit HTTP 401. |

Der tatsächliche Desk-Vertrag lieferte Zeitstempel mit sechs Stellen nach dem Sekundenpunkt. Die Probe behielt sie im Vergleich bei. Desk-Lagerorte werden nicht als Crew-Einsatzort übernommen. Desk-Personen lösen auch bei einer festen Reservierung keine Crew-Einteilung aus. Die Dispo erfasst in Crew weiterhin den tatsächlichen Einsatzort, Schichtbezeichnung, Plätze, Vergütung, Anforderungen und Sichtbarkeit. Bei mehreren Crew-Einsätzen zum selben Desk-Projekt wählt sie vor einem späteren Vorschlag den konkreten Einsatz aus.

## Desk-Vertragslücke

Für Betreiber ohne zulässigen Querabruf ist eine eigene Desk-Änderung nötig. Die bestehende [Planungsroute](https://github.com/Vemoro/desk/blob/282dead1057844dc655871c700d76bb8153c6aac/src/server/api.ts#L116-L119) und [projektübergreifende Abfrage](https://github.com/Vemoro/desk/blob/282dead1057844dc655871c700d76bb8153c6aac/src/server/stock.ts#L303-L319) sind die Ausgangspunkte. Der neue Vertrag müsste projektgebundenen Lesezugriff, gefilterte Seitennavigation und eine auf Zeiten reduzierte Antwort belegen. Nach einem geeigneten Desk-Vertrag oder ausdrücklich akzeptiertem Abrufumfang folgt eine gesonderte Crew-Adapteraufgabe.
