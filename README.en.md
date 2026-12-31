<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/marke/crew-logo-dunkel.svg">
  <img src="docs/marke/crew-logo-hell.svg" alt="Crew" width="206">
</picture>

# Vemoro Crew

[Deutsch](README.md) · English

Vemoro Crew is self-hosted staff pool and shift scheduling for event teams, clubs, and businesses with changing assignments. Schedulers review applications and qualifications, offer shifts to the pool or to invited people, and confirm assignments. In the invitation dialog, schedulers can search eligible pool members by name or email address. Pool members use their own portal to respond to offers and check assignments, tasks, and expected pay.

[Product page (German)](https://vemoro.de/crew/) · [Quickstart](#quickstart) · [Releases](https://github.com/Vemoro/crew/releases) · [Contributing](CONTRIBUTING.en.md)

This README describes the development version on `main`. Check the release notes for the features available in a published version.

## How a shift gets staffed

1. **Build your pool.** Applicants enter their details and usual availability. Staff can also mark individual days when they are unavailable. The scheduler opens a profile by name to load its qualifications and proof requests, approve applicants, and review supporting documents. The link back to the staff list keeps the selected filters. The scheduler can filter the pool by a verified qualification valid today. Crew checks qualifications again for the actual shift when confirming an assignment. To correct an invalid imported expiry date, staff open “Nachweis bearbeiten” (edit proof) in their profile and enter a valid date or select “Unbegrenzt” (no expiry). “Vorhandene PDF behalten” keeps the existing PDF. The scheduler then reviews the updated qualification.
2. **Offer a shift.** The scheduler sets the time, location, number of places, and flat rate. They can require qualifications or ask questions, then publish to the active pool or send individual invitations. The invitation list shows the response status for each person, including unanswered and declined invitations. For upcoming shifts that still have open places and have not been cancelled, schedulers can save and preview an internal advertisement draft using separate public-facing fields. They can approve a specific version per channel for manual sharing and see when past approvals are outdated. After sharing, they can record the portal reference, confirm visibility after checking the listing, and record its closure. They can explicitly make an approved version accessible via a public Crew link that stays closed once withdrawn or filled. Once admitted to the pool, eligible people can reopen the same active link and explicitly express interest in the shift.
3. **Confirm the assignment.** Pool members can filter open shifts by location and day. The back link from an offer and navigation between shifts, applications, tasks and profile in the portal overview keep the filters in place. The list and offer details flag overlaps with the member's own confirmed shifts. Members can still express interest. When the scheduler confirms an assignment, Crew checks capacity, overlapping assignments, and required qualifications. The member sees the confirmed shift and expected pay in the portal and can download a single calendar file for the assignment. Before the shift starts, the scheduler can adjust the capacity of a published shift while preserving existing assignments. If you opened the assignment form before the update, reopen the shift before confirming a new assignment.

Before cancelling an assignment, the confirmation shows the start, end, and shift number. Closing the confirmation keeps the assignment. When JavaScript is unavailable, Crew opens the confirmation on a separate page.

Watch the scheduler and the pool member go from application to a confirmed shift in 34 seconds. Recorded in Crew 0.1.3.0 with synthetic data. [Download the walkthrough (MP4)](docs/ansichten/crew-ablauf-0.1.3.0.mp4?raw=true) · [Try both roles locally (German)](docs/demo.md#lokale-probe-mit-beiden-rollen)

When a task shows **Ersatz erforderlich** (replacement required), **Nachweis bearbeiten** opens the existing qualification record. If the record is unavailable, **Zum aktuellen Profil** takes the member back to their profile.

The staff portal below shows a fictional event and a confirmed setup shift. The application interface is currently in German.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/ansichten/personalportal-dunkel.png">
  <img src="docs/ansichten/personalportal-hell.png" alt="Staff portal showing a confirmed setup shift, €80 in expected pay, and an open teardown shift." width="960">
</picture>

[Light screenshot](docs/ansichten/personalportal-hell.png) · [Dark screenshot](docs/ansichten/personalportal-dunkel.png)

Crew runs on its own. An optional read-only Desk connection can bring project details into a new event. The portal totals the flat rates for confirmed upcoming and ongoing shifts. Payroll runs in your payroll system. Exchanging settlement data with Haben is planned. [Roadmap](docs/roadmap.en.md)

## Quickstart

You need Docker with Compose, Bash, OpenSSL, `curl`, and `sha256sum`. Download the source archive and `SHA256SUMS` from the same release. Run `sha256sum --check SHA256SUMS` beside the archive, then extract the verified archive and open its project folder. [Latest release](https://github.com/Vemoro/crew/releases/latest) · [Source package verification (German)](docs/quellpaket.md#paket-prüfen-und-installieren)

The current release uses Compose to build Crew from source and applies database migrations on startup. For a local trial, generate separate secrets for PostgreSQL and Crew. Use an admin password of 12 to 128 characters with no line breaks. For a longer-running installation, keep the database password and signing secret in a protected environment.

```bash
export CREW_DB_PASSWORD="$(openssl rand -hex 32)"
export CREW_AUTH_SECRET="$(openssl rand -hex 32)"
docker compose up --build -d
curl --fail --retry 5 --retry-all-errors http://localhost:8080/ready
```

Continue with admin setup once `/ready` responds successfully.

```sh
IFS= read -r -s -p 'Crew admin password: ' CREW_ADMIN_PASSWORD
printf '\n'
export CREW_ADMIN_PASSWORD
docker compose run --rm -e CREW_ADMIN_PASSWORD crew bun run admin dispo@example.test "Crew Scheduler"
unset CREW_ADMIN_PASSWORD
```

1. Open `http://localhost:8080` and choose **Anmelden** to sign in as the scheduler at `dispo@example.test`.
2. In a separate browser profile, choose **Registrieren** and register a fictional staff member with an `example.test` address. In the scheduler profile, choose **In den Pool aufnehmen** for that applicant and save the decision.
3. As the scheduler, create a sample event with **Einsatz anlegen** and a future shift with **Schicht hinzufügen**. Set a flat rate, choose **Aktiver Pool** in the publishing form, then review and confirm publication.
4. As the pool member, open the shift and choose **Interesse melden**. As the scheduler, choose **Besetzung bestätigen** for the response. Refresh the staff portal to check the assignment and expected pay.

Run `docker compose stop` to pause the trial. Compose keeps the containers and the PostgreSQL volume. Before closing the shell, save the existing `CREW_DB_PASSWORD` and `CREW_AUTH_SECRET` values in a [protected local `.env` file](docs/installation.md#docker-compose). Keep using the protected file if it already exists. When creating a new file on a Linux filesystem, protect the empty file with `chmod 600 .env` before entering the values.

Compose reads the file the next time you run a command from the same project folder. Use the same Compose project name for `stop` and `start` as you did at startup. If you set it with `-p` or `COMPOSE_PROJECT_NAME`, supply it again.

```sh
docker compose start
curl --fail --retry 5 --retry-all-errors http://localhost:8080/ready
```

Once `/ready` responds successfully, sign in with your existing scheduler account and open the sample event.

[Installation and upgrades (German)](docs/installation.md) · [HTTPS setup (German)](docs/installation.md#https-hinter-einem-reverse-proxy) · [Backup and restore (German)](docs/sicherung.md)

## Get involved

Test a workflow with fictional data, report a bug, or pick up an issue. [Contributing](CONTRIBUTING.en.md) · [Roadmap](docs/roadmap.en.md) · [Discussions](https://github.com/Vemoro/crew/discussions) · [Private security reporting](SECURITY.en.md)

Crew is licensed under [AGPL-3.0-only](LICENSE).
