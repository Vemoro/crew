import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const name = "crew-restore-" + randomBytes(5).toString("hex");
const source = name + "-source";
const target = name + "-target";
const broken = name + "-invalid";
const fallback = name + "-fallback";
const origin = "http://localhost:8080";
const password = "synthetic-restore-password";
const requestNote = "Bitte aktuellen Staplernachweis einreichen.";
const evidence = "%PDF-1.4\n% Crew synthetischer Nachweis\n%%EOF\n";
const invitationShift = 3;
const withdrawnPerson = 2;
const declineShift = 4;
const declinePerson = 2;
const declinePath = `/schichten/${declineShift}`;
const repository = fileURLToPath(new URL("../", import.meta.url));
const composeArgs = (project: string, args: string[]) => ["compose", "-f", fileURLToPath(new URL("../compose.yaml", import.meta.url)), "-p", project, ...args];
const composeOptions = {
  env: { ...process.env, CREW_PORT: "0", CREW_ORIGIN: origin, CREW_REGISTRATION: "open", CREW_TRUSTED_PROXY: "",
    CREW_DB_PASSWORD: "synthetic-restore-db-password", CREW_AUTH_SECRET: "synthetic-restore-auth-secret-for-tests",
    CREW_DESK_ORIGIN: "", CREW_DESK_READ_TOKEN: "" },
  cwd: repository,
  encoding: "utf8" as const,
  windowsHide: true,
};
const compose = (project: string, args: string[], input?: string) => execFileSync("docker", composeArgs(project, args), {
  ...composeOptions, input, stdio: ["pipe", "pipe", "pipe"],
}).trim();
const maintenance = (project: string, ...args: string[]) => compose(project, ["run", "--rm", "-T", "crew", "bun", "run", "admin", ...args]);
const sql = (project: string, input: string, ...outputOptions: string[]) => compose(project, ["exec", "-T", "postgres", "psql",
  "-X", "-U", "crew", "-d", "crew", "--single-transaction", "-v", "ON_ERROR_STOP=1", ...outputOptions], input);
const dump = (project: string) => compose(project, ["exec", "-T", "postgres", "pg_dump", "-U", "crew", "--no-owner", "--no-acl", "crew"]);
const database = (project: string) => compose(project, ["up", "-d", "--wait", "postgres"]);

async function start(project: string) {
  compose(project, ["up", "-d"]);
  const base = "http://" + compose(project, ["port", "crew", "8080"]).replace("\r", "");
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try {
      const ready = await fetch(base + "/ready", { signal: AbortSignal.timeout(1000) });
      if (ready.ok) {
        await ready.text();
        return base;
      }
    } catch {
      // Der Container kann bereits gebunden sein, bevor Crew bereit ist.
    }
    await delay(500);
  }
  throw new Error("Crew wurde im Compose-Prüfprojekt nicht bereit.");
}

async function login(base: string, email: string) {
  const result = await fetch(base + "/anmelden", { method: "POST", redirect: "manual", headers: { origin },
    body: new URLSearchParams({ email, password }) });
  assert.equal(result.status, 303);
  const cookie = result.headers.get("set-cookie");
  assert.ok(cookie);
  return cookie.split(";")[0];
}

function requestSnapshot(project: string) {
  return JSON.parse(sql(project, `SELECT row_to_json(entry) FROM (
    SELECT r.person,r.name,r.state,r.pdf_required,r.revision AS request_revision,
      q.id AS proof_id,q.revision AS proof_revision,q.verified,q.valid_until
    FROM qualification_requests r JOIN qualifications q USING (person,name)
    WHERE r.person=2 AND r.name='staplerschein'
  ) entry;`, "--tuples-only", "--no-align")) as {
    person: number; name: string; state: string; request_revision: number; pdf_required: boolean;
    proof_id: number; proof_revision: number; verified: number; valid_until: string;
  };
}

function invitationSnapshot(project: string, shift = invitationShift) {
  const result = sql(project, `SELECT json_build_object('revision',s.placement_revision,'invitations',coalesce((
    SELECT json_agg(i ORDER BY i.person) FROM (
      SELECT person,attempt,declined_at FROM invitations WHERE shift=s.id
    ) i
  ),'[]'::json)) FROM shifts s WHERE s.id=${shift};`, "--tuples-only", "--no-align");
  return JSON.parse(result) as {
    revision: number; invitations: Array<{ person: number; attempt: string; declined_at: string | null }>;
  };
}

