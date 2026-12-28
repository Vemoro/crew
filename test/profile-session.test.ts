import assert from "node:assert/strict";
import { test } from "node:test";
import { createCrewHandler } from "../src/server/request";
import { createPool } from "../src/server/db";
import { webConfig } from "../src/server/web-config";
import { createTestDatabase, encodeForm, profileFormContext, seedPerson, type FormFields } from "./runtime";

const origin = "http://127.0.0.1:8080";

function evidence(name: string, context: string, valid: boolean) {
  const form = new FormData();
  form.set("name", name);
  form.set("validUntil", "2099-07-14");
  form.set("formContext", context);
  form.set("evidence", new Blob([valid ? "%PDF-1.7 Synthetischer Nachweis" : "Keine PDF-Datei"], { type: "application/pdf" }), "nachweis.pdf");
  return form;
}

test("Profilformulare schreiben nur in der Sitzung, in der sie geöffnet wurden", async t => {
  const database = await createTestDatabase();
  const db = database.pool;
  const auth = createPool(database.url);
  t.after(async () => { await auth.end(); await database.close(); });
  const priorSecret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = "synthetic-test-signing-secret-for-profile-session";
  t.after(() => {
    if (priorSecret === undefined) delete process.env.CREW_AUTH_SECRET;
    else process.env.CREW_AUTH_SECRET = priorSecret;
  });
  const handler = createCrewHandler(db, auth, webConfig({ CREW_ORIGIN: origin }));
  const password = "synthetic-profile-password";
  await seedPerson(db, "mira@example.test", "Mira Nord", password);
  await seedPerson(db, "leni@example.test", "Leni West", password);
  await db.query(`UPDATE people SET availability=name;
    INSERT INTO qualifications (id,person,name,valid_until,verified,evidence,revision)
    VALUES (1,2,'funk','2099-01-01',1,decode('255044462D','hex'),7),
      (2,1,'funk','2099-01-02',1,decode('255044462D312E37','hex'),4);
    INSERT INTO qualification_requests VALUES (2,'funk','Neue Unterlagen','open'),
      (1,'funk','Aktueller Nachweis','open');`);

  async function visit(path: string, cookie = "", values?: FormFields | FormData) {
    const body = values instanceof FormData || !values ? values : encodeForm(values);
    const response = await handler(new Request(origin + path, { method: body ? "POST" : "GET", body,
      headers: { origin, ...(cookie ? { Cookie: cookie } : {}) } }));
    return { status: response.status, text: await response.text(), cookie: response.headers.getSetCookie()[0]?.split(";")[0] };
  }
  const snapshots = async () => ({ profiles: (await db.query("SELECT id,availability FROM people ORDER BY id")).rows,
    days: (await db.query("SELECT * FROM unavailable_days ORDER BY id")).rows,
    documents: (await db.query("SELECT * FROM qualifications ORDER BY id")).rows,
    requests: (await db.query("SELECT * FROM qualification_requests ORDER BY person,name")).rows });
  async function login(email: string, prior = "") {
    const result = await visit("/anmelden", prior, { email, password });
    assert.equal(result.status, 303);
    assert.ok(result.cookie);
    return result.cookie;
  }
  const saved = await snapshots();
  const first = await login("mira@example.test");
  const profile = await visit("/", first);
  const staleContext = profileFormContext(profile.text);
  const leni = await login("leni@example.test", first);
  const stale = await visit("/verfuegbarkeit", leni, { formContext: staleContext, availability: "Miras alte Eingabe" });
  assert.equal(stale.status, 422);
  assert.match(stale.text, /href="\/#profil">Zum aktuellen Profil/);
  assert.doesNotMatch(stale.text, /Miras alte Eingabe/);
  const oldDay = { formContext: staleContext, day: "2099-07-17", unavailableRevision: 1 };
  for (const cookie of [leni, first]) {
    const result = await visit("/nicht-verfuegbar", cookie, oldDay);
    assert.equal(result.status, 422);
    assert.match(result.text, cookie === leni ? /href="\/#nicht-verfuegbar"/ : /Bitte melde dich an/);
    assert.doesNotMatch(result.text, /2099-07-17/);
  }
  for (const valid of [true, false]) {
    const upload = await visit("/qualifikation", leni, evidence("Funk", staleContext, valid));
    assert.equal(upload.status, 422);
    assert.match(upload.text, /href="\/#profil">Zum aktuellen Profil/);
    assert.doesNotMatch(upload.text, /2099-07-14|Die Datei ist keine PDF-Datei/);
  }
  const tooLarge = evidence("Miras alte Eingabe", staleContext, false);
  tooLarge.set("evidence", new Blob([new Uint8Array(2_200_001)], { type: "application/pdf" }), "zu-gross.pdf");
  const sizeError = await visit("/qualifikation", leni, tooLarge);
  assert.equal(sizeError.status, 422);
  assert.match(sizeError.text, /Die Datei ist zu groß/);
  assert.match(sizeError.text, /href="\/#profil">Zum aktuellen Profil/);
  assert.doesNotMatch(sizeError.text, /Miras alte Eingabe|2099-07-14/);
  assert.deepEqual(await snapshots(), saved);

  const mira = await login("mira@example.test", leni);
  assert.equal((await visit("/verfuegbarkeit", mira, { formContext: staleContext, availability: "Alt" })).status, 422);
  assert.equal((await visit("/qualifikation", mira, evidence("Funk", staleContext, true))).status, 422);
  assert.equal((await visit("/verfuegbarkeit", mira, { availability: "Ohne Kontext" })).status, 422);
  assert.equal((await visit("/qualifikation", mira, { name: "Ohne Kontext" })).status, 422);
  assert.equal((await visit("/verfuegbarkeit", "", { formContext: staleContext, availability: "Anonym" })).status, 422);
  assert.deepEqual(await snapshots(), saved);

  const context = profileFormContext((await visit("/", mira)).text);
  assert.notEqual(context, staleContext);
  for (const date of ["2031-02-29", "10000-01-01"]) {
    const invalidDate = evidence("Funk", context, true);
    invalidDate.set("validUntil", date);
    const result = await visit("/qualifikation", mira, invalidDate);
    assert.equal(result.status, 422);
    assert.match(result.text, /Gib ein gültiges Datum mit vierstelliger Jahreszahl ein/);
    assert.match(result.text, /aria-describedby="[^"]+-error" aria-invalid="true"[^>]*name="validUntil"/);
    assert.match(result.text, /value="Funk"/);
    assert.deepEqual(await snapshots(), saved);
  }
  const staleDate = evidence("Nicht zeigen", staleContext, true);
  staleDate.set("validUntil", "2031-02-29");
  const neutral = await visit("/qualifikation", mira, staleDate);
  assert.equal(neutral.status, 422);
  assert.match(neutral.text, /Zum aktuellen Profil/);
  assert.doesNotMatch(neutral.text, /Nicht zeigen|Gib ein gültiges Datum/);
  const invalid = await visit("/qualifikation", mira, evidence("Funk", context, false));
  assert.equal(invalid.status, 422);
  assert.match(invalid.text, /Die Datei ist keine PDF-Datei/);
  assert.match(invalid.text, /value="Funk"/);
  assert.match(invalid.text, /value="2099-07-14"/);
  assert.match(invalid.text, new RegExp('name="formContext" value="' + context + '"'));
  const correctedDate = evidence("Funk", context, true);
  correctedDate.set("qualification", "2");
  correctedDate.set("confirmReplacement", "yes");
  correctedDate.set("revision", "4");
  correctedDate.set("validUntil", "2032-02-29");
  assert.equal((await visit("/qualifikation", mira, correctedDate)).status, 303);
  const storedDate = await db.query("SELECT valid_until FROM qualifications WHERE person=1 AND name='funk'");
  assert.equal(storedDate.rows[0].valid_until, "2032-02-29");
  correctedDate.set("revision", "5");
  correctedDate.set("validUntil", "");
  assert.equal((await visit("/qualifikation", mira, correctedDate)).status, 303);
  const version = (body: string) => /name="availabilityVersion" value="([^"]+)"/.exec(body)?.[1] ?? '';
  const sameTab = (await visit("/", mira)).text;
  const start = { formContext: context, availabilityVersion: version(sameTab) };
  const writes = await Promise.all([
    visit("/verfuegbarkeit", mira, { ...start, availability: "Frühdienst" }),
    visit("/verfuegbarkeit", mira, { ...start, availability: "Spätdienst" }),
  ]);
  assert.deepEqual(writes.map(item => item.status).sort(), [303, 422]);
  const winner = writes[0].status === 303 ? 'Frühdienst' : 'Spätdienst';
  const loser = winner === 'Frühdienst' ? 'Spätdienst' : 'Frühdienst';
  const rejected = writes.find(item => item.status === 422)!.text;
  assert.match(rejected, /Gespeicherte Verfügbarkeit/);
  assert.match(rejected, new RegExp(winner));
  assert.match(rejected, new RegExp(loser));
  assert.match(rejected, /Änderung übernehmen/);
  assert.match(rejected, /Entwurf verwerfen/);
  assert.equal((await snapshots()).profiles[0].availability, winner);
  assert.equal((await visit("/verfuegbarkeit", mira, { formContext: context, availabilityVersion: version(rejected), availability: loser })).status, 303);
  const current = (await visit("/", mira)).text;
  assert.equal((await visit("/verfuegbarkeit", mira, { formContext: context, availabilityVersion: version(current), availability: "" })).status, 303);
  const empty = (await visit("/", mira)).text;
  assert.equal((await visit("/verfuegbarkeit", mira, { formContext: context, availabilityVersion: version(empty), availability: "Aktueller Stand" })).status, 303);
  const unchanged = { formContext: context, availabilityVersion: version((await visit("/", mira)).text), availability: "Aktueller Stand" };
  assert.equal((await visit("/verfuegbarkeit", mira, unchanged)).status, 303);
  assert.equal((await visit("/verfuegbarkeit", mira, { ...unchanged, availability: "Späterer Entwurf" })).status, 422);
  await db.query("UPDATE people SET access_suspended=1 WHERE id=1");
  assert.equal((await visit("/verfuegbarkeit", mira, { formContext: context, availability: "Gesperrt" })).status, 422);
  assert.deepEqual((await snapshots()).profiles, [{ id: 1, availability: "Aktueller Stand" }, { id: 2, availability: "Leni West" }]);
});
