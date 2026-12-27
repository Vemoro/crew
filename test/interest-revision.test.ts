import assert from "node:assert/strict";
import { test } from "node:test";
import { createPool } from "../src/server/db";
import { createCrewHandler } from "../src/server/request";
import { webConfig } from "../src/server/web-config";
import { createTestDatabase, encodeForm, profileFormContext, seedPerson, type FormFields } from "./runtime";

test("Schichtinteresse ist an die geladene Rückmeldung und die Anmeldesitzung gebunden", async t => {
  const database = await createTestDatabase();
  const db = database.pool;
  const auth = createPool(database.url);
  const secret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = "synthetic-test-signing-secret-for-interest";
  t.after(async () => {
    if (secret === undefined) delete process.env.CREW_AUTH_SECRET;
    else process.env.CREW_AUTH_SECRET = secret;
    await auth.end();
    await database.close();
  });
  const origin = "http://127.0.0.1:8080";
  const handler = createCrewHandler(db, auth, webConfig({ CREW_ORIGIN: origin }));
  const password = "synthetic-interest-password";
  const mira = await seedPerson(db, "mira@example.test", "Mira Nord", password);
  const leni = await seedPerson(db, "leni@example.test", "Leni West", password);
  await db.query(`INSERT INTO events VALUES (1,'Stadtfest','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility) VALUES
      (1,1,'Abbau','2099-01-01T10:00:00.000Z','2099-01-01T12:00:00.000Z',2,8000,'[]','["Wo treffen wir uns?"]','pool'),
      (2,1,'Aufbau','2099-01-02T10:00:00.000Z','2099-01-02T12:00:00.000Z',2,4000,'[]','[]','pool'),
      (3,1,'Kontrolle','2099-01-03T10:00:00.000Z','2099-01-03T12:00:00.000Z',2,4000,'[]',
        '["Erste Frage?","Zweite Frage?","Dritte Frage?"]','pool'),
      (4,1,'Nachbereitung','2099-01-04T10:00:00.000Z','2099-01-04T12:00:00.000Z',1,5000,'[]','[]','pool');`);

  async function visit(path: string, cookie = "", values?: FormFields | URLSearchParams) {
    const body = values instanceof URLSearchParams ? values : values && encodeForm(values);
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
  async function load(cookie: string, shift: number) {
    const detail = await visit(`/schichten/${shift}`, cookie);
    assert.equal(detail.status, 200);
    const revision = /name="replyRevision" value="(\d+)"/.exec(detail.text)?.[1];
    assert.ok(revision);
    return { shift, formContext: profileFormContext(detail.text), replyRevision: Number(revision) };
  }
  const state = async (person: number, shift = 1) => (await db.query("SELECT status,answers,revision FROM responses WHERE person=$1 AND shift=$2", [person, shift])).rows[0];
  const cookie = await login("mira@example.test");
  const threeQuestions = await load(cookie, 3);
  for (const answers of [["Antwort A", "Antwort C"], ["Antwort A", "Antwort B", "Antwort C", "Antwort D"]]) {
    const attempt = encodeForm(threeQuestions);
    for (const answer of answers) attempt.append("answer", answer);
    const response = await visit("/interesse", cookie, attempt);
    assert.equal(response.status, 422);
    assert.match(response.text, /role="alert"[^>]*data-error-focus="true"/);
    assert.doesNotMatch(response.text, /Antwort [ABCD]|aria-invalid="true"/);
    assert.equal(await state(mira.id, 3), undefined);
  }
  const original = await load(cookie, 1);
  const second = await load(cookie, 1);
  const bad = await visit("/interesse", cookie, { ...original, answer: " " });
  assert.equal(bad.status, 422);
  assert.match(bad.text, /name="replyRevision" value="0"/);
  assert.equal(profileFormContext(bad.text), original.formContext);
  assert.match(bad.text, /<textarea[^>]*aria-describedby="[^"]+-error"[^>]*aria-invalid="true"[^>]*autoFocus=""/i);
  const [submitted, competing] = await Promise.all([
    visit("/interesse", cookie, { ...original, answer: "Tor 4" }),
    visit("/interesse", cookie, { ...second, answer: "Tor 6" }),
  ]);
  assert.deepEqual([submitted.status, competing.status].sort(), [303, 422]);
  const winner = submitted.status === 303 ? "Tor 4" : "Tor 6";
  const first = { status: "interested", answers: JSON.stringify([winner]), revision: 1 };
  assert.deepEqual(await state(mira.id), first);
  assert.equal((await visit("/interesse", cookie, { ...original, answer: winner })).status, 303);
  assert.deepEqual(await state(mira.id), first);
  const absent = { shift: 1, status: "interested", revision: 1, formContext: original.formContext };
  assert.equal((await visit("/absagen", cookie, absent)).status, 303);
  assert.equal((await visit("/absagen", cookie, absent)).status, 303);
  const correction = await visit("/interesse", cookie, { ...original, answer: "Alte Korrektur" });
  assert.equal(correction.status, 422);
  assert.match(correction.text, /Schichtdetails neu öffnen/);
  assert.doesNotMatch(correction.text, /Alte Korrektur|action="\/interesse"/);
  const reopened = await load(cookie, 1);
  assert.equal(reopened.replyRevision, 1);
  assert.equal((await visit("/interesse", cookie, { ...reopened, answer: winner })).status, 303);
  assert.equal((await visit("/interesse", cookie, { ...original, answer: winner })).status, 422);
  assert.equal((await visit("/absagen", cookie, { ...absent, revision: 2 })).status, 303);
  assert.equal((await visit("/interesse", cookie, { ...reopened, answer: "Veralteter Rückzug" })).status, 422);
  assert.deepEqual(await state(mira.id), { ...first, status: "withdrawn", revision: 2 });

  const noQuestions = await load(cookie, 2);
  assert.equal((await visit("/interesse", cookie, noQuestions)).status, 303);
  assert.equal((await visit("/interesse", cookie, noQuestions)).status, 303);
  assert.deepEqual(await state(mira.id, 2), { status: "interested", answers: "[]", revision: 1 });

  const other = await login("leni@example.test", cookie);
  const wrongAccount = await visit("/interesse", other, { ...original, answer: "Alte Antwort" });
  assert.equal(wrongAccount.status, 422);
  assert.doesNotMatch(wrongAccount.text, /Alte Antwort|action="\/interesse"/);
  assert.equal(await state(leni.id), undefined);
  const sameAccount = await login("mira@example.test", other);
  assert.equal((await visit("/interesse", sameAccount, { ...reopened, answer: "Alt" })).status, 422);
  assert.equal((await visit("/interesse", sameAccount, { shift: 1, answer: "Ohne Kontext" })).status, 422);
  const current = await load(sameAccount, 1);
  assert.equal(current.replyRevision, 2);
  assert.equal((await visit("/interesse", sameAccount, { ...current, answer: "Tor 8" })).status, 303);
  assert.deepEqual(await state(mira.id), { status: "interested", answers: '["Tor 8"]', revision: 3 });

  assert.match((await visit("/schichten/4", sameAccount)).text, /Für die Schicht bewerben[\s\S]*Interesse melden/);
  const beforeLastPlacement = await load(sameAccount, 4);
  await db.query("INSERT INTO responses (shift,person,status,answers) VALUES (4,$1,'assigned','[]')", [leni.id]);
  const portal = await visit("/", sameAccount);
  assert.match(portal.text, /href="\/schichten\/4" aria-label="Für die Nachbesetzung vormerken: [^"]+">Für die Nachbesetzung vormerken/);
  const full = await visit("/schichten/4", sameAccount);
  assert.match(full.text, /Für die Nachbesetzung vormerken[\s\S]*Alle Plätze sind belegt[\s\S]*Interesse für die Nachbesetzung melden/);
  assert.equal((await visit("/interesse", sameAccount, beforeLastPlacement)).status, 303);
  assert.deepEqual(await state(mira.id, 4), { status: "interested", answers: "[]", revision: 1 });
  assert.match((await visit("/schichten/4", sameAccount)).text, /1 von 1 Plätzen besetzt/);
  assert.match((await visit("/", sameAccount)).text, /Erwartete Vergütung<\/span><strong>0,00\s€/);
  const assigned = await visit("/schichten/4", await login("leni@example.test"));
  assert.match(assigned.text, /Eingeteilt/);
  assert.doesNotMatch(assigned.text, /Interesse für die Nachbesetzung melden/);
});
