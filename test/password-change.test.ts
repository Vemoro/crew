import assert from "node:assert/strict";
import { test } from "node:test";
import { createCrewHandler } from "../src/server/request";
import { webConfig } from "../src/server/web-config";
import { createTestDatabase, encodeForm, seedPerson, type FormFields } from "./runtime";

test("Personal und Dispo ändern das eigene Passwort und widerrufen alle bisherigen Sitzungen", async t => {
  const database = await createTestDatabase();
  t.after(database.close);
  const db = database.pool;
  const password = "synthetic-old-crew-password";
  const replacement = "synthetic-new-crew-password";
  const adminEmail = "dispo@example.test";
  const staffEmail = "mira@example.test";
  const admin = await seedPerson(db, adminEmail, "Crew Dispo", password, "admin");
  const staff = await seedPerson(db, staffEmail, "Mira Nord", password);
  const archived = await seedPerson(db, "gesperrt@example.test", "Gesperrtes Profil", password);
  await db.query("INSERT INTO qualifications (id,person,name,verified,evidence) VALUES (1,$1,'funk',1,decode('255044462D','hex'))", [staff.id]);

  const origin = "http://127.0.0.1:8080";
  const secret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = "synthetic-password-change-test-secret";
  const handler = createCrewHandler(db, db, webConfig({ CREW_ORIGIN: origin }));
  if (secret === undefined) delete process.env.CREW_AUTH_SECRET;
  else process.env.CREW_AUTH_SECRET = secret;
  const visit = (path: string, data?: FormFields, cookie = "", source = origin) =>
    handler(new Request(origin + path, { method: data ? "POST" : "GET",
      headers: { origin: source, ...(cookie ? { Cookie: cookie } : {}) }, body: data && encodeForm(data) }));
  const credentials = (email: string, value: string, cookie?: string) => visit("/anmelden", { email, password: value }, cookie);
  const login = async (email: string, value = password, prior?: string) => {
    const response = await credentials(email, value, prior);
    assert.equal(response.status, 303);
    return response.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
  };
  const page = "/konto/passwort";
  const fields = async (cookie: string) => {
    const response = await visit(page, undefined, cookie);
    assert.equal(response.status, 200);
    const context = /name="formContext" value="([a-f0-9]+)"/.exec(await response.text())?.[1];
    assert.ok(context);
    return { current: password, next: replacement, confirmation: replacement, formContext: context };
  };
  const a = await login(adminEmail);
  const s = await login(staffEmail);
  const s2 = await login(staffEmail);
  const blocked = await login("gesperrt@example.test");
  const blockedForm = await fields(blocked);
  await db.query("UPDATE people SET access_suspended=1 WHERE id=$1", [archived.id]);
  assert.equal((await visit(page, blockedForm, blocked)).status, 422);
  assert.equal((await visit(page, undefined, blocked)).headers.get("location"), "/anmelden");
  const staffForm = await fields(s);
  const adminForm = await fields(a);
  assert.equal((await visit(page, staffForm)).status, 422);
  assert.equal((await visit(page, adminForm, a, "https://fremd.example.test")).status, 422);
  const sessionSwitch = await login(adminEmail, password, s2);
  const stale = await visit(page, staffForm, sessionSwitch);
  assert.equal(stale.status, 422);
  assert.match(await stale.text(), /früheren Sitzung/);
  const switchedAdmin = await fields(sessionSwitch);
  const wrong = await visit(page, { ...staffForm, current: "synthetisch-falsch" }, s);
  assert.equal(wrong.status, 422);
  const wrongBody = await wrong.text();
  assert.match(wrongBody, /aria-describedby="password-current-error" aria-invalid="true"/);
  assert.doesNotMatch(wrongBody, /synthetisch-falsch|synthetic-new-crew-password/);
  const mismatch = await visit(page, { ...staffForm, confirmation: "anders-synthetisch" }, s);
  assert.equal(mismatch.status, 422);
  assert.match(await mismatch.text(), /aria-describedby="password-confirmation-error" aria-invalid="true"/);
  const s3 = await login(staffEmail);
  const secondForm = await fields(s3);

  await db.query(`CREATE FUNCTION refuse_session_delete() RETURNS trigger LANGUAGE plpgsql
    AS $$ BEGIN RAISE EXCEPTION 'synthetischer Fehler nach Passwort-Update'; END $$;
    CREATE TRIGGER refuse_session_delete BEFORE DELETE ON auth_sessions FOR EACH ROW EXECUTE FUNCTION refuse_session_delete();`);
  const failed = await visit(page, staffForm, s);
  assert.equal(failed.status, 500);
  assert.doesNotMatch(await failed.text(), /synthetischer Fehler|synthetic-new-crew-password/);
  await db.query("DROP TRIGGER refuse_session_delete ON auth_sessions");
  assert.equal((await visit(page, undefined, s)).status, 200);
  assert.equal((await visit(page, undefined, s3)).status, 200);
  assert.equal((await credentials(staffEmail, replacement)).status, 422);

  const concurrent = await Promise.all([
    visit(page, staffForm, s),
    visit(page, { ...secondForm, next: "second-synthetic-password", confirmation: "second-synthetic-password" }, s3),
  ]);
  assert.deepEqual(concurrent.map(response => response.status).sort(), [303, 422]);
  assert.equal(concurrent.find(response => response.status === 303)?.headers.get("location"), "/anmelden");
  for (const cookie of [s, s2, s3]) assert.equal((await visit(page, undefined, cookie)).headers.get("location"), "/anmelden");
  assert.equal((await credentials(staffEmail, password)).status, 422);
  const winner = concurrent[0].status === 303 ? replacement : "second-synthetic-password";
  const staffNew = await login(staffEmail, winner);
  assert.match(await (await visit("/", undefined, staffNew)).text(), /Mira Nord|funk/);
  assert.equal((await visit("/nachweis/1", undefined, staffNew)).status, 200);

  const changedAdmin = await visit(page, switchedAdmin, sessionSwitch);
  assert.equal(changedAdmin.status, 303);
  assert.equal((await visit(page, undefined, a)).headers.get("location"), "/anmelden");
  assert.equal((await visit(page, undefined, sessionSwitch)).headers.get("location"), "/anmelden");
  assert.equal((await credentials(adminEmail, password)).status, 422);
  const adminNew = await login(adminEmail, replacement);
  assert.match(await (await visit("/dispo", undefined, adminNew)).text(), /Crew Dispo/);
  assert.equal((await db.query("SELECT role FROM people WHERE id=$1", [admin.id])).rows[0].role, "admin");
});

