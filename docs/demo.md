# Crew-Demo für Stadtfest West

Mit der lokalen Probe lässt sich der Weg von der Bewerbung bis zur bestätigten Schicht in zwei Browserprofilen durchspielen. Für den öffentlichen Vorschlag ist ein eigenständiges, auf Lesen beschränktes Personalportal vorgesehen. Der vollständige Ablauf mit Dispo läuft ausschließlich in einer privaten Wegwerfinstanz und kann als Aufnahme gezeigt werden.

## Lokale Probe mit beiden Rollen

Verwende einen eigenen lokalen Docker-Kontext und einen frisch entpackten, [per Prüfsumme verifizierten](quellpaket.md) [Crew-Release v0.1.3.0](https://github.com/Vemoro/crew/releases/tag/v0.1.3.0). Plane den einmaligen Build und prüfe vor dem Start, dass TCP-Port 18080 frei ist. Diese Befehle verwenden Bash und OpenSSL. Starte im Verzeichnis der entpackten `compose.yaml` eine eigene Shell für diese eine Probe.

~~~bash
set -e
demo_project="crew-demo-$(openssl rand -hex 12)"
printf 'Compose-Projekt der Probe: %s\n' "$demo_project"
export CREW_DB_PASSWORD="$(openssl rand -hex 32)"
export CREW_AUTH_SECRET="$(openssl rand -hex 32)"
export CREW_PORT=18080 CREW_ORIGIN=http://127.0.0.1:18080 TZ=Europe/Berlin
export CREW_REGISTRATION=open CREW_TRUSTED_PROXY='' CREW_DESK_ORIGIN='' CREW_DESK_READ_TOKEN=''

demo_compose() {
  docker compose --env-file /dev/null -f "$PWD/compose.yaml" -p "$demo_project" "$@"
}

demo_compose config -q
demo_compose up --build -d
demo_compose exec crew bun run migrate
read -r -s -p 'Neues Passwort für die Demo-Dispo (12 bis 128 Zeichen): ' CREW_ADMIN_PASSWORD
printf '\n'
export CREW_ADMIN_PASSWORD
demo_compose run --rm -e CREW_ADMIN_PASSWORD crew bun run admin dispo@example.test "Dispo Stadtfest"
unset CREW_ADMIN_PASSWORD
~~~

Der neue Projektname hält Container, Netz und Datenbank-Volume von anderen Compose-Projekten getrennt. Das geprüfte Release-Compose bindet nur an die Loopback-Adresse und veröffentlicht keinen PostgreSQL-Port. Stelle die Demo auch während der lokalen Vorbereitung ohne Portweiterleitung bereit. Verwende separate Browserprofile und unterschiedliche Passwörter je Rolle.

| Schritt | Rolle | Handlung und erwartetes Ergebnis |
| --- | --- | --- |
| 1 | Poolmitglied | Auf `http://127.0.0.1:18080/registrieren` eine Bewerbung als **Mira Nord**, `mira@example.test`, mit der Verfügbarkeit **Samstags ab 13 Uhr** starten. Das Portal zeigt **In Prüfung**. |
| 2 | Dispo | Auf `/anmelden` als `dispo@example.test` anmelden, Miras Profil im Personalpool öffnen und **In den Pool aufnehmen** als Entscheidung speichern. Der Eintrag zeigt **Im Pool**. |
| 3 | Dispo | Einsatz **Stadtfest West** in der fiktiven **Musterhalle** anlegen. Unter **Treffpunkt und Hinweise für eingeteiltes Personal** den Text **Treffpunkt Tor 4** eintragen. Im Einsatz die Schicht **Aufbau** für einen Samstag mindestens sieben Tage in der Zukunft anlegen, 14–18 Uhr, ein Platz, 80 € pro Person. Als Pflichtfrage **An welchem Eingang wartest du?** speichern. Veröffentlichung für **Aktiver Pool** prüfen und bestätigen. |
| 4 | Poolmitglied | Im Personalprofil `http://127.0.0.1:18080/#schichten` neu öffnen. **Aufbau** öffnen, **Tor 4** als Antwort eintragen und **Interesse melden**. Die Rückmeldungen zeigen **Interesse gemeldet**. Dort **Schicht ansehen** öffnen und die gespeicherte Antwort prüfen. |
| 5 | Dispo | Ansicht neu laden und an **Aufbau** Miras Antwort prüfen. Auf **Besetzung bestätigen** klicken und auf **Eingeteilt** prüfen. |
| 6 | Dispo | Am gleichen Datum **Abbau**, 18–20 Uhr, ein Platz, 45 € anlegen. Schicht für **Nur eingeladene Personen** veröffentlichen. Über **Poolmitglied einladen** Mira auswählen und die Einladung im Portal bereitstellen. |
| 7 | Poolmitglied | Die Portalübersicht `http://127.0.0.1:18080/` neu öffnen. Prüfen, dass **Aufbau** bestätigt ist, das Detail **Treffpunkt Tor 4** zeigt, **Abbau** als Einladung erscheint und die erwartete Vergütung weiterhin 80 € beträgt. |

Für diese Probe bleiben Qualifikationsdateien, externe Integrationen, echte Kontaktadressen und Zahlungsdaten leer. Die vollständige Browserprüfung im Repository enthält weitere Fälle. [Durchgespieltes Beispiel in der Browserprüfung](../scripts/check-browser.ts)

Pausiere bei Bedarf die Registrierung im gleichen Projekt und prüfe in einem dritten Browserprofil, dass keine Bewerbung mehr angelegt werden kann. Melde anschließend Mira erneut an. Nach der Probe stoppt `demo_compose down` nur die Container und das Netz dieser Probe. Das Demo-Volume bleibt erhalten. Beende danach die Shell.

~~~bash
export CREW_REGISTRATION=paused
demo_compose up --no-build -d
~~~

## Vorschlag für die öffentliche Ansicht

### Daten und Betrieb

Setze eine eigene kleine VM oder einen separaten Container-Host mit eigener Firewall, eigener Demo-Origin, eigener PostgreSQL-Instanz und neuen Zugangs- und Sitzungsschlüsseln auf. Verwende einen eigenen Host ohne produktive Dienste, gemeinsame Volumes, Datenbankrouten zu Produktion oder fremde Zugangsdaten. Nur der HTTPS-Proxy ist öffentlich erreichbar. PostgreSQL und das Crew-Backend sind vom öffentlichen Netz aus unerreichbar. Sperre ausgehende Verbindungen des laufenden Demo-Stacks außer den ausdrücklich benötigten internen Verbindungen. Halte Desk und andere Anbindungen abgeschaltet und setze `CREW_REGISTRATION=paused`.

Die folgenden Befehle und die Nginx-Beispielkonfiguration zeigen die Loopback-Variante. Für eine lokal erprobte Alternative mit internem Docker-Netz je Demo-Generation brauchst du eine eigene Compose-Ergänzung. Sie entfernt die veröffentlichten Crew-Ports, bindet Crew und PostgreSQL an das interne Netz und verbindet Nginx damit. Nginx hängt zusätzlich an einem separaten Zugangsnetz und erhält in jedem Backend-Netz eine feste Quelladresse. Vergib je Generation eine eindeutige Backend-Adresse oder einen eindeutigen Netzwerkalias, zum Beispiel `crew-demo-a` und `crew-demo-b`. Setze das Ziel des Upstreams in der Nginx-Richtlinie auf die gewählte Generation und `CREW_TRUSTED_PROXY` auf die Nginx-Quelladresse in deren Backend-Netz. Prüfe `/ready` innerhalb des Backend-Netzes. Prüfe am Zielhost auch IPv6 und mögliche ausgehende Verbindungen. [Interne Compose-Netze](https://docs.docker.com/reference/compose-file/networks/#internal)

Erzeuge für die öffentliche Vorschau ein **neues** Projekt mit eigenem Volume und neuen Schlüsseln. Verwende ein geprüftes Quellarchiv eines Stands mit Demo-Einstieg und eine vertrauenswürdige Kopie desselben Commits mit der [Compose-Ergänzung](demo/compose.preview.yaml) und dem [synthetischen Startdatensatz](../scripts/seed-demo-preview.ts). Der Startdatensatz legt nur das Poolkonto `mira@example.test` an.

Wiederhole auf dem isolierten Linux-Demo-Host in einer frischen Bash-Shell die Exporte aus der lokalen Probe mit einem neuen Projektnamen und einem freien Loopback-Port. Setze vor dem ersten Start `CREW_ORIGIN` auf die vorgesehene HTTPS-Origin und `CREW_TRUSTED_PROXY` auf die tatsächlich zum Backend verbindende Proxy-IP. Setze `crew_repo` auf den absoluten Pfad der Kopie mit den Demo-Dateien. Führe für dieses Projekt keinen Befehl zur Dispo-Anlage aus.

~~~bash
preview() {
  docker compose --env-file /dev/null -p "$demo_project" \
    -f "$PWD/compose.yaml" -f "$crew_repo/docs/demo/compose.preview.yaml" "$@"
}

export CREW_DEMO_GENERATION="$(openssl rand -hex 16)"
IFS= read -r -s -p 'Privates Kennwort für das synthetische Poolkonto (12–128 Zeichen): ' CREW_DEMO_PREVIEW_PASSWORD
printf '\n'
export CREW_DEMO_PREVIEW_PASSWORD
preview up --build -d
preview exec crew bun run migrate
CREW_DEMO_SEED=crew_demo_preview preview run --rm -T --no-deps \
  -e CREW_DEMO_SEED -e CREW_DEMO_PREVIEW_PASSWORD \
  -v "$crew_repo/scripts/seed-demo-preview.ts:/app/scripts/seed-demo-preview.ts:ro" \
  crew bun /app/scripts/seed-demo-preview.ts
unset CREW_DEMO_PREVIEW_PASSWORD
~~~

Die Ergänzung aktiviert die Vorschau, pausiert die Registrierung, deaktiviert Desk und verwendet die separate Datenbank `crew_demo_preview`. Das Skript setzt eine leere Datenbank mit diesem Namen, den vorgesehenen Compose-Datenbankdienst und die ausdrückliche Auswahl voraus. Es bindet den neuen Bestand an Origin, Sitzungsschlüssel, Generationskennung und das synthetische Poolkonto und verweigert die Wiederholung im selben Bestand. Das Kennwort bleibt beim Crew-Dienst. Gib Generationskennung und Kennwort für jeden weiteren Compose-Aufruf aus der geschützten Betriebsumgebung an. Das gilt auch für den Sitzungswiderruf beim Rückweg. Die nächste Generation erhält eigene Werte. Widerrufe nach der Vorabnahme die Testsitzungen und prüfe, dass das eine aktive Konto die Rolle `staff` hat. [Sitzungswiderruf beim Wiederanlauf](sicherung.md#wiederherstellung-auf-einem-getrennten-ziel)

Die Demo zeigt Miras bestätigten Aufbau, die offene Einladung zum Abbau und 80 € erwartete Vergütung. „Personalportal ausprobieren“ öffnet eine eigene Sitzung im schreibgeschützten Portal. Ein Passwortformular steht am Demo-Einstieg nicht zur Verfügung. Crew kann im Portal weiterhin Formulare anzeigen. Ein öffentlicher Betrieb setzt voraus, dass die Abnahme den gesperrten Aktionen eine verständliche Rückmeldung gibt.

### Proxy für die Vorabnahme

Binde [die Nginx-Richtlinie](demo/nginx-policy.conf) im `http`-Kontext ein. Übernimm folgenden Block im ausschließlich für die Demo vorgesehenen HTTPS-vHost. Das Ziel muss der isolierte Demo-Dienst sein. Setze in der Richtlinie die Adresse des Upstreams und ersetze `CREW_DEMO_GENERATION_ERSETZEN` mit der Generationskennung aus der vorgesehenen Betriebsumgebung. Nginx muss das Modul `auth_request` enthalten. [Nginx-Modul](https://nginx.org/en/docs/http/ngx_http_auth_request_module.html) Der Proxy verwendet die eigene Client-Verbindung als Adressquelle und setzt die Werte von `X-Forwarded-Proto` und `X-Forwarded-For` selbst. Konfiguriere `CREW_ORIGIN` auf die Demo-Origin und `CREW_TRUSTED_PROXY` gemäß der [Crew-Proxy-Anleitung](installation.md#https-hinter-einem-reverse-proxy).

~~~nginx
location / {
    error_page 403 = @crew_demo_read_only;
    error_page 429 = @crew_demo_busy;
    error_page 500 502 503 504 =503 @crew_demo_unavailable;
    auth_request /_crew_demo_check;
    auth_request_set $crew_demo_checked_generation $upstream_http_x_crew_demo_generation;
    if ($crew_demo_allowed = 0) { return 403; }
    limit_req_status 429;
    limit_req zone=crew_demo_login_ip burst=2 nodelay;
    limit_req zone=crew_demo_login_total burst=10 nodelay;
    limit_req zone=crew_demo_traffic burst=25 nodelay;
    limit_conn_status 429;
    limit_conn crew_demo_connections 30;
    client_max_body_size 4k;
    client_body_timeout 5s;
    proxy_connect_timeout 3s;
    proxy_read_timeout 10s;
    proxy_send_timeout 10s;
    proxy_cache off;
    access_log off;

    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto https;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Crew-Demo-Preview 1;
    proxy_intercept_errors on;
    proxy_pass $crew_demo_target;
}

location = /_crew_demo_check {
    internal;
    proxy_pass_request_body off;
    proxy_pass_request_headers off;
    proxy_set_header Content-Length "";
    proxy_set_header X-Crew-Demo-Preview 1;
    proxy_connect_timeout 3s;
    proxy_read_timeout 3s;
    proxy_pass http://crew_demo_backend/demo/check;
}

location @crew_demo_unavailable {
    default_type text/plain;
    charset utf-8;
    return 503 "Die Crew-Vorschau ist gerade nicht verfügbar.";
}

location @crew_demo_busy {
    default_type text/plain;
    charset utf-8;
    add_header Retry-After 10 always;
    return 429 "Die Crew-Vorschau ist ausgelastet. Versuche es gleich erneut.";
}

location @crew_demo_read_only {
    default_type text/plain;
    charset utf-8;
    return 403 "Diese öffentliche Crew-Demo ist schreibgeschützt. Öffne die Übersicht über die Zurück-Funktion deines Browsers.";
}
~~~

Der vHost braucht zusätzlich TLS und ein enges Verbindungs- und Protokollierungskonzept. Das Regelwerk prüft Methode und ursprünglichen Pfad vor dem Weiterleiten. Start und Abmeldung der Demo-Sitzung bilden die einzigen erlaubten POST-Pfade. Crew verwendet intern die reguläre Anmeldung mit ihren Kontolimits. Nginx prüft die erwartete Generation über eine interne Anfrage ohne Browsercookie und ohne Anmeldedaten. Eine fehlende oder falsche Antwort schließt den Einstieg. Das gilt auch bei einem erreichbaren Backend mit anderer Generationskennung.

### Abnahme vor Freischaltung

| Prüfung | Nachweis am vorgesehenen Host |
| --- | --- |
| Einstieg | In einem frischen Browserprofil anmelden. Bestätigung, Treffpunkt, Einladung und Vergütung auf Desktop und Smartphone öffnen. Danach abmelden. Browser prüfen auf HTTPS, sichere Sitzungscookies und fehlende Weiterleitung zu anderen Diensten. |
| Zugriff | Aus einem externen Netz ausschließlich den HTTPS-Proxy erreichen. Direkten Zugriff auf Backend, Datenbank und Einrichtungsweg ausschließen. Per Netzwerkprüfung die Abschottung gegenüber Produktivnetzen und externen Diensten belegen. |
| Schreibschutz | Für das angemeldete Poolkonto Bewerbungs-, Interessens-, Absage-, Profil-, Nachweis- und Passwortänderungsversuche prüfen. GET auf Dispo-, Registrierungs-, Passwort- und Nachweisrouten sowie POST auf unbekannte Routen abweisen. Variationen mit kodierten Pfaden, doppelten Schrägstrichen, zusätzlichen Query-Parametern und anderen Methoden müssen am Proxy bleiben. Prüfe, dass der Datenbestand und die Zugangsdaten erhalten bleiben und ungültige Anmeldedaten keine Sitzung erzeugen. |
| Begrenzung | Last in der isolierten Vorabnahme erzeugen. Zulässige Navigation bei typischer Last, Ablehnung über den Limits und einen geordneten Wiederanlauf belegen. Die VM zunächst mit 2 vCPU, 4 GB RAM und 10 GB eigenem Datenplatz kalkulieren. Vor Freigabe Budget und Reserve aus Messwerten für App, Datenbank, Proxy, Fehlerprotokoll und parallele Validierung der nächsten Generation bestimmen. Begrenze Protokolle und erfasse keine Formularinhalte oder Sitzungscookies. |
| Erneuerung | Erneuere die Demo bei der anfänglichen Betriebsplanung täglich in einem definierten Wartungsfenster. Erzeuge dafür einen frischen synthetischen Kandidaten mit eigener Demo-Projektkennung, eigenem Volume und neuen Sitzungsschlüsseln. Prüfe Datenbank, Rolle und Probezugang vor dem Wechsel. Teste Wechsel und Rückschaltung. Widerrufe vor der Rückschaltung die früheren Sitzungen der Zielgeneration und prüfe, dass sie nach der Rückschaltung ungültig bleiben. |

### Generationswechsel und Rückschaltung

Lege das Freigabeverfahren mit Host, Origin, Eigentümer, Budget, Erneuerungszeitpunkt und Rückfallverantwortung fest. Halte Demo-ID, Compose-Projekt, Volume-ID und Backend-Ziel je Generation in der Betriebsinventarliste fest. Erfasse beim lokalen Quellbuild die Image-ID und beim Registry-Image den Manifest-Digest.

1. Starte die nächste Generation mit eigenem Datenbestand und Sitzungsschlüssel. Prüfe `/ready` direkt am Crew-Backend. Prüfe vor der Umschaltung über einen ausschließlich für die Abnahme erreichbaren Proxy-Zugang mit der vorgesehenen HTTPS-Origin. Gleiche dessen Backend-Ziel mit dem Inventar ab, melde dich als Poolmitglied an und prüfe die Beispieldaten.
2. Halte die bisherige Generation für den Rückweg bereit. Sperre während des Wechsels den öffentlichen Demo-Einstieg. Prüfe die Zielkonfiguration mit `nginx -t`, bevor du den Demo-Proxy neu lädst. Prüfe nach dem Wechsel die neue Anmeldung und dass eine aus der alten Generation mitgebrachte Sitzung keine Schichtdetails anzeigen kann. Gib den Einstieg nach bestandener Probe wieder frei. [Nginx-Befehle](https://nginx.org/en/docs/switches.html)
3. Schließe bei einer Rückschaltung zuerst den öffentlichen Demo-Einstieg. Wechsel jeweils Upstream und Generationskennung zusammen. Wähle die bisherige Generation über ihre eigene Compose-Projektkennung und Betriebsumgebung und gleiche sie mit der Inventarliste ab. Führe für dieses Projekt `preview exec -T crew bun run admin invalidate-sessions` aus. Lade den Proxy erst nach bestätigtem Widerruf mit der geprüften früheren Konfiguration neu. Prüfe beide mitgebrachten Sitzungen und einen frischen Login. Scheitert die Probe, bleibt der Demo-vHost deaktiviert.

Entferne alte Daten ausschließlich nach Ablauf der Rückfallfrist und Abgleich von Host, Projektkennung, Volume-ID und Compose-Projektlabel mit der Demo-Inventarliste. Verwende je Generation ein eigenes Volume und lösche anhand der bestätigten Inventareinträge.

Der Freigabenachweis nennt den konkreten Host, Image-ID oder Manifest-Digest sowie Proxy- und Datenstand. Bis er vorliegt, bleiben der öffentliche Einstieg und das gemeinsame Passwort unveröffentlicht.
