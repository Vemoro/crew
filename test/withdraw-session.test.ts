import assert from "node:assert/strict";
import { test } from "node:test";
import { createPool } from "../src/server/db";
import { createCrewHandler } from "../src/server/request";
import { webConfig } from "../src/server/web-config";
import { createTestDatabase, encodeForm, profileFormContext, seedPerson, type FormFields } from "./runtime";

test("Alte Absageformulare können keinen Platz und kein Interesse eines anderen Kontos verändern", async t => {
  const database = await createTestDatabase();
  const db = database.pool;
  const auth = createPool(database.url);
  const secret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = "synthetic-test-signing-secret-for-withdraw-session";
  t.after(async () => {
    if (secret === undefined) delete process.env.CREW_AUTH_SECRET;
    else process.env.CREW_AUTH_SECRET = secret;
    await auth.end();
    await database.close();
  });
  const origin = "http://127.0.0.1:8080";
  const handler = createCrewHandler(db, auth, webConfig({ CREW_ORIGIN: origin }), "Europe/Berlin");
  const password = "synthetic-withdraw-password";
  const mira = await seedPerson(db, "mira@example.test", "Mira Nord", password);
  const leni = await seedPerson(db, "leni@example.test", "Leni West", password);
  await seedPerson(db, "dispo@example.test", "Testdispo", password, "admin");
  await db.query(`INSERT INTO events VALUES (1,'Stadtfest','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility) VALUES
      (1,1,'Abbau','2099-01-01T10:00:00.000Z','2099-01-01T12:00:00.000Z',2,8000,'[]','[]','pool'),
      (2,1,'Aufbau','2099-01-02T10:00:00.000Z','2099-01-02T12:00:00.000Z',2,4000,'[]','[]','pool'),
      (3,1,'Abbau','2099-01-01T10:00:00.000Z','2099-01-01T12:00:00.000Z',1,6000,'[]','[]','pool');
    INSERT INTO responses (shift,person,status,answers) VALUES
      (1,1,'assigned','[]'),(1,2,'assigned','[]'),(2,1,'interested','[]'),(2,2,'interested','[]'),(3,1,'assigned','[]');`);

  async function visit(path: string, cookie = "", values?: FormFields) {
    const body = values && encodeForm(values);
    const response = await handler(new Request(origin + path, { method: body ? "POST" : "GET", body,
      headers: { origin, ...(cookie ? { Cookie: cookie } : {}) } }));
    return { status: response.status, text: await response.text(), cookie: response.headers.getSetCookie()[0]?.split(";")[0] };
  }
  async function login(email: string, prior = "") {
    const result = await visit("/anmelden", prior, { email, password });
    assert.equal(result.status, 303);
    assert.ok(result.cookie);
    return result.cookie;
  }
  async function snapshot() {
    return { responses: (await db.query("SELECT * FROM responses ORDER BY shift,person")).rows,
      shifts: (await db.query("SELECT id,placement_revision FROM shifts ORDER BY id")).rows };
  }

  const first = await login("mira@example.test");
  const portal = (await visit("/", first)).text;
  for (const shift of [1, 3]) {
    const detail = new RegExp(`<dialog id="cancel-${shift}"[^>]*>.*?</dialog>`, "s").exec(portal);
    assert.ok(detail);
    assert.ok(detail[0].includes(`01.01.2099, 11:00 bis 01.01.2099, 13:00 · Zeitzone: Europe/Berlin · Schicht #${shift}`));
    assert.ok(detail[0].includes(`aria-describedby="cancel-${shift}-folge"`));
    assert.match(portal, new RegExp(`data-open-dialog="cancel-${shift}" aria-label="Einsatz absagen: Stadtfest · Abbau · [^"]+ · Schicht #${shift}"`));
  }
  assert.match(portal, /Erwartete Vergütung<\/span><strong>140,00\s€/);
  const responseForms = [...portal.matchAll(/<form\b[^>]*action="\/absagen"[^>]*>([\s\S]*?)<\/form>/g)].map(form => form[1]);
  function formFor(shift: number, status: string) {
    const form = responseForms.find(markup => markup.includes(`name="shift" value="${shift}"`) && markup.includes(`name="status" value="${status}"`));
    assert.ok(form, `Formular für ${status} an Schicht ${shift} fehlt`);
    assert.match(form, /name="revision" value="1"/);
    return { shift, revision: 1, status, formContext: profileFormContext(form) };
  }
  const oldAbsence = formFor(1, "assigned");
  const oldInterest = formFor(2, "interested");
  const before = await snapshot();
  const second = await login("leni@example.test", first);
  for (const form of [oldAbsence, oldInterest]) {
    const refused = await visit("/absagen", second, form);
    assert.equal(refused.status, 422);
    assert.match(refused.text, /href="\/#bewerbungen">Zu meinen Rückmeldungen/);
    assert.doesNotMatch(refused.text, /Mira Nord/);
  }
  assert.match((await visit("/", second)).text, /Erwartete Vergütung<\/span><strong>80,00\s€/);
  const foreign = { ...formFor(3, "assigned"), formContext: profileFormContext((await visit("/", second)).text) };
  assert.equal((await visit("/absagen", second, foreign)).status, 422);
  const again = await login("mira@example.test", second);
  const formContext = profileFormContext((await visit("/", again)).text);
  assert.equal((await visit("/absagen", again, oldAbsence)).status, 422);
  assert.equal((await visit("/absagen", again, { ...oldAbsence, revision: 2, formContext })).status, 422);
  assert.equal((await visit("/absagen", again, { shift: 2, revision: 1, status: "interested" })).status, 422);
  const dispo = await login("dispo@example.test");
  assert.equal((await visit("/absagen", dispo, oldAbsence)).status, 404);
  await db.query("UPDATE people SET access_suspended=1 WHERE id=$1", [mira.id]);
  assert.equal((await visit("/absagen", again, { ...oldAbsence, formContext })).status, 422);
  await db.query("UPDATE people SET access_suspended=0 WHERE id=$1", [mira.id]);
  assert.deepEqual(await snapshot(), before);

  await db.query("UPDATE shifts SET starts='2000-01-01T00:00:00.000Z' WHERE id=1");
  assert.equal((await visit("/absagen", again, { ...oldAbsence, formContext })).status, 422);
  await db.query("UPDATE shifts SET starts='2099-01-01T10:00:00.000Z' WHERE id=1");
  await db.query("UPDATE shifts SET starts='2000-01-01T00:00:00.000Z' WHERE id=2");
  assert.equal((await visit("/absagen", again, { ...oldInterest, formContext })).status, 422);
  await db.query("UPDATE shifts SET starts='2099-01-02T10:00:00.000Z' WHERE id=2");
  for (const form of [oldAbsence, oldInterest]) {
    const current = { ...form, formContext };
    assert.equal((await visit("/absagen", again, current)).status, 303);
    assert.equal((await visit("/absagen", again, current)).status, 303);
  }
  const after = await snapshot();
  assert.deepEqual(after.responses.map(row => [row.shift, row.person, row.status]),
    [[1, mira.id, "withdrawn"], [1, leni.id, "assigned"], [2, mira.id, "withdrawn"], [2, leni.id, "interested"], [3, mira.id, "assigned"]]);
  assert.deepEqual(after.shifts, [{ id: 1, placement_revision: 2 }, { id: 2, placement_revision: 2 }, { id: 3, placement_revision: 1 }]);
  assert.match((await visit("/", again)).text, /Erwartete Vergütung<\/span><strong>60,00\s€/);
});