function formContext(html: string) {
  const value = html.match(/name="formContext" value="([a-f0-9]{64})"/)?.[1];
  assert.ok(value);
  return value;
}

async function view(base: string, path: string, cookie: string) {
  const response = await fetch(base + path, { headers: { Cookie: cookie } });
  assert.equal(response.status, 200);
  return response.text();
}

async function submit(base: string, path: string, cookie: string, fields: Record<string, string> | FormData) {
  const response = await fetch(base + path, { method: "POST", redirect: "manual",
    headers: { Cookie: cookie, Origin: origin }, body: fields instanceof FormData ? fields : new URLSearchParams(fields) });
  assert.equal(response.status, 303, path);
}

function assertTask(html: string, status: string) {
  const request = /<strong>staplerschein<\/strong><span class="status [^"]+"><span aria-hidden="true"><\/span>([^<]+)<\/span><p class="preserve">([^<]+)<\/p>/.exec(html);
  assert.deepEqual(request?.slice(1), [status, requestNote]);
}

async function verify(base: string, taskStatus = "Ersatz erforderlich") {
  const admin = await login(base, "dispo@example.test");
  const staff = await login(base, "mira@example.test");
  const other = await login(base, "leni@example.test");
  const planning = await view(base, "/dispo?profil=2", admin);
  for (const text of ['Stadtfest West','1 von 2 Plätzen besetzt','0 von 1 Plätzen besetzt','Nicht verfügbar am 01.01.2099']) assert.ok(planning.includes(text), text);
  assert.match(planning, /<ul[^>]+aria-labelledby="invitation-statuses-1"[^>]*><li>Mira Nord (?:<[^>]+>)*Eingeteilt<\/span><\/li>/);
  assert.match(planning, /Welcher Treffpunkt\?[\s\S]+Tor 4/);
  assert.match(await view(base, "/dispo/anzeigenentwurf/2", admin), /Vorschau der gespeicherten Fassung.*Synthetische Abbauhilfe.*Öffentliche Musterstadt.*Freie Plätze: 1/);
  const personal = await view(base, "/", staff);
  for (const html of [planning, personal]) {
    assert.match(html, /staplerschein<\/strong><span[^>]*><span>Geprüft<\/span>/);
    assertTask(html, taskStatus);
  }
  const otherPortal = await view(base, "/", other);
  assert.match(personal, /<time datetime="2099-01-01">01\.01\.2099<\/time>/i);
  assert.doesNotMatch(otherPortal, /<time datetime="2099-01-01"/i);
  assert.doesNotMatch(otherPortal, /<strong>staplerschein<\/strong>/);
  assert.ok(!otherPortal.includes(requestNote));
  assert.match(personal, /Erwartete Vergütung<\/span><strong>80,00\s€/);
  const pdf = await fetch(base + "/nachweis/1", { headers: { Cookie: staff } });
  assert.equal(pdf.status, 200);
  assert.deepEqual(Buffer.from(await pdf.arrayBuffer()), Buffer.from(evidence));
  assert.equal((await fetch(base + "/nachweis/1", { headers: { Cookie: other } })).status, 404);
}

async function verifyInvitation(base: string, expected: 200 | 404, stage: string) {
  const ready = await fetch(base + "/ready");
  assert.equal(ready.status, 200, stage);
  await ready.text();
  const cases = [["mira@example.test", expected], ["leni@example.test", 200], ["noa@example.test", 404]] as const;
  for (const [email, status] of cases) {
    const cookie = await login(base, email);
    const response = await fetch(`${base}/schichten/${invitationShift}`, { redirect: "manual", headers: { Cookie: cookie } });
    assert.equal(response.status, status, `${stage}, ${email}`);
    const body = await response.text();
    if (status === 200) assert.match(body, /<h1>Einladung zum Funkdienst<\/h1>/);
    else assert.doesNotMatch(body, /Einladung zum Funkdienst/);
  }
}

