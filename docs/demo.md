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

Verwende ein geprüftes Quellarchiv eines Stands mit Demo-Einstieg. Compose-Dateien, Proxy-Konfiguration und Seed stammen aus demselben Commit. Verwende für die hier gezeigten Dateien Docker Compose mit Unterstützung für `!reset`. Die Vorabnahme lief mit Compose v5.1.1. [Compose-Merge-Regeln](https://docs.docker.com/reference/compose-file/merge/#reset-value)

### Zwei getrennte Generationen starten

Verwende für A und B getrennte Compose-Projektnamen und geschützte Umgebungsdateien. Führe die Compose-Befehle in einer eigenen Shell ohne exportierte `CREW_*`-Variablen aus, da diese Vorrang vor den Dateien haben. Setze in beiden Dateien `CREW_ORIGIN` auf dieselbe vorgesehene HTTPS-Origin. Vergib für jeden Bestand eigene Werte für `CREW_AUTH_SECRET`, `CREW_DB_PASSWORD`, `CREW_DEMO_PREVIEW_PASSWORD` und `CREW_DEMO_GENERATION`. Das Preview-Kennwort braucht 12 bis 128 Zeichen ohne Zeilenumbruch. Die Generationskennung besteht aus 32 kleinen Hex-Zeichen, erzeugbar mit `openssl rand -hex 16`. [Rangfolge bei der Compose-Interpolation](https://docs.docker.com/compose/how-tos/environment-variables/variable-interpolation/#ways-to-set-variables-with-interpolation)

Verwende je Generation einen eindeutigen `CREW_DEMO_BACKEND_ALIAS` als einzelnes DNS-Label mit Kleinbuchstaben, Ziffern und gegebenenfalls Bindestrichen. Wähle je Generation ein freies `CREW_DEMO_BACKEND_SUBNET`. Der `CREW_DEMO_BACKEND_POOL` ist der Bereich für dynamische Adressen in diesem Subnetz. Reserviere für den Proxy eine freie `CREW_TRUSTED_PROXY`-Adresse außerhalb des dynamischen Bereichs. Beispiel für ein freies Subnetz einer Generation ist `172.30.101.0/28` mit dynamischem Bereich `172.30.101.8/29` und Proxy-Adresse `172.30.101.2`. Prüfe vorab Überschneidungen mit den anderen Netzen und verwende für B ein anderes Subnetz. [Interne Compose-Netze](https://docs.docker.com/reference/compose-file/networks/#internal)

Setze `crew_repo` auf den absoluten Pfad zum entpackten Quellstand. Für die spätere Demo mit freigegebenem OCI-Image setze `crew_base_compose="$crew_repo/compose.release.yaml"` und trage in beide Projektdateien `CREW_IMAGE_DIGEST` mit dem SHA-256-Wert des freigegebenen Images ohne Präfix `sha256:` ein. Die Image-Referenz und die Compose-Datei gehören zum selben Release wie der Demo-Seed und die Proxy-Dateien. Verwende für eine lokale Quellprobe `crew_base_compose="$crew_repo/compose.yaml"`. [OCI-Release-Dateien](oci.md#start-aus-den-release-dateien)

Verwende folgende Funktion, jeweils mit dem Namen und der geschützten Umgebungsdatei der gewünschten Generation.

~~~bash
preview() {
  local project=$1 envfile=$2
  shift 2
  docker compose --env-file "$envfile" -p "$project" \
    -f "$crew_base_compose" \
    -f "$crew_repo/docs/demo/compose.preview.yaml" \
    -f "$crew_repo/docs/demo/compose.isolated.yaml" "$@"
}
~~~

Prüfe mit `preview "$project" "$envfile" config -q` die zusammengeführte Konfiguration ohne Ausgabe von Zugangsdaten. Gleiche die beiden Projektnamen, Netze und Adressen mit deiner Betriebsinventarliste ab. Lade die freigegebenen Images mit `preview "$project" "$envfile" pull` und starte mit `preview "$project" "$envfile" up --no-build --pull never --wait`. Verwende für die lokale Quellprobe `preview "$project" "$envfile" up --build --wait`. Prüfe danach mit `preview "$project" "$envfile" ps`, dass kein Host-Port veröffentlicht ist. Die beiden Ergänzungen verwenden `crew_demo_preview`, entfernen die vom Basis-Compose geerbte Portbindung und schließen Crew und PostgreSQL an das interne Projektnetz an. Die Volumes bleiben pro Projekt getrennt. Prüfe `/ready` in der Crew-Instanz und führe den Seed in einer neuen leeren Datenbank aus. Der folgende Aufruf übernimmt das Demo-Kennwort aus der geschützten Projektumgebung.

~~~bash
preview "$project" "$envfile" exec -T crew bun -e \
  'if (!(await fetch("http://127.0.0.1:8080/ready")).ok) process.exit(1)'
preview "$project" "$envfile" run --rm -T --no-deps \
  -e CREW_DEMO_SEED=crew_demo_preview \
  -v "$crew_repo/scripts/seed-demo-preview.ts:/app/scripts/seed-demo-preview.ts:ro" \
  crew bun /app/scripts/seed-demo-preview.ts
~~~

Der Seed bindet den Bestand an Origin, Sitzungsschlüssel, Generationskennung und das fiktive Poolkonto. Führe für die Vorschau keine Dispo-Anlage aus. „Personalportal ausprobieren“ öffnet eine eigene Sitzung im schreibgeschützten Portal. Die Vorschau kennzeichnet den Lesemodus und zeigt keine Formulare oder Links für fachliche Änderungen. Besuchende können Schichten filtern, Details ansehen und sich abmelden. Die Beispieldaten zeigen einen bestätigten Aufbau, eine Einladung zum Abbau und 80 € erwartete Vergütung.

### Proxy und privaten Prüfzugang einrichten

Definiere in einer separaten geschützten Proxy-Umgebungsdatei die tatsächlichen internen Netznamen `CREW_DEMO_NETWORK_A` und `CREW_DEMO_NETWORK_B` aus beiden Projekten. Prüfe mit `docker network inspect` die Compose-Projektlabels, getrennten Subnetze und `Internal=true`. Trage für `CREW_DEMO_PROXY_IP_A` und `CREW_DEMO_PROXY_IP_B` die jeweils am Backend konfigurierte `CREW_TRUSTED_PROXY`-Adresse ein. Der Proxy verwendet außerdem ein eigenes Zugangsnetz.

Setze `CREW_DEMO_PROXY_CONFIG_DIR` auf ein eigenes Konfigurationsverzeichnis und `CREW_DEMO_TLS_DIR` auf ein geschütztes Verzeichnis mit der Server-Zertifikatskette `cert.pem`, dem Serverschlüssel `key.pem` und dem Zertifikat einer eigenen Prüfstelle `probe-ca.pem`. Der Proxy-Benutzer braucht Leserechte für diese drei Dateien. Die Prüfstelle signiert ausschließlich Clientzertifikate für die Demo-Abnahme. Halte ihren Schlüssel sowie Zertifikat und Schlüssel des Prüfclients außerhalb der Proxy-Mounts. Der private Prüfport `CREW_DEMO_PROBE_PORT` verlangt dieses Clientzertifikat, auch bei Zugriff aus einem Docker-Netz. Sein Host-Port ist fest an Loopback gebunden und verwendet standardmäßig Port 9443. [Clientzertifikate in Nginx](https://nginx.org/en/docs/http/ngx_http_ssl_module.html#ssl_verify_client)

Auch der Besucherport 8443 startet standardmäßig auf Loopback. Verwende eine freigegebene externe Bindung `CREW_DEMO_VISITOR_ADDRESS` und den vorgesehenen `CREW_DEMO_VISITOR_PORT` erst am abgenommenen Zielhost. Die Freigabe am Proxy und die Host-Firewall sind getrennte Schritte.

Setze `proxy_project` auf einen eigenen Compose-Projektnamen und `proxy_envfile` auf den Pfad zur geschützten Proxy-Umgebungsdatei. Setze `proxy_config` auf den dort eingetragenen absoluten Pfad `CREW_DEMO_PROXY_CONFIG_DIR`. Übernimm nach Abgleich mit dem Inventar für `alias_a` und `generation_a` den Backend-Alias und die Generationskennung aus der Projektdatei von A. Verwende `alias_b` und `generation_b` entsprechend für B.

~~~bash
proxy() {
  docker compose --env-file "$proxy_envfile" -p "$proxy_project" \
    -f "$crew_repo/docs/demo/compose.proxy.yaml" "$@"
}

route() {
  local pending
  test ! -f "${proxy_config:?}/visitor-open" || return 1
  pending=$(mktemp "$proxy_config/.route.XXXXXX") || return
  if ! bash "$crew_repo/docs/demo/render-route.sh" "$1" "$2" > "$pending"; then
    rm -f -- "$pending"
    return 1
  fi
  chmod 644 "$pending" && mv -f -- "$pending" "$proxy_config/route.conf"
}

proxy config -q &&
route "$alias_a" "$generation_a" &&
proxy run --rm --no-deps proxy -t -c /etc/crew-demo/nginx.conf &&
proxy up -d
~~~

Die Funktion `route` ersetzt `route.conf` im Verzeichnis `proxy_config`. Die erzeugte Datei enthält Upstream und erwartete Generationskennung. Der Besucherzugang ist nur bei vorhandener Datei `visitor-open` geöffnet. Der Proxy prüft sie pro Anfrage. Ein Reload und ein Neustart behalten den Zustand dieser Sperre bei. Starte die Ersteinrichtung ohne diese Datei und führe Änderungen an Route und Sperre jeweils durch eine verantwortliche Person aus. Gleiche nach `proxy up -d` mit `proxy ps` und `docker network inspect` die beiden Portbindungen und drei Netze ab.

Die Demo-Richtlinie behält ihre Methoden-, Pfad- und Anfragelimits. Der interne Prüfschritt leitet keine Browserheader weiter. Die passende Crew-Generation muss ihn bestätigen, bevor eine Anfrage an das Portal weitergeht.

Kontrolliere, dass der Besucherport HTTP 503 liefert und der private Prüfzugang dieselbe HTTPS-Origin verwendet. Beispiel für eine Origin mit DNS-Name und Port 443 über den privaten Loopback-Port auf dem Demo-Host:

~~~bash
curl --fail --cert "$probe_cert" --key "$probe_key" \
  --connect-to demo.example.test:443:127.0.0.1:9443 \
  https://demo.example.test/anmelden
~~~

Ersetze Hostnamen und Ports durch die vorgesehenen Werte und verwende die zum Serverzertifikat passende Vertrauenskette. Setze `probe_cert` und `probe_key` auf die geschützten PEM-Dateien des Prüfclients. Bestätige, dass der Prüfport ohne gültiges Clientzertifikat abweist. Prüfe die Anmeldung, Schichtdetails und Abmeldung über den privaten Zugang. Für die spätere Browserprüfung verwende einen entsprechend eingerichteten, nur für die Abnahme erreichbaren Zugang mit derselben Origin und dem Prüfclientzertifikat.

### Abnahme vor Freischaltung

| Prüfung | Nachweis am vorgesehenen Host |
| --- | --- |
| Einstieg | In einem frischen Browserprofil anmelden. Bestätigung, Treffpunkt, Einladung und Vergütung auf Desktop und Smartphone öffnen. Danach abmelden. Browser prüfen auf HTTPS, sichere Sitzungscookies und fehlende Weiterleitung zu anderen Diensten. |
| Zugriff | Aus einem externen Netz ausschließlich den vorgesehenen Besucherport erreichen. Prüfe den privaten Prüfport aus einem fremden Hostnetz und die Ablehnung ohne Clientzertifikat aus dem Zugangsnetz. Direkten Zugriff auf Backend, Datenbank und Einrichtungsweg ausschließen. Belege Docker-Engine-Version, Host-Firewall und die Abschottung gegenüber Produktivnetzen. Docker Engine vor 28.0.0 kann an Loopback veröffentlichte Ports im selben Schicht-2-Netz erreichbar machen. [Docker-Portfreigaben](https://docs.docker.com/engine/network/port-publishing/#publishing-ports) |
| Schreibschutz | Für das angemeldete Poolkonto Bewerbungs-, Interessens-, Absage-, Profil-, Nachweis- und Passwortänderungsversuche prüfen. GET auf Dispo-, Registrierungs-, Passwort- und Nachweisrouten sowie POST auf unbekannte Routen abweisen. Variationen mit kodierten Pfaden, doppelten Schrägstrichen, zusätzlichen Query-Parametern und anderen Methoden müssen am Proxy bleiben. Prüfe, dass der Datenbestand und die Zugangsdaten erhalten bleiben und ungültige Anmeldedaten keine Sitzung erzeugen. |
| Begrenzung | Last in der isolierten Vorabnahme erzeugen. Zulässige Navigation bei typischer Last, Ablehnung über den Limits und einen geordneten Wiederanlauf belegen. Die VM zunächst mit 2 vCPU, 4 GB RAM und 10 GB eigenem Datenplatz kalkulieren. Vor Freigabe Budget und Reserve aus Messwerten für App, Datenbank, Proxy, Fehlerprotokoll und parallele Validierung der nächsten Generation bestimmen. Begrenze Protokolle und erfasse keine Formularinhalte oder Sitzungscookies. |
| Erneuerung | Erneuere die Demo bei der anfänglichen Betriebsplanung täglich in einem definierten Wartungsfenster. Erzeuge dafür einen frischen synthetischen Kandidaten mit eigener Demo-Projektkennung, eigenem Volume und neuen Sitzungsschlüsseln. Prüfe Datenbank, Rolle und Probezugang vor dem Wechsel. Teste Wechsel und Rückschaltung. Widerrufe vor der Rückschaltung die früheren Sitzungen der Zielgeneration und prüfe, dass sie nach der Rückschaltung ungültig bleiben. |

### Generationswechsel und Rückschaltung

Lege das Freigabeverfahren mit Host, Origin, Eigentümer, Budget, Erneuerungszeitpunkt und Rückfallverantwortung fest. Halte Demo-ID, Compose-Projekt, Volume-ID und Backend-Ziel je Generation in der Betriebsinventarliste fest. Erfasse beim lokalen Quellbuild die Image-ID und beim Registry-Image den Manifest-Digest.

1. Halte die bisherige Generation für den Rückweg bereit. Entferne mit `rm -f -- "${proxy_config:?}/visitor-open"` die Zugangsfreigabe. Bestätige HTTP 503 von einem Besucherclient. Beginne den Wechsel erst, wenn die Sperre wirksam ist.
2. Erzeuge die Route für den Kandidaten mit `route "$alias_b" "$generation_b"`. Prüfe sie mit `proxy exec -T proxy nginx -t -c /etc/crew-demo/nginx.conf` und lade sie bei Erfolg mit `proxy exec -T proxy nginx -s reload -c /etc/crew-demo/nginx.conf`. Gleiche Backend und Generation mit dem Inventar ab. Prüfe auf dem privaten Zugang eine frische Anmeldung, die Beispieldaten und die Ablehnung eines Cookies aus der alten Generation. Die Prüfung umfasst die tatsächliche Weiterleitung nach dem Reload. Misslingt ein Schritt, belasse den Besucherzugang gesperrt. [Nginx-Reload](https://nginx.org/en/docs/control.html#reconfiguration)
3. Lege erst danach mit `touch "${proxy_config:?}/visitor-open"` die Zugangsfreigabe an. Prüfe anschließend mit einem frischen Besucherclient den erwarteten Einstieg. Schlägt die Besucherprobe fehl, entferne die Datei wieder und bestätige HTTP 503. Setze bei Bedarf zusätzlich die Sperre am vorgeschalteten Zugang oder an der Firewall.
4. Vor einer Rückschaltung schließe den Besucherport wie in Schritt 1. Gleiche Projektname und Betriebsumgebung der bisherigen Generation ab. Führe für dieses Projekt `preview "$previous_project" "$previous_envfile" exec -T crew bun run admin invalidate-sessions` aus. Wähle und lade die bisherige Generation wie in Schritt 2. Teste beide mitgebrachten Sitzungen und einen frischen Start über den privaten Prüfport. Öffne den Besucherport erst nach dieser Probe.

Wenn eine neue Generation einen der beiden Netzwerkplätze übernimmt, schließe den Besucherzugang vor der Änderung. Prüfe die externen Netzzuordnungen und festen Proxy-Adressen erneut. Erzeuge die gewünschte Route und erstelle den Dienst im dedizierten Proxy-Projekt mit `proxy up -d --force-recreate proxy` neu. Teste den privaten Zugang und den Besucherstatus 503 vor dem Öffnen. Eine alte Generation bleibt bis zum Ende ihrer Rückfallfrist separat erhalten.

Entferne alte Daten ausschließlich nach Ablauf der Rückfallfrist und Abgleich von Host, Projektkennung, Volume-ID und Compose-Projektlabel mit der Demo-Inventarliste. Verwende je Generation ein eigenes Volume und lösche anhand der bestätigten Inventareinträge.

Der Freigabenachweis nennt den konkreten Host, Image-ID oder Manifest-Digest sowie Proxy- und Datenstand. Bis zur Freigabe bleibt der Besucherzugang gesperrt. Das Kennwort bleibt beim isolierten Crew-Dienst.