test("Der Passwortwechsel erhält den letzten Anmeldeversuch für die Wiederanmeldung", async t => {
  const database = await createTestDatabase();
  t.after(database.close);
  const db = database.pool;
  const email = "limit@example.test";
  const current = "synthetic-old-limit-password";
  const next = "synthetic-new-limit-password";
  await seedPerson(db, email, "Crew Test", current);
  const origin = "http://127.0.0.1:8080";
  const secret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = "synthetic-password-limit-test-secret";
  const handler = createCrewHandler(db, db, webConfig({ CREW_ORIGIN: origin }));
  if (secret === undefined) delete process.env.CREW_AUTH_SECRET;
  else process.env.CREW_AUTH_SECRET = secret;
  const visit = (path: string, data?: FormFields, cookie = "") => handler(new Request(origin + path, {
    method: data ? "POST" : "GET", headers: { origin, ...(cookie ? { Cookie: cookie } : {}) }, body: data && encodeForm(data),
  }), "192.0.2.10");
  const cookieOf = (response: Response) => response.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
  const path = "/konto/passwort";
  const getContext = async (cookie: string) => {
    const response = await visit(path, undefined, cookie);
    assert.equal(response.status, 200);
    const context = /name="formContext" value="([a-f0-9]+)"/.exec(await response.text())?.[1];
    assert.ok(context);
    return context;
  };
  let originalSession = "";
  for (let attempt = 0; attempt < 49; attempt += 1) {
    const login = await visit("/anmelden", { email, password: current });
    assert.equal(login.status, 303);
    originalSession = cookieOf(login);
  }
  const changed = await visit(path, { current, next, confirmation: next, formContext: await getContext(originalSession) }, originalSession);
  assert.equal(changed.status, 303);
  const login = await visit("/anmelden", { email, password: next });
  assert.equal(login.status, 303);
  const renewedSession = cookieOf(login);
  const blocked = await visit(path, {
    current: next, next: current, confirmation: current, formContext: await getContext(renewedSession),
  }, renewedSession);
  assert.equal(blocked.status, 422);
  assert.match(await blocked.text(), /Zu viele Versuche/);
  assert.ok(await getContext(renewedSession));
});
