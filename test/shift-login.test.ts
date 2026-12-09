import assert from "node:assert/strict";
import { test } from "node:test";
import { createPool } from "../src/server/db";
import { createCrewHandler } from "../src/server/request";
import { webConfig } from "../src/server/web-config";
import { createTestDatabase, encodeForm, seedPerson, type FormFields } from "./runtime";

test("Schichtlinks führen zur Anmeldung und anschließend zur gewählten Schicht", async t => {
  const database = await createTestDatabase();
  const auth = createPool(database.url);
  const secret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = "synthetic-crew-shift-login-signing-secret";
  t.after(async () => {
    if (secret === undefined) delete process.env.CREW_AUTH_SECRET;
    else process.env.CREW_AUTH_SECRET = secret;
    await auth.end();
    await database.close();
  });
  const origin = "http://127.0.0.1:8080";
  const handle = createCrewHandler(database.pool, auth, webConfig({ CREW_ORIGIN: origin }));
  const password = "synthetic-crew-shift-password";
  await seedPerson(database.pool, "mira@example.test", "Mira Nord", password);
  await seedPerson(database.pool, "leni@example.test", "Leni West", password);
  await seedPerson(database.pool, "dispo@example.test", "Crew Dispo", password, "admin");
  await database.pool.query(`INSERT INTO events VALUES (1,'Stadtfest','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at) VALUES
    (1,1,'Abbau','2099-01-02T08:00:00.000Z','2099-01-02T10:00:00.000Z',2,8000,'[]','[]','pool',NULL),
    (2,1,'Aufbau','2099-01-02T10:00:00.000Z','2099-01-02T12:00:00.000Z',1,4000,'[]','[]','invite',NULL),
    (3,1,'Einlass','2099-01-03T10:00:00.000Z','2099-01-03T12:00:00.000Z',2,4000,'[]','[]','pool','2026-01-01');
    INSERT INTO invitations VALUES (2,1);`);

  function visit(path: string, values?: FormFields, cookie?: string) {
    return handle(new Request(origin + path, { method: values ? "POST" : "GET",
      body: values && encodeForm(values), headers: { origin, ...(cookie ? { Cookie: cookie } : {}) } }));
  }
  async function entry(id: number) {
    const response = await visit(`/schichten/${id}`);
    assert.equal(response.status, 303);
    const target = response.headers.get("location");
    assert.equal(target, `/anmelden?schicht=${id}`);
    const login = await visit(target!);
    assert.equal(login.status, 200);
    const body = await login.text();
    assert.match(body, /Melde dich an, um die Schichtdetails zu öffnen/);
    assert.doesNotMatch(body, /Stadtfest|Musterhalle|Abbau|Aufbau|Einlass|Persönliche Einladung/);
    return body.match(/name="schicht" value="(\d+)"/)?.[1];
  }
  async function login(email: string, schicht: string | undefined, target: string) {
    const response = await visit("/anmelden", { email, password, ...(schicht ? { schicht } : {}) });
    assert.equal(response.status, 303);
    assert.equal(response.headers.get("location"), target);
    const cookie = response.headers.getSetCookie()[0]?.split(";")[0];
    assert.ok(cookie);
    return cookie;
  }

  const shift = await entry(1);
  assert.equal(shift, "1");
  const wrong = await visit("/anmelden", { email: "mira@example.test", password: "falsch", schicht: shift });
  assert.equal(wrong.status, 422);
  assert.match(await wrong.text(), /name="schicht" value="1"/);
  const pool = await login("mira@example.test", shift, "/schichten/1");
  const poolDetail = await (await visit("/schichten/1", undefined, pool)).text();
  assert.match(poolDetail, /Abbau/);
  assert.doesNotMatch(poolDetail, /Persönliche Einladung/);

  const invited = await entry(2);
  const mira = await login("mira@example.test", invited, "/schichten/2");
  const home = await (await visit("/", undefined, mira)).text();
  assert.match(home, /Abbau[^]*Aufbau[^]*Persönliche Einladung/);
  assert.equal(home.match(/Persönliche Einladung/g)?.length, 1);
  const invitation = await visit("/schichten/2", undefined, mira);
  assert.equal(invitation.status, 200);
  assert.match(await invitation.text(), /Persönliche Einladung/);
  const leni = await login("leni@example.test", invited, "/schichten/2");
  assert.equal((await visit("/schichten/2", undefined, leni)).status, 404);
  assert.doesNotMatch(await (await visit("/", undefined, leni)).text(), /Aufbau|Persönliche Einladung/);
  await database.pool.query(`UPDATE shifts SET requirements='[{"name":"Erste Hilfe","timing":"apply"}]' WHERE id=2`);
  const missing = await (await visit("/schichten/2", undefined, mira)).text();
  assert.match(missing, /Persönliche Einladung[^]*Vor der Bewerbung erforderlich[^]*Erste Hilfe/);
  await database.pool.query("UPDATE shifts SET requirements='[]', anonymous_assigned=1 WHERE id=2");
  const full = await (await visit("/schichten/2", undefined, mira)).text();
  assert.match(full, /Persönliche Einladung[^]*Für die Nachbesetzung vormerken/);
  await database.pool.query(`UPDATE shifts SET anonymous_assigned=0 WHERE id=2;
    INSERT INTO responses (shift,person,status,answers) VALUES (2,1,'assigned','[]')`);
  const assignment = await (await visit("/schichten/2", undefined, mira)).text();
  assert.match(assignment, /Eingeteilt/);
  assert.doesNotMatch(assignment, /Persönliche Einladung/);
  assert.equal((await visit("/schichten/3", undefined, leni)).status, 404);
  assert.equal(await entry(999), "999");
  assert.equal((await visit("/nachweis/1")).status, 404);
  assert.equal((await visit("/interesse", { shift: 1 })).status, 422);
  await login("mira@example.test", "/dispo", "/");
  await login("mira@example.test", "2147483648", "/");
  await login("dispo@example.test", invited, "/dispo");
});
