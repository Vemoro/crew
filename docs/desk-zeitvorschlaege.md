# Desk-Reservierungen als Zeitvorschläge prüfen

Entscheidungsvorlage zu [#195](https://github.com/Vemoro/crew/issues/195). Geprüft auf Desk `cef2427d6ce54ecfb5bce29d31a7800e24b204a6` und Crew `0cc777db5765dd602fd0439d13eb8e7731952f26`. [Crew #50](https://github.com/Vemoro/crew/issues/50) behandelt den Projektbezug am Einsatz.

## Entscheidungsvorschlag

Die Dispo übernimmt Schichtzeiten vorerst manuell aus Desks Wochenplanung. Ein späterer lesender Adapter kann Zeitvorschläge unterstützen, wenn der Betreiber den projektübergreifenden Datenabruf ausdrücklich erlaubt. Die Dispo wählt den Crew-Einsatz und bestätigt den eindeutigen Projektbezug aus Desk-Ursprung und Projekt-UUID. Ohne eindeutige Zuordnung bleibt der Übertrag manuell. Wo der Querabruf unzulässig ist, braucht es zuerst einen projektscharfen Desk-Vertrag. Desks Suche in der Wochenplanung filtert bereits geladene Einträge und eignet sich für den manuellen Übertrag. [Desk-Wochenplanung](https://github.com/Vemoro/desk/blob/cef2427d6ce54ecfb5bce29d31a7800e24b204a6/docs/desk.md#L110-L116) · [Desk PR #284](https://github.com/Vemoro/desk/pull/284)

## Vertrag und Grenzen

`GET /api/v1/planning/reservations` akzeptiert ein Lesetoken oder eine gültige Sitzung. Das Zeitfenster schließt den Beginn ein und das Ende aus. Vorgemerkte und feste Reservierungen erscheinen bei zeitlicher Überschneidung. Enden sie genau zu Beginn des Fensters oder beginnen sie am Fensterende, fehlen sie im Ergebnis. Die Liste bleibt projektübergreifend. Im Offset-Modus ist sie nach Startzeit und ID sortiert. Der Cursor-Modus sortiert nach ID. Er beginnt bei `cursor=start` und setzt nach einer vollen Rohseite mit deren letzter ID fort. Der Client lässt `offset` weg oder setzt ihn auf `0`. Eine volle Rohseite ohne Zieltreffer kann weitere passende Seiten haben. Erst eine leere oder kürzere Rohseite beendet den Durchlauf. [Desk-Route](https://github.com/Vemoro/desk/blob/cef2427d6ce54ecfb5bce29d31a7800e24b204a6/src/server/api.ts#L166-L170) · [Datenabfrage](https://github.com/Vemoro/desk/blob/cef2427d6ce54ecfb5bce29d31a7800e24b204a6/src/server/stock.ts#L321-L343)

Desk liefert Reservierungs-ID, Zeiten und Status, Projekt- und Ressourcenkennungen und -namen, Ressourcenart und Menge. Die Felder für Inventarnummer und Lagerbezug können `null` enthalten. Ein Crew-Adapter braucht zur Anzeige nur die Zielprojekt-ID zum Filtern, die Zeiten und gegebenenfalls den Status und die Ressourcenart als Kontext. Die Rohantwort und Daten fremder Projekte gehören weder in die Crew-Ansicht noch in Logs oder dauerhafte Speicher. Die allgemeinen Desk-Leserechte sind für Betreiber mit getrennten Projektberechtigungen kein Ersatz für einen projektscharfen Vertrag. [Desk-Antwortvertrag](https://github.com/Vemoro/desk/blob/cef2427d6ce54ecfb5bce29d31a7800e24b204a6/src/server/contracts.ts#L121-L128) · [Desk-Token](https://github.com/Vemoro/desk/blob/cef2427d6ce54ecfb5bce29d31a7800e24b204a6/src/server/auth.ts#L68-L85)

Ein späterer Adapter sollte den Cursor verwenden, weil Terminänderungen im Fenster die ID-Seitengrenze nicht verschieben. Alle Folgeseiten verwenden dieselben Werte für `from` und `to`. Beide Modi lesen einzelne Seiten ohne gemeinsamen Schnappschuss. Änderungen an Daten oder an der Zugehörigkeit zum Fenster können sich zwischen Abfragen auswirken. Technische Fehler, ungültige Antworten und eine nicht mögliche Fortsetzung gelten als unvollständiger Abruf. In diesem Fall gibt Crew keine Teilvorschläge frei. Nach vollständigem Abruf sortiert Crew die Zielzeiten für die Anzeige nach Startzeit. Die Dispo prüft Vorschläge anhand der aktuellen Planung. [Seitennavigation](https://github.com/Vemoro/desk/blob/cef2427d6ce54ecfb5bce29d31a7800e24b204a6/src/server/api.ts#L70-L74) · [Dokumentierter API-Ablauf](https://github.com/Vemoro/desk/blob/cef2427d6ce54ecfb5bce29d31a7800e24b204a6/docs/desk.md#seitennavigation-der-rest-api)

## Synthetische Vertragsprobe

Die lokale Probe verwendete den Desk-Handler mit Bun 1.4.5 und PostgreSQL 17.12. Sie fragte Offset- und Cursor-Seiten mit dem Lesetoken eines synthetischen Admin-Kontos ab. Die Route fordert im Code keine zusätzliche Desk-Rolle. Ein anonymer Abruf wurde abgewiesen. Das Zeitfenster war der 24. März 2041 von 08:00 bis 12:00 UTC. Jede Seite enthielt höchstens eine Reservierung. Die Probe richtete zwei fiktive Projekte ein und erzeugte keine Crew-Schicht. Zusätzlich bestanden 26 Desk-OpenAPI-Tests. [Authentifizierung](https://github.com/Vemoro/desk/blob/cef2427d6ce54ecfb5bce29d31a7800e24b204a6/src/server/auth.ts#L68-L86)

| Abruf oder Zustand | Beobachtetes Ergebnis |
| --- | --- |
| Erste Offset-Seite, Start 08:00 | Die Antwort enthielt eine Reservierung des anderen Projekts. Sie wurde vor der Vorschlagsausgabe verworfen. |
| Vollständig geladene Offset- und Cursor-Seiten | Beide Modi lieferten dieselben zwei Zielzeiten. Die vorgemerkte Artikelreservierung ergab 09:00 bis 10:00, die feste Personenreservierung 10:00 bis 11:00. Ressourcen- und Lagerortnamen blieben außerhalb des Vorschlags. |
| Vierte Rohseite und Zeitgrenzen | In beiden Modi blieb die letzte Seite leer. Zwei Reservierungen am äußeren Zeitfenster berührten dessen Grenze lediglich und erschienen nicht. |
| Vollständiger Scan mit unbekannter Zielprojekt-ID | Das Ergebnis war vollständig und ohne Zieltreffer. |
| Simulierter HTTP 503 auf der dritten Seite | Die Probe hielt den Abruf als unvollständig fest und gab auch die zuvor gefundene Zeit nicht frei. |
| Ohne Authentifizierung | Der Desk-Handler antwortete mit HTTP 401. |

Der tatsächliche Desk-Vertrag lieferte Zeitstempel mit sechs Stellen nach dem Sekundenpunkt. Die Probe behielt sie im Vergleich bei. Desk-Lagerorte werden nicht als Crew-Einsatzort übernommen. Desk-Personen lösen auch bei einer festen Reservierung keine Crew-Einteilung aus. Die Dispo erfasst in Crew weiterhin den tatsächlichen Einsatzort, Schichtbezeichnung, Plätze, Vergütung, Anforderungen und Sichtbarkeit. Bei mehreren Crew-Einsätzen zum selben Desk-Projekt wählt sie vor einem späteren Vorschlag den konkreten Einsatz aus.

## Desk-Vertragslücke

Für Betreiber ohne zulässigen Querabruf ist eine eigene Desk-Änderung nötig. Die bestehende [Planungsroute](https://github.com/Vemoro/desk/blob/cef2427d6ce54ecfb5bce29d31a7800e24b204a6/src/server/api.ts#L166-L170) und [projektübergreifende Abfrage](https://github.com/Vemoro/desk/blob/cef2427d6ce54ecfb5bce29d31a7800e24b204a6/src/server/stock.ts#L321-L343) sind die Ausgangspunkte. Der neue Vertrag müsste projektgebundenen Lesezugriff, gefilterte Seitennavigation und eine auf Zeiten reduzierte Antwort belegen. Nach einem geeigneten Desk-Vertrag oder ausdrücklich akzeptiertem Abrufumfang folgt eine gesonderte Crew-Adapteraufgabe.