async function withdrawInvitation(base: string) {
  const cookie = await login(base, "dispo@example.test");
  const planning = await view(base, "/dispo", cookie);
  const dialogId = `invitation-withdraw-${invitationShift}-${withdrawnPerson}`;
  const dialog = planning.match(new RegExp(`<dialog id="${dialogId}"[^]*?</dialog>`))?.[0];
  assert.ok(dialog);
  assert.match(dialog, /action="\/dispo\/einladung-zuruecknehmen"/);
  const invitation = dialog.match(/name="invitation" value="([a-f0-9-]{36})"/)?.[1];
  assert.ok(invitation);
  await submit(base, "/dispo/einladung-zuruecknehmen", cookie, {
    shift: String(invitationShift), person: String(withdrawnPerson), invitation, formContext: formContext(dialog),
  });
}

type DeclineRecord = { attempt: string; declined_at: string | null; placement_revision: number };

function declineRecord(project: string): DeclineRecord | null {
  return JSON.parse(sql(project, `SELECT coalesce((SELECT json_build_object('attempt', i.attempt,
    'declined_at', to_char(i.declined_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'placement_revision',s.placement_revision) FROM invitations i JOIN shifts s ON s.id=i.shift
    WHERE i.shift=${declineShift} AND i.person=${declinePerson}), 'null'::json);`, "--tuples-only", "--no-align"));
}

