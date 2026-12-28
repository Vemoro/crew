import assert from "node:assert/strict";
import { test } from "node:test";
import { type Query } from "../src/server/db";
import { adminHome } from "../src/views/admin";
import { createTestDatabase, createHttpTest, encodeForm, profileFormContext, seedPerson, type FormRequest } from "./runtime";

test("Die Dispo findet künftige freie Plätze beider Empfängerkreise und erreicht direkte Schichtziele", async t => {
  const database = await createHttpTest(t);
  const db = database.pool;
  const password = "synthetic-roster-free-slots";
  await seedPerson(db, "dispo@example.test", "Dispo Beispiel", password, "admin");
  const staff = await seedPerson(db, "mira@example.test", "Mira Nord", password);
  await db.query("INSERT INTO events (id,title,location) VALUES (10,'Stadtfest West','Halle'),(20,'Lesung Nord','Bibliothek')");
  const at = (hours: number) => new Date(Date.now() + hours * 3600000).toISOString();
  await db.query(`INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility,anonymous_assigned,cancelled_at)
    VALUES (11,10,'Aufbau',$1,$2,2,8000,'[]','[]','pool',1,NULL),
      (12,10,'Einlass',$1,$2,1,8000,'[]','[]','pool',0,NULL),
      (13,20,'Technik',$1,$2,1,8000,'[]','[]','invite',0,NULL),
      (14,20,'Abbau Entwurf',$1,$2,1,8000,'[]','[]','draft',0,NULL),
      (15,20,'Zurückgenommen',$1,$2,1,8000,'[]','[]','pool',0,now()),
      (16,20,'Laufende Schicht',$3,$2,1,8000,'[]','[]','pool',0,NULL)`, [at(24), at(25), at(-1)]);
  await db.query("INSERT INTO responses (shift,person,status,answers) VALUES (12,$1,'assigned','[]'),(11,$1,'interested','[]')", [staff.id]);
  const origin = await database.start();
  async function visit(path: string, { cookie, data, expected = 200 }: FormRequest = {}) {
    const response = await fetch(origin + path, { method: data ? "POST" : "GET", redirect: "manual", proxy: false,
      headers: { origin, ...(cookie ? { Cookie: cookie } : {}) }, body: data && encodeForm(data) });
    const body = await response.text();
    assert.equal(response.status, expected, `${path}: ${body}`);
    return { body, cookie: response.headers.get("set-cookie")?.split(";")[0] };
  }
  const login = async (email: string) => (await visit("/anmelden", { data: { email, password }, expected: 303 })).cookie;
  const admin = await login("dispo@example.test");
  const personal = await login("mira@example.test");
  const cardIds = (html: string) => Array.from(html.matchAll(/class="shift" id="shift-(\d+)"/g), match => Number(match[1])).sort();
  const full = (await visit("/dispo", { cookie: admin })).body;
  assert.deepEqual(cardIds(full), [11,12,13,14,16]);
  assert.deepEqual(cardIds((await visit("/dispo/verlauf/20", { cookie: admin })).body), [15]);
  assert.match(full, /href="\/dispo\?plaetze=frei#einsaetze">Nur Schichten mit freien Plätzen/);
  const filtered = (await visit("/dispo?plaetze=frei&suche=Mira&status=active", { cookie: admin })).body;
  assert.deepEqual(cardIds(filtered), [11,13]);
  assert.match(filtered, /href="\/dispo\?suche=Mira&amp;status=active#einsaetze">Alle Schichten anzeigen/);
  assert.match(filtered, /href="\/dispo\?suche=Mira&amp;status=active#shift-12">Zur überschneidenden Schicht/);
  const direct = (await visit("/dispo?suche=Mira&status=active", { cookie: admin })).body;
  assert.match(direct, /id="shift-12"/);
  assert.match(filtered, /href="#personal">Personal/);
  assert.match(filtered, /name="plaetze" value="frei"/);
  assert.match(filtered, /href="\/dispo\?plaetze=frei#personal">Filter zurücksetzen/);
  const chooser = (await visit("/dispo?plaetze=frei&einsatz=20&vorlageWaehlen=1", { cookie: admin })).body;
  assert.match(chooser, /value="10:12"/);
  for (const cookie of [personal, undefined]) {
    const redirected = await visit("/dispo?plaetze=frei", { cookie, expected: 303 });
    assert.doesNotMatch(redirected.body, /Stadtfest West|Lesung Nord/);
  }
  await db.query("UPDATE shifts SET anonymous_assigned=slots WHERE id IN (11,13)");
  const empty = (await visit("/dispo?plaetze=frei", { cookie: admin })).body;
  assert.deepEqual(cardIds(empty), []);
  assert.match(empty, /Keine künftige veröffentlichte Schicht mit freien Plätzen passt zur Auswahl/);
  assert.match(empty, /href="\/dispo#einsaetze">Alle Schichten anzeigen/);
  const continued = (await visit("/dispo?plaetze=frei&einsatz=20&herkunftsschicht=10%3A11", { cookie: admin })).body;
  assert.deepEqual(cardIds(continued), []);
  assert.match(continued, /id="schicht-anlegen-20"[^]*Vorlage „Aufbau“ übernommen/);
  assert.match(continued, /Keine künftige veröffentlichte Schicht mit freien Plätzen passt zur Auswahl/);
  const oldForm = await visit("/dispo/schicht-zuruecknehmen?plaetze=frei", { cookie: admin, expected: 422,
    data: { shift: 13, revision: 99, formContext: profileFormContext(filtered) } });
  assert.match(oldForm.body, /href="#shift-13">Zur Schicht mit der Fehlermeldung/);
  assert.match(oldForm.body, /id="shift-13" tabindex="-1"/);
  await db.query("UPDATE shifts SET anonymous_assigned=0 WHERE id=13");
  assert.deepEqual(cardIds((await visit("/dispo?plaetze=frei", { cookie: admin })).body), [13]);
});

test("Der Platzfilter verwendet den Datenbankzeitpunkt an der Startgrenze", async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const admin = await seedPerson(pool, "dispo@example.test", "Dispo Beispiel", "synthetic-roster-free-slots", "admin");
  await pool.query("INSERT INTO events(id,title,location) VALUES (10,'Stadtfest','Musterhalle')");
  await pool.query(`INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    VALUES (11,10,'Aufbau','2099-01-03T00:00:00+01:00','2099-01-03T00:01:00+01:00',2,8000,'[]','[]','pool')`);
  const view = (time: string) => {
    const query = ((sql: string, values?: unknown[]) => sql.includes("to_char(statement_timestamp()")
      ? pool.query("SELECT $1::text AS time", [time]) : pool.query(sql, values)) as Query["query"];
    return adminHome({ query }, admin, "Europe/Berlin", "synthetic-context", "synthetic-secret",
      undefined, undefined, new URLSearchParams({ plaetze: "frei" }));
  };
  assert.match(await view("2099-01-02T22:59:59.999999Z"), /id="shift-11"/);
  const started = await view("2099-01-02T23:00:00.000000Z");
  assert.doesNotMatch(started, /id="shift-11"/);
  assert.match(started, /Keine künftige veröffentlichte Schicht mit freien Plätzen/);
});
