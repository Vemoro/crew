# Crew-Demo für Stadtfest West

Mit der lokalen Probe lässt sich der Weg von der Bewerbung bis zur bestätigten Schicht in zwei Browserprofilen durchspielen. Für den öffentlichen Vorschlag ist ein eigenständiges, auf Lesen beschränktes Personalportal vorgesehen. Der vollständige Ablauf mit Dispo läuft ausschließlich in einer privaten Wegwerfinstanz und kann als Aufnahme gezeigt werden.

## Lokale Probe mit beiden Rollen

Verwende einen eigenen lokalen Docker-Kontext und einen frisch entpackten, [per Prüfsumme verifizierten](quellpaket.md) Crew-Release. Plane den einmaligen Build und prüfe vor dem Start, dass TCP-Port 18080 frei ist. Diese Befehle verwenden Bash und OpenSSL. Starte im Verzeichnis der entpackten `compose.yaml` eine eigene Shell für diese eine Probe.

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
| 4 | Poolmitglied | Im Personalportal **Aufbau** öffnen, **Tor 4** als Antwort eintragen und **Interesse melden**. Prüfen, dass der Status **Interesse gemeldet** und die eigene Antwort im Schichtdetail erscheinen. |
| 5 | Dispo | Ansicht neu laden und an **Aufbau** Miras Antwort prüfen. Auf **Besetzung bestätigen** klicken und auf **Eingeteilt** prüfen. |
| 6 | Dispo | Am gleichen Datum **Abbau**, 18–20 Uhr, ein Platz, 45 € anlegen. Schicht für **Nur eingeladene Personen** veröffentlichen. Über **Poolmitglied einladen** Mira auswählen und die Einladung im Portal bereitstellen. |
| 7 | Poolmitglied | Portal neu laden. Prüfen, dass **Aufbau** bestätigt ist, das Detail **Treffpunkt Tor 4** zeigt, **Abbau** als Einladung erscheint und die erwartete Vergütung weiterhin 80 € beträgt. |

Für diese Probe bleiben Qualifikationsdateien, externe Integrationen, echte Kontaktadressen und Zahlungsdaten leer. Die vollständige Browserprüfung im Repository enthält weitere Fälle. [Durchgespieltes Beispiel in der Browserprüfung](../scripts/check-browser.ts)

Pausiere bei Bedarf die Registrierung im gleichen Projekt und prüfe in einem dritten Browserprofil, dass keine Bewerbung mehr angelegt werden kann. Melde anschließend Mira erneut an. Nach der Probe stoppt `demo_compose down` nur die Container und das Netz dieser Probe. Das Demo-Volume bleibt erhalten. Beende danach die Shell.

~~~bash
export CREW_REGISTRATION=paused
demo_compose up --no-build -d
~~~

## Vorschlag für die öffentliche Ansicht

### Daten und Betrieb

Setze eine eigene kleine VM oder einen separaten Container-Host mit eigener Firewall, eigener Demo-Origin, eigener PostgreSQL-Instanz und neuen Zugangs- und Sitzungsschlüsseln auf. Verwende einen eigenen Host ohne produktive Dienste, gemeinsame Volumes, Datenbankrouten zu Produktion oder fremde Zugangsdaten. Nur der HTTPS-Proxy ist öffentlich erreichbar. PostgreSQL und das Crew-Backend sind vom öffentlichen Netz aus unerreichbar. Sperre ausgehende Verbindungen des laufenden Demo-Stacks außer den ausdrücklich benötigten internen Verbindungen. Halte Desk und andere Anbindungen abgeschaltet und setze `CREW_REGISTRATION=paused`.

