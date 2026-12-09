import assert from "node:assert/strict";
import { test } from "node:test";
import { submitQualification } from "../src/server/qualifications";
import { createHttpTest, seedPerson, encodeForm, profileFormContext, type FormFields } from "./runtime";

test("Widerruf und Nachforderung schützen neue Einteilungen und zeigen bestehende Zusagen zur Prüfung", async t => {
  const database = await createHttpTest(t);
  const db = database.pool;
  const password = "synthetic-qualification-password";
  await seedPerson(db, "dispo@example.test", "Dispo", password, "admin");
  await seedPerson(db, "mira@example.test", "Mira", password);
  await seedPerson(db, "leni@example.test", "Leni", password);
  await seedPerson(db, "jana@example.test", "Jana", password);
  await seedPerson(db, "dispo-sued@example.test", "Dispo Süd", password, "admin");
  await db.query("UPDATE people SET status='pending' WHERE email='jana@example.test'");
  await db.query(`INSERT INTO qualifications (id,person,name,verified,evidence)
    VALUES (1,2,'funk',1,decode('255044462D','hex')),(50,3,'funk süd',0,NULL);
    INSERT INTO events (id,title,location) VALUES (1,'Stadtfest','Halle');`);
  const create = (id: number, title: string, requirements: string) => db.query(`INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    VALUES ($1,1,$2,'2099-01-01T10:00:00.000Z','2099-01-01T12:00:00.000Z',3,8000,$3,'[]','pool')`, [id,title,requirements]);
  await create(1, "Bestätigte Schicht", JSON.stringify([{ name: "funk", timing: "assign" }]));
  await create(2, "Nur mit geprüfter Bewerbung", JSON.stringify([{ name: "funk", timing: "apply" }]));
  await create(3, "Zweite Auswahl", JSON.stringify([{ name: "funk", timing: "assign" }]));
  await db.query("INSERT INTO responses (shift,person,status,answers) VALUES (1,2,'assigned','[]'),(3,2,'interested','[]')");
  const origin = await database.start();
  const base = origin;
  async function visit(path: string, cookie: string | undefined, data?: FormFields | FormData, expected = 200) {
    const response = await fetch(base + path, { method: data ? "POST" : "GET", redirect: "manual", proxy: false,
      headers: { origin, ...(cookie ? { Cookie: cookie } : {}) }, body: data instanceof FormData || !data ? data : encodeForm(data) });
    const html = await response.text();
    assert.equal(response.status, expected, html);
    return { html, cookie: response.headers.get("set-cookie")?.split(";")[0], location: response.headers.get("location") };
  }
  const login = async (email: string) => (await visit("/anmelden", "", { email, password }, 303)).cookie;
  const admin = await login("dispo@example.test");
  const secondDispo = await login("dispo-sued@example.test");
  const newSession = await login("dispo@example.test");
  const mira = await login("mira@example.test");
  const other = await login("leni@example.test");
  const pending = await login("jana@example.test");
  const formContext = profileFormContext((await visit("/", mira)).html);
  const requestPath = "/dispo/nachforderung";
  const requestContext = async (cookie: string | undefined) => {
    const form = /<form action="\/dispo\/nachforderung"[^>]*>(.*?)<\/form>/s.exec((await visit("/dispo", cookie)).html);
    assert.ok(form);
    return profileFormContext(form[1]);
  };
  const requestInput = { person: 2, name: "Funk", note: "Bitte den neuen Nachweis einreichen." };
  const requested = { ...requestInput, formContext: await requestContext(admin) };
  const requestSnapshot = async () => ({ proofs: (await db.query("SELECT * FROM qualifications ORDER BY id")).rows,
    requests: (await db.query("SELECT * FROM qualification_requests ORDER BY person,name")).rows });
  const beforeRequest = await requestSnapshot();
  for (const [cookie, data] of [[secondDispo, requested], [newSession, requested], [admin, requestInput]] as const) {
    const { html } = await visit(requestPath, cookie, data, 422);
    assert.match(html, /href="#person-2">Zum Personalprofil mit der Fehlermeldung/);
    assert.match(html, /id="person-2" tabindex="-1"><details open=""[\s\S]+früheren Sitzung/);
    assert.match(html, /<details open=""><summary>Nachweis anfordern<\/summary><form action="\/dispo\/nachforderung"/);
    assert.doesNotMatch(html, /Bitte den neuen Nachweis einreichen/);
  }
  await visit(requestPath, undefined, requested, 422);
  await visit("/dispo/nachforderung", other, requested, 404);
  assert.deepEqual(await requestSnapshot(), beforeRequest);
  const invalid = await visit(requestPath, admin, { ...requested, name: " ", note: "Text aus aktueller Sitzung" }, 422);
  assert.match(invalid.html, /<input(?=[^>]*aria-invalid="true")(?=[^>]*name="name")(?=[^>]*autofocus="")[^>]*>/);
  assert.match(invalid.html, /name="note"[^>]*>Text aus aktueller Sitzung<\/textarea>/);
  const missingNote = await visit(requestPath, admin, { ...requested, note: " " }, 422);
  assert.match(missingNote.html, /<textarea(?=[^>]*aria-invalid="true")(?=[^>]*name="note")(?=[^>]*autofocus="")[^>]*>/);
  assert.match(missingNote.html, /name="name" value="Funk"/);
  const freshRequest = { ...requested, formContext: await requestContext(secondDispo) };
  const outcomes = await Promise.allSettled([0, 1].map(() => visit(requestPath, secondDispo, freshRequest, 303)));
  assert.equal(outcomes.filter(result => result.status === "fulfilled").length, 1);
  const duplicate = outcomes.find(result => result.status === "rejected");
  assert.match(duplicate?.reason.message ?? "", /Für diesen Nachweis läuft bereits eine Nachforderung/);
  await visit(requestPath, admin, { ...requested, note: "Darf die offene Aufgabe nicht ändern" }, 422);
  assert.deepEqual((await requestSnapshot()).requests.filter(request => request.person === 2),
    [{ person: 2, name: "funk", note: requestInput.note, state: "open", revision: 1 }]);
  await visit("/dispo/nachforderung", admin, { ...requested, name: "Einweisung Süd" }, 303);
  await visit("/dispo/nachforderung", admin, { ...requested, person: 3, name: "Funk", note: "Zweites synthetisches Konto" }, 303);
  const taskPage = (await visit("/", mira)).html;
  const applyName = (name: string, html = taskPage) => {
    const links = Array.from(html.matchAll(/href="(\/\?nachforderung=[a-f0-9]{64}#qualifikation-einreichen)" aria-label="Bezeichnung übernehmen: ([^"]+)"/g));
    const link = links.find(([, , label]) => label === name)?.[1];
    assert.ok(link);
    return link;
  };
  const requestUrl = applyName("funk");
  const southUrl = applyName("einweisung süd");
  const snapshot = requestSnapshot;
  const before = await snapshot();
  const prepared = (await visit(southUrl, mira)).html;
  assert.match(prepared, /name="name" value="einweisung süd"/);
  assert.match(prepared, /name="validUntil" value=""/);
  assert.match((await visit(requestUrl, mira)).html, /name="name" value="funk"/);
  assert.match((await visit(requestUrl, mira)).html, /name="name" value="funk"/);
  const neutral = (html: string) => {
    assert.match(html, /Diese Nachforderung ist nicht verfügbar/);
    assert.match(html, /name="name" value=""/);
  };
  neutral((await visit(requestUrl, other)).html);
  neutral((await visit(requestUrl, pending)).html);
  neutral((await visit("/?nachforderung=funk", mira)).html);
  assert.deepEqual(await snapshot(), before);
  assert.match((await visit("/", mira)).html, /Nachweis angefordert[\s\S]+Bitte den neuen Nachweis/);
  assert.doesNotMatch((await visit("/", other)).html, /Bitte den neuen Nachweis/);
  const approvalPath = "/dispo/nachweis";
  const revokePath = "/dispo/nachweis-zuruecknehmen";
  const proofContext = async (path: string, cookie: string | undefined) => {
    const form = new RegExp('<form action="' + path + '"[^>]*>(.*?)</form>', 's').exec((await visit("/dispo", cookie)).html);
    assert.ok(form);
    return profileFormContext(form[1]);
  };
  const reviewSnapshot = async () => ({ ...await snapshot(),
    responses: (await db.query("SELECT * FROM responses ORDER BY shift,person")).rows,
    placements: (await db.query("SELECT id,placement_revision FROM shifts ORDER BY id")).rows });
  const rejectOldReview = async (path: string, revision: number, context: string) => {
    const input = { qualification: 1, revision };
    const current = await reviewSnapshot();
    for (const [cookie, data] of [[secondDispo, { ...input, formContext: context }],
      [newSession, { ...input, formContext: context }], [admin, input]] as const) {
      const { html } = await visit(path, cookie, data, 422);
      assert.match(html, /href="#person-2">Zum Personalprofil mit der Fehlermeldung/);
      assert.match(html, /id="person-2" tabindex="-1"><details open=""[\s\S]+früheren Sitzung/);
    }
    await visit(path, mira, { ...input, formContext: context }, 404);
    await visit(path, undefined, { ...input, formContext: context }, 422);
    assert.deepEqual(await reviewSnapshot(), current);
    assert.match((await visit("/", mira)).html, /Erwartete Vergütung<\/span><strong>80,00\s€/);
  };
  const revokeContext = await proofContext(revokePath, admin);
  await rejectOldReview(revokePath, 1, revokeContext);
  const reviewTarget = "/dispo?profil=2&nachweis=1#nachweis-1";
  const revoked = await visit(revokePath, admin, { qualification: 1, revision: 1, person: 3, formContext: revokeContext }, 303);
  assert.equal(revoked.location, reviewTarget);
  const afterRevoke = await reviewSnapshot();
  for (const cookie of [mira, other, undefined]) {
    assert.doesNotMatch((await visit(reviewTarget, cookie, undefined, 303)).html, /data-entry-focus|funk süd/);
  }
  for (let reload = 0; reload < 2; reload++) {
    const { html } = await visit(reviewTarget, admin);
    assert.match(html, /id="person-2" tabindex="-1"><details open=""/);
    assert.match(html, /id="nachweis-1" tabindex="-1" data-entry-focus="true"><strong>funk<\/strong><span[^>]*><span>Prüfung offen/);
    assert.doesNotMatch(html, /id="nachweis-50"[^>]*data-entry-focus/);
  }
  assert.deepEqual(await reviewSnapshot(), afterRevoke);
  const staleProof = await visit(approvalPath, admin, { qualification: 1, revision: 1, formContext: revokeContext }, 422);
  assert.match(staleProof.html, /Der Nachweis hat sich geändert/);
  await visit("/interesse", mira, { shift: 2, formContext, replyRevision: 0 }, 422);
  const placementContext = profileFormContext((await visit("/dispo", admin)).html);
  assert.match((await visit("/dispo/einteilen", admin, { shift: 3, person: 2, revision: 1, formContext: placementContext }, 422)).html,
    /Fehlende geprüfte Qualifikationen: funk/);
  assert.match((await visit("/dispo", admin)).html, /Besetzung prüfen\. Fehlende geprüfte Nachweise: funk/);
  const beforePortal = { ...await snapshot(), responses: (await db.query("SELECT * FROM responses ORDER BY shift,person")).rows };
  const confirmed = (await visit("/", mira)).html;
  assert.match(confirmed, /Erwartete Vergütung<\/span><strong>80,00\s€/);
  assert.match(confirmed, /Als Nächstes<\/h2>[\s\S]+Fehlende geprüfte Nachweise: funk<\/p><a href="\/#profil">Qualifikationen ansehen/);
  assert.doesNotMatch((await visit("/", other)).html, /Fehlende geprüfte Nachweise:/);
  assert.deepEqual({ ...await snapshot(), responses: (await db.query("SELECT * FROM responses ORDER BY shift,person")).rows }, beforePortal);
  await db.query("UPDATE shifts SET cancelled_at=now() WHERE id=1");
  assert.doesNotMatch((await visit("/", mira)).html, /Fehlende geprüfte Nachweise:/);
  await db.query("UPDATE shifts SET cancelled_at=NULL WHERE id=1");
  await db.query("UPDATE shifts SET starts=$1 WHERE id=1", [new Date(Date.now() - 3600000).toISOString()]);
  assert.doesNotMatch((await visit("/", mira)).html, /Fehlende geprüfte Nachweise:/);
  assert.match((await visit("/dispo", admin)).html, /Besetzung prüfen\. Fehlende geprüfte Nachweise: funk/);
  await db.query("UPDATE shifts SET ends=$1 WHERE id=1", [new Date(Date.now() - 10000).toISOString()]);
  assert.doesNotMatch((await visit("/dispo", admin)).html, /Besetzung prüfen\. Fehlende geprüfte Nachweise/);
  await db.query("UPDATE shifts SET starts='2099-01-01T10:00:00.000Z',ends='2099-01-01T12:00:00.000Z' WHERE id=1");
  const replacement = new FormData();
  for (const [field, value] of Object.entries({ formContext, qualification: "1", revision: "2", confirmReplacement: "yes" })) {
    replacement.set(field, value);
  }
  replacement.set("evidence", new Blob(["%PDF-1.7 Neuer Nachweis"], { type: "application/pdf" }), "funk.pdf");
  await visit("/qualifikation", mira, replacement, 303);
  neutral((await visit(requestUrl, mira)).html);
  assert.match((await visit("/", mira)).html, /In Prüfung[\s\S]+Bitte den neuen Nachweis/);
  const approvalContext = await proofContext(approvalPath, admin);
  await rejectOldReview(approvalPath, 3, approvalContext);
  assert.equal((await snapshot()).requests.find(request => request.person === 2 && request.name === "funk")?.state, "submitted");
  const approved = await visit(approvalPath, secondDispo, { qualification: 1, revision: 3,
    formContext: await proofContext(approvalPath, secondDispo) }, 303);
  assert.equal(approved.location, reviewTarget);
  assert.match((await visit(reviewTarget, secondDispo)).html,
    /id="nachweis-1" tabindex="-1" data-entry-focus="true"><strong>funk<\/strong><span[^>]*><span>Geprüft/);
  assert.doesNotMatch((await visit("/", mira)).html, /Fehlende geprüfte Nachweise:/);
  await db.query("UPDATE qualifications SET valid_until='2098-12-31' WHERE id=1");
  assert.match((await visit("/", mira)).html, /Fehlende geprüfte Nachweise: funk/);
  await db.query("UPDATE qualifications SET valid_until='' WHERE id=1");
  neutral((await visit(requestUrl, mira)).html);
  await visit(revokePath, admin, { qualification: 1, revision: 1, formContext: revokeContext }, 422);
  assert.match((await visit("/", mira)).html, /Erledigt[\s\S]+Bitte den neuen Nachweis/);
  assert.doesNotMatch((await visit("/dispo", admin)).html, /Besetzung prüfen\. Fehlende geprüfte Nachweise/);
  await visit("/dispo/nachforderung", admin, requested, 303);
  const reopened = applyName("funk", (await visit("/", mira)).html);
  assert.notEqual(reopened, requestUrl);
  neutral((await visit(requestUrl, mira)).html);
  assert.match((await visit(reopened, mira)).html, /name="name" value="funk"/);
  const adminContext = profileFormContext((await visit("/dispo", admin)).html);
  await visit("/dispo/nachforderung-zuruecknehmen", admin, { person: 2, name: "funk", revision: 2, formContext: adminContext }, 303);

  await db.query("DELETE FROM qualification_requests WHERE person=2 AND name='einweisung süd'");
  for (let index = 1; index <= 28; index++) await submitQualification(db, 2, `synthetisch ${index}`, "", null);
  await visit("/dispo/nachforderung", admin, { ...requested, name: "Reserviert" }, 303);
  await visit("/qualifikation", mira, { name: "Anderes Thema", formContext }, 422);
  await visit("/dispo/nachforderung", admin, { ...requested, name: "Kein Platz" }, 422);
  const unbound = { person: 2, name: "reserviert", revision: 1 };
  const withdrawn = { ...unbound, formContext: adminContext };
  const withdrawnUrl = applyName("reserviert", (await visit("/", mira)).html);
  await visit("/dispo/nachforderung-zuruecknehmen", mira, withdrawn, 404);
  await visit("/dispo/nachforderung-zuruecknehmen", undefined, withdrawn, 422);
  const reserved = await snapshot();
  for (const cookie of [secondDispo, newSession]) {
    const old = await visit("/dispo/nachforderung-zuruecknehmen", cookie, withdrawn, 422);
    assert.match(old.html, /href="#person-2">Zum Personalprofil mit der Fehlermeldung/);
    assert.match(old.html, /id="person-2" tabindex="-1"><details open="">[\s\S]+früheren Sitzung/);
  }
  await visit("/dispo/nachforderung-zuruecknehmen", admin, unbound, 422);
  assert.deepEqual(await snapshot(), reserved);
  assert.equal(applyName("reserviert", (await visit("/", mira)).html), withdrawnUrl);
  await visit("/qualifikation", mira, { name: "Anderes Thema", formContext }, 422);
  const returned = await visit("/dispo/nachforderung-zuruecknehmen", admin, withdrawn, 303);
  assert.equal(returned.location, "/dispo?profil=2#person-2");
  assert.match((await visit(returned.location, admin)).html,
    /id="person-2" tabindex="-1"><details open="">[\s\S]+Nachforderung zurückgenommen/);
  neutral((await visit(withdrawnUrl, mira)).html);
  assert.doesNotMatch((await visit("/", mira)).html, /reserviert/);
  assert.match((await visit("/dispo", admin)).html, /Nachforderung zurückgenommen/);
  await visit("/qualifikation", mira, { name: "Anderes Thema", formContext }, 303);
  await visit("/dispo/nachforderung", admin, { ...requested, name: "Funk" }, 303);
  const previous = (await db.query("SELECT * FROM qualifications WHERE id=1")).rows[0];
  const existingProof = await snapshot();
  await visit("/dispo/nachforderung-zuruecknehmen", secondDispo, { ...withdrawn, name: "funk", revision: 3 }, 422);
  assert.deepEqual(await snapshot(), existingProof);
  await visit("/dispo/nachforderung-zuruecknehmen", admin, { ...withdrawn, name: "funk", revision: 3 }, 303);
  assert.deepEqual((await db.query("SELECT * FROM qualifications WHERE id=1")).rows[0], previous);
  await visit("/qualifikation", mira, { name: "Noch ein Thema", formContext }, 422);
  await db.query("DELETE FROM qualifications WHERE person=2 AND name='anderes thema'");
  await visit("/dispo/nachforderung", admin, { ...requested, name: "RESERVIERT" }, 303);
  const reservedAgain = applyName("reserviert", (await visit("/", mira)).html);
  assert.notEqual(reservedAgain, withdrawnUrl);
  neutral((await visit(withdrawnUrl, mira)).html);
  assert.match((await visit(reservedAgain, mira)).html, /name="name" value="reserviert"/);
  const stale = await visit("/dispo/nachforderung-zuruecknehmen", admin, withdrawn, 422);
  assert.match(stale.html, /Zum Personalprofil mit der Fehlermeldung/);
  assert.match(stale.html, /id="person-2" tabindex="-1"><details open="">/);
  await visit("/qualifikation", mira, { name: "Reserviert", formContext }, 303);
  await visit("/dispo/nachforderung-zuruecknehmen", admin, { ...withdrawn, revision: 2 }, 422);
  assert.deepEqual((await db.query("SELECT state,revision FROM qualification_requests WHERE person=2 AND name='reserviert'")).rows,
    [{ state: "submitted", revision: 2 }]);
  await visit("/dispo/nachforderung", admin, { ...requested, name: "Voll" }, 422);
  await visit("/dispo/nachforderung", admin, { ...requested, person: 3, name: "Nur Empfehlung" }, 303);
  await visit("/dispo/nachforderung-zuruecknehmen", admin, { ...withdrawn, person: 3, name: "nur empfehlung" }, 303);
  const otherContext = profileFormContext((await visit("/", other)).html);
  await visit("/qualifikation", other, { name: "Nur Empfehlung", formContext: otherContext }, 303);
  assert.deepEqual((await db.query("SELECT state FROM qualification_requests WHERE person=3 AND name='nur empfehlung'")).rows,
    [{ state: "withdrawn" }]);
});
