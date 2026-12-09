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
const evidence = "%PDF-1.4\n% Crew synthetischer Nachweis\n%%EOF\n";
const declineShift = 3;
const declinePerson = 2;
const declinePath = `/schichten/${declineShift}`;
const repository = fileURLToPath(new URL("../", import.meta.url));
const composeArgs = (project: string, args: string[]) => ["compose", "-f", fileURLToPath(new URL("../compose.yaml", import.meta.url)), "-p", project, ...args];
const composeOptions = {
  env: { ...process.env, CREW_PORT: "0", CREW_ORIGIN: origin, CREW_REGISTRATION: "open", CREW_TRUSTED_PROXY: "",
    CREW_DB_PASSWORD: "synthetic-restore-db-password", CREW_AUTH_SECRET: "synthetic-restore-auth-secret-for-tests" },
  cwd: repository,
  encoding: "utf8" as const,
  windowsHide: true,
};
const compose = (project: string, args: string[], input?: string) => execFileSync("docker", composeArgs(project, args), {
  ...composeOptions, input, stdio: ["pipe", "pipe", "pipe"],
}).trim();
const maintenance = (project: string, ...args: string[]) => compose(project, ["run", "--rm", "-T", "crew", "bun", "run", "admin", ...args]);
const sql = (project: string, input: string, format: string[] = []) => compose(project, ["exec", "-T", "postgres", "psql",
  "-X", "-U", "crew", "-d", "crew", "--single-transaction", "-v", "ON_ERROR_STOP=1", ...format], input);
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

async function verify(base: string) {
  const admin = await login(base, "dispo@example.test");
  const staff = await login(base, "mira@example.test");
  const other = await login(base, "leni@example.test");
  const planning = await (await fetch(base + "/dispo", { headers: { Cookie: admin } })).text();
  assert.match(planning, /Stadtfest West/);
  assert.match(planning, /1 von 2 Plätzen besetzt/);
  assert.match(planning, /0 von 1 Plätzen besetzt/);
  assert.match(planning, /Eingeladen: Mira Nord/);
  assert.match(planning, /Welcher Treffpunkt\?[\s\S]+Tor 4/);
  const personal = await (await fetch(base, { headers: { Cookie: staff } })).text();
  assert.match(personal, /Erwartete Vergütung<\/span><strong>80,00\s€/);
  const pdf = await fetch(base + "/nachweis/1", { headers: { Cookie: staff } });
  assert.equal(pdf.status, 200);
  assert.deepEqual(Buffer.from(await pdf.arrayBuffer()), Buffer.from(evidence));
  assert.equal((await fetch(base + "/nachweis/1", { headers: { Cookie: other } })).status, 404);
}

type DeclineRecord = { attempt: string; declined_at: string | null; placement_revision: number };

function declineRecord(project: string): DeclineRecord | null {
  return JSON.parse(sql(project, `SELECT coalesce((SELECT json_build_object('attempt', i.attempt,
    'declined_at', to_char(i.declined_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'placement_revision',s.placement_revision) FROM invitations i JOIN shifts s ON s.id=i.shift
    WHERE i.shift=${declineShift} AND i.person=${declinePerson}), 'null'::json);`, ['-At']));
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
  const formContext = dialog.match(/name="formContext" value="([0-9a-f]{64})"/)?.[1];
  assert.ok(invitation && formContext);
  const response = await fetch(base + "/einladung-ablehnen", { method: "POST", redirect: "manual", headers: { Origin: origin, Cookie: cookie },
    body: new URLSearchParams({ shift: String(declineShift), invitation, formContext }) });
  assert.equal(response.status, 303);
  assert.equal(response.headers.get("location"), "/#bewerbungen");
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
      assert.match(html, /<h1>Einladung zum Funkdienst<\/h1>/);
      assert.match(html, /action="\/interesse"/);
      assert.doesNotMatch(html, /Einladung abgelehnt/);
    } else assert.doesNotMatch(html, /Einladung zum Funkdienst|Einladung abgelehnt/);
  }
  const admin = await login(base, "dispo@example.test");
  const planning = await fetch(base + "/dispo", { redirect: "manual", headers: { Cookie: admin } });
  assert.equal(planning.status, 200);
  const html = await planning.text();
  if (declined) assert.match(html, /Mira Nord \(Einladung abgelehnt\)/);
  else assert.doesNotMatch(html, /Einladung abgelehnt/);
}

function verifyDeclineExport(project: string, timestamp: string) {
  const exported = compose(project, ["run", "--rm", "-T", "crew", "sh", "-c",
    "bun run people export mira@example.test /tmp/crew-restore-export >/dev/null && cat /tmp/crew-restore-export/profil.json"]);
  const profile: { person: { id: number }; invitations: { shift_id: number; declined_at: string | null }[] } = JSON.parse(exported);
  assert.equal(profile.person.id, declinePerson);
  assert.equal(profile.invitations.find(invitation => invitation.shift_id === declineShift)?.declined_at, new Date(timestamp).toISOString());
}