Spiele das Beispiel privat in den frischen Datenbestand ein. Übertrage ausschließlich synthetische Eingaben. Entferne vor der Proxy-Freigabe das Dispo-Konto aus dem öffentlichen Kandidaten, widerrufe die Einrichtungs-Sitzungen und prüfe, dass nur ein aktives, ungesperrtes Poolkonto mit der Rolle `staff` vorhanden ist. Eine Sitzung aus der Einrichtungsphase muss beim anschließenden Aufruf ungültig sein. Die Poolprofil-CLI unterstützt die Entfernung von Dispo-Konten nicht. Belege vor Freigabe den getrennten Aufbau eines reinen Personalbestands oder ein überprüftes Bereinigungsverfahren für die verwendete Crew-Version. Der [Betriebsbefehl zum Ungültigmachen aller Sitzungen](sicherung.md#wiederherstellung-auf-einem-getrennten-ziel) ist für den Kandidaten bestimmt.

Die Demo zeigt Miras bestätigten Aufbau, die offene Einladung zum Abbau und 80 € erwartete Vergütung. Weise am Demo-Einstieg auf Beispieldaten, geteilten Zugang und schreibgeschützte Vorschau hin. Crew kann im Portal weiterhin Formulare anzeigen. Ein öffentlicher Betrieb setzt voraus, dass die Abnahme den gesperrten Aktionen eine verständliche Rückmeldung gibt.

### Proxy für die Vorabnahme

Binde [die Nginx-Richtlinie](demo/nginx-policy.conf) im `http`-Kontext ein. Übernimm folgenden Block im ausschließlich für die Demo vorgesehenen HTTPS-vHost. Das Ziel muss der isolierte Demo-Dienst sein. Der Proxy verwendet die eigene Client-Verbindung als Adressquelle und überschreibt weitergeleitete Header. Konfiguriere `CREW_ORIGIN` auf die Demo-Origin und `CREW_TRUSTED_PROXY` gemäß der [Crew-Proxy-Anleitung](installation.md#https-hinter-einem-reverse-proxy).

~~~nginx
location / {
    error_page 403 = @crew_demo_read_only;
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
    proxy_pass http://127.0.0.1:18080;
}

location @crew_demo_read_only {
    default_type text/plain;
    charset utf-8;
    return 403 "Diese öffentliche Crew-Demo ist schreibgeschützt. Öffne die Übersicht über die Zurück-Funktion deines Browsers.";
}
~~~

Der vHost braucht zusätzlich TLS und ein enges Verbindungs- und Protokollierungskonzept. Das Regelwerk prüft Methode und ursprünglichen Pfad vor dem Weiterleiten. An- und Abmeldung bilden die einzigen erlaubten POST-Pfade. So bleiben die fachlichen Beispieldaten unverändert, obwohl Crew beim An- und Abmelden Sitzungen schreibt. Bei zu vielen fehlgeschlagenen Anmeldungen kann Crews Limit pro Konto auch korrekte Anmeldungen des geteilten Kontos bis zum Ablauf des Zeitfensters blockieren. Prüfe diese Wirkung vor einer Freigabe und lege fest, wer bei anhaltender Störung den Einstieg deaktiviert.

### Abnahme vor Freischaltung

| Prüfung | Nachweis am vorgesehenen Host |
| --- | --- |
| Einstieg | In einem frischen Browserprofil anmelden. Bestätigung, Treffpunkt, Einladung und Vergütung auf Desktop und Smartphone öffnen. Danach abmelden. Browser prüfen auf HTTPS, sichere Sitzungscookies und fehlende Weiterleitung zu anderen Diensten. |
| Zugriff | Aus einem externen Netz ausschließlich den HTTPS-Proxy erreichen. Direkten Zugriff auf Backend, Datenbank und Einrichtungsweg ausschließen. Per Netzwerkprüfung die Abschottung gegenüber Produktivnetzen und externen Diensten belegen. |
| Schreibschutz | Für das angemeldete Poolkonto Bewerbungs-, Interessens-, Absage-, Profil-, Nachweis- und Passwortänderungsversuche prüfen. GET auf Dispo-, Registrierungs-, Passwort- und Nachweisrouten sowie POST auf unbekannte Routen abweisen. Variationen mit kodierten Pfaden, doppelten Schrägstrichen, zusätzlichen Query-Parametern und anderen Methoden müssen am Proxy bleiben. Prüfe, dass der Datenbestand und die Zugangsdaten erhalten bleiben und ungültige Anmeldedaten keine Sitzung erzeugen. |
| Begrenzung | Last in der isolierten Vorabnahme erzeugen. Zulässige Navigation bei typischer Last, Ablehnung über den Limits und einen geordneten Wiederanlauf belegen. Die VM zunächst mit 2 vCPU, 4 GB RAM und 10 GB eigenem Datenplatz kalkulieren. Vor Freigabe Budget und Reserve aus Messwerten für App, Datenbank, Proxy, Fehlerprotokoll und parallele Validierung der nächsten Generation bestimmen. Begrenze Protokolle und erfasse keine Formularinhalte oder Sitzungscookies. |
| Erneuerung | Erneuere die Demo bei der anfänglichen Betriebsplanung täglich in einem definierten Wartungsfenster. Erzeuge dafür einen frischen synthetischen Kandidaten mit eigener Demo-Projektkennung, eigenem Volume und neuen Sitzungsschlüsseln. Prüfe Datenbank, Rolle und Probezugang vor dem Wechsel. Teste den Wechsel, die Ungültigkeit alter Sitzungen und die Rückschaltung. |

Lege das Freigabeverfahren mit Host, Origin, Eigentümer, Budget, Erneuerungszeitpunkt und Rückfallverantwortung fest. Halte die eindeutige Demo-ID und Volume-ID je Generation in der Betriebsinventarliste fest. Bei fehlerhafter Erneuerung bleibt der geprüfte Stand im Proxy eingetragen. Ist auch dieser Stand fehlerhaft, deaktiviert der Betreiber den Demo-vHost. Entferne alte Daten ausschließlich nach Ablauf der Rückfallfrist und Abgleich von Host, Projektkennung, Volume-ID und Compose-Projektlabel mit der Demo-Inventarliste. Kein gemeinsam genutztes Volume und kein automatisches Löschen anhand eines Namenspräfixes.

Der Freigabenachweis gehört zum konkreten Host, Image-Digest, Proxy- und Datenstand. Bis er vorliegt, bleiben der öffentliche Einstieg und das gemeinsame Passwort unveröffentlicht.
