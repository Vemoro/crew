import assert from "node:assert/strict";
import { test } from "node:test";
import { createHttpTest, encodeForm, seedPerson, type FormRequest } from "./runtime";

test("Nachweisaufgaben gruppieren eigene offene Interessen und verlinken nur sichtbare Schichten", async t => {
  const database = await createHttpTest(t);
  const db = database.pool;
  const password = "synthetic-staff-proof-tasks";
  const mira = await seedPerson(db, "mira@example.test", "Mira Nord", password);
  await seedPerson(db, "kim@example.test", "Kim Nord", password);
  await db.query("INSERT INTO events (id,title,location) VALUES (10,'Stadtfest West','Halle'),(20,'Lesung Nord','Bibliothek')");
  const requirements = JSON.stringify([{ name: "einweisung", timing: "assign" }, { name: "staplerschein", timing: "assign" }]);
  await db.query(`INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    VALUES (11,10,'Aufbau',$1,$2,2,8000,$5,'["Frage"]','pool'),
      (12,20,'Aufbau',$3,$4,2,8000,$5,'["Frage"]','invite')`,
  ['2099-01-04T10:00:00Z', '2099-01-04T12:00:00Z', '2099-01-05T13:00:00Z', '2099-01-05T15:00:00Z', requirements]);
  await db.query("INSERT INTO invitations (shift,person) VALUES (12,$1)", [mira.id]);
  await db.query(`INSERT INTO responses (shift,person,status,answers) VALUES
    (11,$1,'interested','["Privater Antworttext"]'),(12,$1,'interested','["Einladungsantwort"]')`, [mira.id]);
  const origin = await database.start();
  async function visit(path: string, { cookie, data, expected = 200 }: FormRequest = {}) {
    const response = await fetch(origin + path, { method: data ? "POST" : "GET", redirect: "manual", proxy: false,
      headers: { origin, ...(cookie ? { Cookie: cookie } : {}) }, body: data && encodeForm(data) });
    const body = await response.text();
    assert.equal(response.status, expected, path);
    return { body, cookie: response.headers.get("set-cookie")?.split(";")[0] };
  }
  const login = async (email: string) => (await visit("/anmelden", { data: { email, password }, expected: 303 })).cookie;
  const owner = await login("mira@example.test");
  const other = await login("kim@example.test");
  assert.ok(owner && other);
  async function tasks(cookie: string | undefined) {
    const section = /<section\b[^>]*\bid="aufgaben"[^>]*>(.*?)<\/section>/s.exec((await visit("/", { cookie })).body);
    assert.ok(section);
    return section[1];
  }
  const current = await tasks(owner);
  assert.match(current, /<a\b[^>]*href="\/schichten\/11"[^>]*>Stadtfest West · Aufbau · [^<]*11:00[^<]*<\/a><\/h3><ul><li>einweisung prüfen lassen<\/li><li>staplerschein prüfen lassen/);
  assert.match(current, /<a\b[^>]*href="\/schichten\/12"[^>]*>Lesung Nord · Aufbau · [^<]*14:00[^<]*<\/a>/);
  assert.match(current, /href="\/#profil">Qualifikationen ansehen/);
  assert.match((await visit("/schichten/11", { cookie: owner })).body, /Privater Antworttext/);
  assert.match((await visit("/schichten/12", { cookie: owner })).body, /Einladungsantwort/);
  assert.doesNotMatch(await tasks(other), /Aufbau|Privater Antworttext/);
  assert.doesNotMatch((await visit("/schichten/11", { cookie: other })).body, /Privater Antworttext/);
  await visit("/schichten/12", { cookie: other, expected: 404 });
  await visit("/schichten/12", { expected: 303 });
  await db.query("UPDATE shifts SET starts='2020-01-05T13:00:00Z' WHERE id=12");
  assert.doesNotMatch(await tasks(owner), /Lesung Nord/);
  await db.query("UPDATE shifts SET starts='2099-01-05T13:00:00Z' WHERE id=12");
  await db.query("UPDATE responses SET status='assigned' WHERE shift=11");
  assert.doesNotMatch(await tasks(owner), /Stadtfest West/);
  await db.query("UPDATE responses SET status='interested' WHERE shift=11");
  await db.query("DELETE FROM invitations WHERE shift=12");
  const withoutInvitation = await tasks(owner);
  assert.match(withoutInvitation, /Lesung Nord · Aufbau/);
  assert.doesNotMatch(withoutInvitation, /href="\/schichten\/12"/);
  await visit("/schichten/12", { cookie: owner, expected: 404 });
  await db.query("INSERT INTO qualifications (id,person,name,valid_until,verified) VALUES (10,$1,'einweisung','',1)", [mira.id]);
  assert.doesNotMatch(await tasks(owner), /einweisung prüfen lassen/);
  await db.query("UPDATE shifts SET cancelled_at=now() WHERE id=12");
  await db.query("UPDATE responses SET status='withdrawn' WHERE shift=11");
  assert.doesNotMatch(await tasks(owner), /Aufbau|staplerschein prüfen lassen/);
  await db.query(`INSERT INTO events(id,title,location) VALUES (30,'Stadtfest West','Freigelände');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    SELECT 13,30,title,starts,ends,slots,cents,requirements,questions,visibility FROM shifts WHERE id=11;
    UPDATE responses SET status='interested' WHERE shift=11`);
  await db.query("INSERT INTO responses (shift,person,status,answers) VALUES (13,$1,'interested','[\"Zweite Bewerbung\"]')", [mira.id]);
  const sameTitleAndTime = await tasks(owner);
  assert.match(sameTitleAndTime, /href="\/schichten\/11"[^>]*>Stadtfest West · Aufbau · [^<]+ · Halle · Schicht #11<\/a>/);
  assert.match(sameTitleAndTime, /href="\/schichten\/13"[^>]*>Stadtfest West · Aufbau · [^<]+ · Freigelände · Schicht #13<\/a>/);
});