function reconcileDecline(project: string, record: DeclineRecord) {
  assert.match(record.attempt, /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  assert.ok(record.declined_at);
  assert.match(record.declined_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/);
  // Only for the synthetic isolated restore: replay the recorded fact without impersonating the person.
  const updated = sql(project, `WITH applied AS (UPDATE invitations SET declined_at='${record.declined_at}'::timestamptz
      WHERE shift=${declineShift} AND person=${declinePerson} AND attempt='${record.attempt}'::uuid AND declined_at IS NULL RETURNING shift)
    UPDATE shifts SET placement_revision=placement_revision+1 FROM applied WHERE shifts.id=applied.shift;`);
  assert.match(updated, /^UPDATE [01]$/);
  return updated === "UPDATE 1";
}

async function declineInvitation(base: string) {
  const cookie = await login(base, "mira@example.test");
  const offer = await fetch(base + declinePath, { redirect: "manual", headers: { Cookie: cookie } });
  assert.equal(offer.status, 200);
  const dialog = (await offer.text()).match(new RegExp(`<dialog id="decline-invitation-${declineShift}"[^]*?</dialog>`))?.[0];
  assert.ok(dialog);
  const invitation = dialog.match(/name="invitation" value="([0-9a-f-]{36})"/)?.[1];
  assert.ok(invitation);
  await submit(base, "/einladung-ablehnen", cookie, { shift: String(declineShift), invitation, formContext: formContext(dialog) });
}

async function verifyDecline(base: string, stage: string, declined: boolean) {
  const ready = await fetch(base + "/ready");
  assert.equal(ready.status, 200, stage);
  await ready.text();
  for (const [email, status, ownDecline] of [["mira@example.test", 200, declined], ["leni@example.test", 200, false],
    ["noa@example.test", 404, false]] as const) {
    const cookie = await login(base, email);
    const response = await fetch(base + declinePath, { redirect: "manual", headers: { Cookie: cookie } });
    assert.equal(response.status, status, `${stage}, ${email}`);
    const html = await response.text();
    if (ownDecline) {
      assert.match(html, /Einladung abgelehnt/);
      assert.doesNotMatch(html, /action="\/(?:interesse|einladung-ablehnen)"/);
    } else if (status === 200) {
      assert.match(html, /<h1>Einladung zur Einlassprobe<\/h1>/);
      assert.match(html, /action="\/interesse"/);
      assert.doesNotMatch(html, /Einladung abgelehnt/);
    } else assert.doesNotMatch(html, /Einladung zur Einlassprobe|Einladung abgelehnt/);
  }
  const admin = await login(base, "dispo@example.test");
  const html = await view(base, "/dispo", admin);
  if (declined) assert.match(html, /Mira Nord (?:<[^>]+>)*Einladung abgelehnt/);
  else assert.doesNotMatch(html, /Einladung abgelehnt/);
}

function verifyDeclineExport(project: string, timestamp: string) {
  const exported = compose(project, ["run", "--rm", "-T", "crew", "bun", "-e", `
    const directory = "/tmp/crew-restore-export";
    await Bun.$\`bun run people export mira@example.test \${directory}\`.quiet();
    console.log(await Bun.file(directory + "/profil.json").text());
  `]);
  const profile: { person: { id: number }; invitations: { shift_id: number; declined_at: string | null }[] } = JSON.parse(exported);
  assert.equal(profile.person.id, declinePerson);
  assert.equal(profile.invitations.find(invitation => invitation.shift_id === declineShift)?.declined_at, new Date(timestamp).toISOString());
}

function verifyDeclineConflicts(project: string, record: DeclineRecord) {
  sql(project, `UPDATE invitations SET attempt=gen_random_uuid() WHERE shift=${declineShift} AND person=${declinePerson};`);
  const different = declineRecord(project);
  assert.ok(different && different.attempt !== record.attempt && different.declined_at === null);
  const differentSnapshot = invitationSnapshot(project, declineShift);
  assert.equal(reconcileDecline(project, record), false, "abweichender Einladungsversuch");
  assert.deepEqual(invitationSnapshot(project, declineShift), differentSnapshot);
  sql(project, `DELETE FROM invitations WHERE shift=${declineShift} AND person=${declinePerson};`);
  const missingSnapshot = invitationSnapshot(project, declineShift);
  assert.equal(reconcileDecline(project, record), false, "fehlende Einladung");
  assert.deepEqual(invitationSnapshot(project, declineShift), missingSnapshot);
  assert.equal(declineRecord(project), null);
}

async function finishRestoredRequest(base: string, original: ReturnType<typeof requestSnapshot>) {
  const staff = await login(base, "mira@example.test");
  const home = await view(base, "/", staff);
  const edit = home.match(/href="(\/\?nachweis=1#nachweis-ersetzen)"/)?.[1];
  assert.ok(edit);
  const editor = await view(base, edit, staff);
  assert.match(editor, /Nachweis bearbeiten: staplerschein/);
  const validUntil = "2099-12-31";
  const fields = { formContext: formContext(editor), qualification: String(original.proof_id),
    revision: String(original.proof_revision), validUntil, confirmReplacement: "yes" };
  const upload = new FormData();
  for (const [key, value] of Object.entries(fields)) upload.set(key, value);
  upload.set("evidence", new Blob([evidence], { type: "application/pdf" }), "staplerschein.pdf");
  await submit(base, "/qualifikation", staff, upload);
  const submitted = { ...original, state: "submitted", proof_revision: original.proof_revision + 1,
    verified: 0, valid_until: validUntil };
  assert.deepEqual(requestSnapshot(target), submitted);
  assertTask(await view(base, "/", staff), "In Prüfung");
  const admin = await login(base, "dispo@example.test");
  const adminProfile = await view(base, "/dispo?profil=2", admin);
  assertTask(adminProfile, "In Prüfung");
  await submit(base, "/dispo/nachweis", admin, { formContext: formContext(adminProfile),
    qualification: String(submitted.proof_id), revision: String(submitted.proof_revision) });
  assert.deepEqual(requestSnapshot(target), { ...submitted, state: "done", verified: 1,
    proof_revision: submitted.proof_revision + 1 });
  await verify(base, "Erledigt");
}

try {
  for (const project of [source, target, broken, fallback]) compose(project, ["build"]);
  const sourceBase = await start(source);
  const hash = await Bun.password.hash(password);
  sql(source, `
    INSERT INTO people (id,email,name,role,status) VALUES
      (1,'dispo@example.test','Dispo','admin','active'),(2,'mira@example.test','Mira Nord','staff','active'),
      (3,'leni@example.test','Leni','staff','active'),(4,'noa@example.test','Noa','staff','active');
    INSERT INTO auth_accounts ("userId","providerId","accountId",password)
      SELECT auth_id,'credential',auth_id::text,'${hash}' FROM people;
    INSERT INTO unavailable_days (person,day) VALUES (2,'2099-01-01');
    INSERT INTO qualifications (id,person,name,verified,evidence,valid_until,revision)
      VALUES (1,2,'staplerschein',1,decode('${Buffer.from(evidence).toString("hex")}','hex'),'2000-01-01',4);
    INSERT INTO qualification_requests (person,name,note,state,revision,pdf_required)
      VALUES (2,'staplerschein','${requestNote}','replacement_required',3,true);
    INSERT INTO events (title,location) VALUES ('Stadtfest West','Musterhalle');
    INSERT INTO shifts (event,title,starts,ends,slots,cents,requirements,questions,visibility) VALUES
      (1,'Aufbau','2099-01-01T10:00:00.000Z','2099-01-01T14:00:00.000Z',2,8000,'[]','["Welcher Treffpunkt?"]','invite'),
      (1,'Abbau','2099-01-01T15:00:00.000Z','2099-01-01T17:00:00.000Z',1,4500,'[]','[]','pool'),
      (1,'Einladung zum Funkdienst','2099-01-02T10:00:00.000Z','2099-01-02T12:00:00.000Z',2,6400,'[]','[]','invite'),
      (1,'Einladung zur Einlassprobe','2099-01-03T10:00:00.000Z','2099-01-03T12:00:00.000Z',2,6400,'[]','[]','invite');
    INSERT INTO invitations (shift,person) VALUES (1,2),(${invitationShift},${withdrawnPerson}),(${invitationShift},3),(${declineShift},${declinePerson}),(${declineShift},3);
    INSERT INTO responses (shift,person,status,answers) VALUES (1,2,'assigned','["Tor 4"]');
    INSERT INTO advertisement_drafts (shift,title,work,requirements,location,compensation)
      VALUES (2,'Synthetische Abbauhilfe','Beim Abbau helfen','','Öffentliche Musterstadt','45 EUR pro Schicht');
  `);
  const oldCookie = { Cookie: await login(sourceBase, "mira@example.test") };
  const untouchedCookie = { Cookie: await login(sourceBase, "mira@example.test") };
  await verify(sourceBase);
  await verifyInvitation(sourceBase, 200, "Quelle vor der Sicherung");
  const invitationsInDump = invitationSnapshot(source);
  assert.deepEqual(invitationsInDump.invitations.map(invite => invite.person), [withdrawnPerson, 3]);
  const originalInvitation = declineRecord(source);
  assert.ok(originalInvitation && originalInvitation.declined_at === null);
  const originalDeclineSnapshot = invitationSnapshot(source, declineShift);
  assert.deepEqual(originalDeclineSnapshot.invitations.map(invite => invite.person), [declinePerson, 3]);
  await verifyDecline(sourceBase, "Quelle vor der Sicherung", false);
  const original = requestSnapshot(source);
  assert.deepEqual(original, { person: 2, name: "staplerschein", state: "replacement_required",
    request_revision: 3, pdf_required: true, proof_id: 1, proof_revision: 4, verified: 1, valid_until: "2000-01-01" });
  compose(source, ["stop", "crew"]);
  const backup = dump(source);
  assert.match(backup, /PostgreSQL database dump/);
  for (const project of [target, broken, fallback]) database(project);
  sql(target, backup);
  sql(fallback, backup);

  const liveSource = await start(source);
  const oldPortal = await fetch(liveSource, { headers: oldCookie });
  assert.equal(oldPortal.status, 200);
  const context = formContext(await oldPortal.text());
  const logout = await fetch(liveSource + "/abmelden", { method: "POST", redirect: "manual",
    headers: { ...oldCookie, Origin: origin }, body: new URLSearchParams({ formContext: context }) });
  assert.equal(logout.status, 303);
  await withdrawInvitation(liveSource);
  await verifyInvitation(liveSource, 404, "Quelle nach der Rücknahme");
  const changedInvitations = {
    revision: invitationsInDump.revision + 1,
    invitations: invitationsInDump.invitations.filter(invite => invite.person !== withdrawnPerson),
  };
  assert.deepEqual(invitationSnapshot(source), changedInvitations);
  await declineInvitation(liveSource);
  const recordedDecline = declineRecord(source);
  assert.ok(recordedDecline?.declined_at);
  assert.equal(recordedDecline.attempt, originalInvitation.attempt);
  const declinedSnapshot = invitationSnapshot(source, declineShift);
  assert.equal(declinedSnapshot.revision, originalDeclineSnapshot.revision + 1);
  assert.deepEqual(declinedSnapshot.invitations[1], originalDeclineSnapshot.invitations[1]);
  await verifyDecline(liveSource, "Quelle nach Ablehnung", true);
  maintenance(target, "invalidate-sessions");
  const targetBase = await start(target);
  assert.equal((await fetch(targetBase + "/nachweis/1", { headers: oldCookie })).status, 404);
  assert.equal((await fetch(targetBase + "/nachweis/1", { headers: untouchedCookie })).status, 404);
  await verifyInvitation(targetBase, 200, "Wiederanlauf vor dem Abgleich");
  assert.deepEqual(invitationSnapshot(target), invitationsInDump);
  await withdrawInvitation(targetBase);
  await verifyInvitation(targetBase, 404, "Wiederanlauf nach dem Abgleich");
  assert.deepEqual(invitationSnapshot(target), changedInvitations);
  assert.deepEqual(invitationSnapshot(target, declineShift), originalDeclineSnapshot);
  await verifyDecline(targetBase, "Wiederanlauf vor Abgleich der Ablehnung", false);
  assert.equal(reconcileDecline(target, recordedDecline), true);
  assert.deepEqual(declineRecord(target), recordedDecline);
  assert.deepEqual(invitationSnapshot(target, declineShift), declinedSnapshot);
  assert.equal(reconcileDecline(target, recordedDecline), false, "wiederholter Abgleich");
  assert.deepEqual(invitationSnapshot(target, declineShift), declinedSnapshot);
  await verifyDecline(targetBase, "Wiederanlauf nach Abgleich der Ablehnung", true);
  verifyDeclineExport(target, recordedDecline.declined_at);
  await verify(targetBase);
  assert.deepEqual(requestSnapshot(target), original);
  await finishRestoredRequest(targetBase, original);

  assert.throws(() => sql(broken, backup + "\nINVALID BACKUP;\n"), /syntax error/);
  assert.match(sql(broken, "SELECT to_regclass('public.people') IS NULL AND to_regclass('public.qualification_requests') IS NULL AS empty;"), /empty[\s|+-]+t\b/);
  assert.equal((await fetch(liveSource + "/nachweis/1", { headers: oldCookie })).status, 404);
  assert.equal((await fetch(liveSource + "/nachweis/1", { headers: untouchedCookie })).status, 200);
  await verify(liveSource);
  await verifyInvitation(liveSource, 404, "Quelle nach dem Abgleich auf dem Ziel");
  assert.deepEqual(invitationSnapshot(source), changedInvitations);
  assert.deepEqual(invitationSnapshot(source, declineShift), declinedSnapshot);
  assert.deepEqual(requestSnapshot(source), original);
  maintenance(fallback, "invalidate-sessions");
  const fallbackBase = await start(fallback);
  await verify(fallbackBase);
  await verifyInvitation(fallbackBase, 200, "Unveränderte Vergleichskopie");
  assert.deepEqual(invitationSnapshot(fallback), invitationsInDump);
  assert.deepEqual(requestSnapshot(fallback), original);
  await verifyDecline(fallbackBase, "Vergleichskopie vor Abweichungsprobe", false);
  assert.deepEqual(invitationSnapshot(fallback, declineShift), originalDeclineSnapshot);
  verifyDeclineConflicts(fallback, recordedDecline);
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repository, encoding: "utf8" }).trim();
  console.log("Compose-Restore: Sitzungen, Konten, PDF, Einladungen, Rückmeldungen, Besetzung und Ersatznachforderung geprüft.");
  console.log("Einzelrücknahme: Quelle 200 → 404, Wiederanlauf 200 → 404, Vergleichskopie 200. Weitere Einladung 200, fremdes Konto 404.");
  console.log("Persönliche Ablehnung: Angebot vor Abgleich, Ablehnung in Personalportal, Dispo und Export danach. Zeitstempel erhalten, Wiederholung und abweichender oder fehlender Versuch ohne Änderung.");
  console.log(`Quellstand ${commit}, Laufzeitimage ${compose(source, ["images", "-q", "crew"])}.`);
} finally {
  for (const project of [target, broken, fallback, source]) {
    const cleanup = spawnSync("docker", composeArgs(project, ["down", "-v", "--remove-orphans", "--rmi", "local"]), composeOptions);
    if (cleanup.status !== 0) {
      process.exitCode = 1;
      console.error(`Aufräumen des Prüfprojekts ${project} fehlgeschlagen.`);
    }
  }
}