function verifyDeclineConflicts(project: string, record: DeclineRecord) {
  sql(project, `UPDATE invitations SET attempt=gen_random_uuid() WHERE shift=${declineShift} AND person=${declinePerson};`);
  const different = declineRecord(project);
  assert.ok(different && different.attempt !== record.attempt && different.declined_at === null);
  assert.equal(reconcileDecline(project, record), false, "abweichender Einladungsversuch");
  assert.deepEqual(declineRecord(project), different);
  sql(project, `DELETE FROM invitations WHERE shift=${declineShift} AND person=${declinePerson};`);
  assert.equal(reconcileDecline(project, record), false, "fehlende Einladung");
  assert.equal(declineRecord(project), null);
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
    INSERT INTO qualifications (id,person,name,verified,evidence)
      VALUES (1,2,'Staplerschein',1,decode('${Buffer.from(evidence).toString("hex")}','hex'));
    INSERT INTO events (title,location) VALUES ('Stadtfest West','Musterhalle');
    INSERT INTO shifts (event,title,starts,ends,slots,cents,requirements,questions,visibility) VALUES
      (1,'Aufbau','2099-01-01T10:00:00.000Z','2099-01-01T14:00:00.000Z',2,8000,'[]','["Welcher Treffpunkt?"]','invite'),
      (1,'Abbau','2099-01-01T15:00:00.000Z','2099-01-01T17:00:00.000Z',1,4500,'[]','[]','pool'),
      (1,'Einladung zum Funkdienst','2099-01-02T10:00:00.000Z','2099-01-02T12:00:00.000Z',2,6400,'[]','[]','invite');
    INSERT INTO invitations (shift,person) VALUES (1,2),(${declineShift},${declinePerson}),(${declineShift},3);
    INSERT INTO responses (shift,person,status,answers) VALUES (1,2,'assigned','["Tor 4"]');
  `);
  const oldCookie = { Cookie: await login(sourceBase, "mira@example.test") };
  const untouchedCookie = { Cookie: await login(sourceBase, "mira@example.test") };
  await verify(sourceBase);
  const originalInvitation = declineRecord(source);
  assert.ok(originalInvitation && originalInvitation.declined_at === null);
  compose(source, ["stop", "crew"]);
  const backup = dump(source);
  assert.match(backup, /PostgreSQL database dump/);
  for (const project of [target, broken, fallback]) database(project);
  sql(target, backup);
  sql(fallback, backup);

  const liveSource = await start(source);
  const oldPortal = await fetch(liveSource, { headers: oldCookie });
  assert.equal(oldPortal.status, 200);
  const context = (await oldPortal.text()).match(/name="formContext" value="([a-f0-9]{64})"/)?.[1];
  assert.ok(context);
  const logout = await fetch(liveSource + "/abmelden", { method: "POST", redirect: "manual",
    headers: { ...oldCookie, Origin: origin }, body: new URLSearchParams({ formContext: context }) });
  assert.equal(logout.status, 303);
  await declineInvitation(liveSource);
  const recordedDecline = declineRecord(source);
  assert.ok(recordedDecline?.declined_at);
  assert.equal(recordedDecline.attempt, originalInvitation.attempt);
  await verifyDecline(liveSource, "Quelle nach Ablehnung", true);
  maintenance(target, "invalidate-sessions");
  const targetBase = await start(target);
  assert.equal((await fetch(targetBase + "/nachweis/1", { headers: oldCookie })).status, 404);
  assert.equal((await fetch(targetBase + "/nachweis/1", { headers: untouchedCookie })).status, 404);
  assert.deepEqual(declineRecord(target), originalInvitation);
  await verifyDecline(targetBase, "Wiederanlauf vor Abgleich", false);
  assert.equal(reconcileDecline(target, recordedDecline), true);
  assert.deepEqual(declineRecord(target), recordedDecline);
  assert.equal(reconcileDecline(target, recordedDecline), false, "wiederholter Abgleich");
  assert.deepEqual(declineRecord(target), recordedDecline);
  await verifyDecline(targetBase, "Wiederanlauf nach Abgleich", true);
  verifyDeclineExport(target, recordedDecline.declined_at);
  verifyDeclineConflicts(fallback, recordedDecline);
  assert.deepEqual(declineRecord(source), recordedDecline);
  await verify(targetBase);

  assert.throws(() => sql(broken, backup + "\nINVALID BACKUP;\n"), /syntax error/);
  assert.match(sql(broken, "SELECT to_regclass('public.people') IS NULL AS empty;"), /empty[\s|+-]+t\b/);
  assert.equal((await fetch(liveSource + "/nachweis/1", { headers: oldCookie })).status, 404);
  assert.equal((await fetch(liveSource + "/nachweis/1", { headers: untouchedCookie })).status, 200);
  await verify(liveSource);
  maintenance(fallback, "invalidate-sessions");
  await verify(await start(fallback));
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repository, encoding: "utf8" }).trim();
  console.log("Compose-Restore: Sitzungen, Konten, PDF, Einladungen, Rückmeldungen und Besetzung geprüft.");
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
