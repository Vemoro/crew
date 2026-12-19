# Rücknahmen und Absagen am Schichtbeginn

Basis `64904a2e0667a17589668fcb4ac8f91fd98bed43`, Head `83103d56d9a08d68be4e2842700fc3b0eb1972d1`.

Der Chromium-Lauf nutzt getrennte PostgreSQL-Datenbanken mit derselben synthetischen Person und Schicht. Die Schicht ist auf den 3. Januar 2099 festgelegt. Eine Absage wird geöffnet. Vor dem Abschicken wechselt die bestätigte Rückmeldung im Test zu einem Rückzug ohne belegten Ursprungsstatus.

Die Basis leitet nach HTTP 303 zu den Rückmeldungen weiter. Der Head zeigt HTTP 422 mit einem Hinweis und dem Link „Zu meinen Rückmeldungen“. Der Test hat den Link am Desktop per Tastatur und am Smartphone per Touch aufgerufen. Text und Link sind in beiden Themes vollständig sichtbar.

| Ansicht | Basis | Head |
| --- | --- | --- |
| Desktop 1280 × 900, hell | [Bild](basis-altrueckzug-1280-light.png) | [Bild](head-altrueckzug-1280-light.png) |
| Desktop 1280 × 900, dunkel | [Bild](basis-altrueckzug-1280-dark.png) | [Bild](head-altrueckzug-1280-dark.png) |
| Smartphone 360 × 800, hell | [Bild](basis-altrueckzug-360-light.png) | [Bild](head-altrueckzug-360-light.png) |
| Smartphone 360 × 800, dunkel | [Bild](basis-altrueckzug-360-dark.png) | [Bild](head-altrueckzug-360-dark.png) |
