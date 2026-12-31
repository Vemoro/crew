import assert from "node:assert/strict";
import { test } from "node:test";
import { createCrewHandler } from "../src/server/request";
import { webConfig } from "../src/server/web-config";
import { createTestDatabase, encodeForm, profileFormContext, seedPerson, type FormFields } from "./runtime";

test("Gespeicherte Bewerbungen bleiben bei unterbrochener Erstanmeldung nutzbar", async t => {
  const database = await createTestDatabase();
  t.after(database.close);
  const db = database.pool;
  const password = "synthetic-application-password";
  await seedPerson(db, "dispo@example.test", "Crew Dispo", password, "admin");
  await seedPerson(db, "bestehend@example.test", "Bestehendes Konto", password);
  await db.query(`
    CREATE TABLE interrupted_sign_in (email text PRIMARY KEY);
    INSERT INTO interrupted_sign_in VALUES ('neu@example.test'), ('wechsel@example.test');
    CREATE FUNCTION fail_application_write() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_TABLE_NAME = 'auth_accounts' THEN
        IF EXISTS (SELECT 1 FROM people WHERE auth_id=NEW."userId" AND email='rollback@example.test') THEN
          RAISE EXCEPTION 'synthetischer Fehler vor Commit';
        END IF;
      ELSIF EXISTS (SELECT 1 FROM people JOIN interrupted_sign_in USING (email) WHERE auth_id=NEW."userId") THEN
        RAISE EXCEPTION 'synthetischer Fehler bei Sitzungsanlage';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER fail_before_commit BEFORE INSERT ON auth_accounts FOR EACH ROW EXECUTE FUNCTION fail_application_write();
    CREATE TRIGGER fail_after_commit BEFORE INSERT ON auth_sessions FOR EACH ROW EXECUTE FUNCTION fail_application_write();`);
  const advertisement = "/anzeigen/10000000-0000-4000-8000-000000000001";
  await db.query(`INSERT INTO events (id,title,location) VALUES (10,'Fiktiver Einsatz','Musterstadt');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    VALUES (11,10,'Fiktive Schicht','2099-01-03T11:00:00Z','2099-01-03T13:00:00Z',1,8000,'[]','[]','pool');
    INSERT INTO advertisement_approvals(attempt,shift,channel,channel_key,snapshot,snapshot_hash)
    VALUES ('20000000-0000-4000-8000-000000000001',11,'Fiktiver Kanal','fiktiver kanal',
      '{"title":"Fiktive Anzeige","work":"Öffentliche Aufgabe","requirements":"","location":"Musterstadt",
        "compensation":"80 EUR","starts":"2099-01-03T11:00:00Z","ends":"2099-01-03T13:00:00Z",
        "available":1,"timezone":"Europe/Berlin"}'::jsonb,'synthetic-approval');
    INSERT INTO public_advertisements(reference,shift,channel_key,approval,expires_at)
    VALUES ('10000000-0000-4000-8000-000000000001',11,'fiktiver kanal','20000000-0000-4000-8000-000000000001','2099-01-03T11:00:00Z');`);

  const origin = "http://127.0.0.1:8080";
  const secret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = "synthetic-interrupted-sign-in-test-secret";
  const open = createCrewHandler(db, db, webConfig({ CREW_ORIGIN: origin }));
  const paused = createCrewHandler(db, db, webConfig({ CREW_ORIGIN: origin, CREW_REGISTRATION: "paused" }));
  if (secret === undefined) delete process.env.CREW_AUTH_SECRET;
  else process.env.CREW_AUTH_SECRET = secret;
  const visit = (path: string, data?: FormFields, cookie = "", source = origin, handler = open) =>
    handler(new Request(origin + path, { method: data ? "POST" : "GET",
      headers: { origin: source, ...(cookie ? { Cookie: cookie } : {}) }, body: data && encodeForm(data) }));
  const signIn = (email: string, cookie?: string, credential = password) =>
    visit("/anmelden", { email, password: credential }, cookie);
  const sessionCookie = (response: Response) => response.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
  const application = (email: string, name: string) => ({ email, name, password });
  const context = (email: string) => db.query(`SELECT p.status, count(a.id)::int AS credentials FROM people p
    LEFT JOIN auth_accounts a ON a."userId"=p.auth_id AND a."providerId"='credential' WHERE p.email=$1 GROUP BY p.id`, [email]);

  const publicPage = await visit(advertisement);
  assert.equal(publicPage.status, 200);
  assert.match(await publicPage.text(), /href="\/registrieren">Für den Personalpool bewerben/);
  const result = await visit("/registrieren", application("neu@example.test", "Neue Bewerbung"));
  const response = await result.text();
  assert.equal(result.status, 200);
  assert.equal(sessionCookie(result), "");
  assert.match(response, /Deine Bewerbung wurde gespeichert/);
  assert.match(response, /action="\/anmelden"/);
  assert.doesNotMatch(response, /synthetic-application-password|Neue Bewerbung|Erwartete Vergütung/);
  assert.deepEqual((await context("neu@example.test")).rows, [{ status: "pending", credentials: 1 }]);
  assert.match(await (await visit("/")).text(), /Bei Crew anmelden/);
  const admin = sessionCookie(await signIn("dispo@example.test"));
  assert.match(await (await visit("/dispo", undefined, admin)).text(), /Neue Bewerbung/);

  const existing = sessionCookie(await signIn("bestehend@example.test"));
  const second = await visit("/registrieren", application("wechsel@example.test", "Anderes Konto"), existing);
  assert.equal(sessionCookie(second), "");
  assert.match(await second.text(), /Dein bisheriges Konto bleibt bis zum erfolgreichen Wechsel angemeldet/);
  const wrong = await signIn("wechsel@example.test", existing, "kein-richtiges-passwort");
  assert.equal(wrong.status, 422);
  const retry = await wrong.text();
  assert.match(retry, /action="\/anmelden"/);
  assert.match(retry, /Zum bisherigen Konto/);
  assert.match(retry, /Zum neuen Konto wechseln/);
  assert.doesNotMatch(retry, /kein-richtiges-passwort|Deine Bewerbung wurde gespeichert/);
  assert.match(await (await visit("/", undefined, existing)).text(), /Bestehendes Konto/);
  assert.deepEqual((await context("wechsel@example.test")).rows, [{ status: "pending", credentials: 1 }]);
  await db.query("DELETE FROM interrupted_sign_in");
  const entered = await signIn("wechsel@example.test", existing);
  assert.equal(entered.status, 303);
  const personal = await (await visit("/", undefined, sessionCookie(entered))).text();
  assert.match(personal, /Anderes Konto/);
  assert.match(personal, /In Prüfung/);
  assert.match(await (await visit("/", undefined, existing)).text(), /Bei Crew anmelden/);
  const applicationPath = `${advertisement}/bewerben`;
  const anonymousEntry = await visit(`${applicationPath}?returnTo=https://fiktiv.example.test`);
  assert.equal(anonymousEntry.status, 303);
  assert.equal(anonymousEntry.headers.get("Location"), "/anmelden");
  const recoveredLogin = await signIn("neu@example.test");
  assert.equal(recoveredLogin.status, 303);
  const applicantCookie = sessionCookie(recoveredLogin);
  const statusPage = await visit(applicationPath, undefined, applicantCookie);
  assert.equal(statusPage.status, 303);
  assert.equal(statusPage.headers.get("Location"), "/");
  assert.match(await (await visit("/", undefined, applicantCookie)).text(), /In Prüfung/);
  const applicant = (await db.query("SELECT id,application_revision FROM people WHERE email='neu@example.test'")).rows[0];
  const profile = await (await visit(`/dispo?profil=${applicant.id}`, undefined, admin)).text();
  const rejection = await visit("/dispo/freigabe", { person: applicant.id, revision: applicant.application_revision,
    status: "rejected", formContext: profileFormContext(profile) }, admin);
  assert.equal(rejection.status, 303);
  const rejectedEntry = await visit(applicationPath, undefined, applicantCookie);
  assert.equal(rejectedEntry.status, 303);
  assert.equal(rejectedEntry.headers.get("Location"), "/");
  assert.match(await (await visit("/", undefined, applicantCookie)).text(), /Abgelehnt/);
  assert.equal((await db.query("SELECT count(*)::int AS count FROM responses")).rows[0].count, 0);

  const rolledBack = await visit("/registrieren", application("rollback@example.test", "Abbruch"));
  assert.equal(rolledBack.status, 500);
  assert.doesNotMatch(await rolledBack.text(), /Deine Bewerbung wurde gespeichert|synthetischer Fehler/);
  assert.deepEqual((await context("rollback@example.test")).rows, []);
  const duplicate = await visit("/registrieren", { ...application("neu@example.test", "Doppelt"), password: "anderes-synthetisches-passwort" });
  assert.equal(duplicate.status, 422);
  assert.doesNotMatch(await duplicate.text(), /Deine Bewerbung wurde gespeichert/);
  assert.equal((await signIn("neu@example.test", "", "anderes-synthetisches-passwort")).status, 422);
  assert.equal((await signIn("neu@example.test")).status, 303);
  assert.equal((await visit("/registrieren", application("pausiert@example.test", "Pause"), "", origin, paused)).status, 422);
  assert.equal((await visit("/registrieren", application("fremd@example.test", "Fremd"), "", "https://fremd.example.test")).status, 422);
  assert.deepEqual((await context("pausiert@example.test")).rows, []);
  assert.deepEqual((await context("fremd@example.test")).rows, []);
});
