import assert from "node:assert/strict";
import { test } from "node:test";
import { shiftQuery } from "../src/server/planning";
import { createHttpTest, seedPerson, encodeForm, profileFormContext, type FormRequest } from "./runtime";

test("Dispo korrigiert künftige Schichten, besetzt einen freigegebenen Platz und nimmt die Schicht zurück", async t => {
  const database = await createHttpTest(t);
  const db = database.pool;
  const password = "synthetic-planning-password";
  await seedPerson(db, "dispo@example.test", "Dispo", password, "admin");
  await seedPerson(db, "mira@example.test", "Mira", password);
  await seedPerson(db, "leni@example.test", "Leni", password);
  await seedPerson(db, "andi@example.test", "Andi", password);
  await seedPerson(db, "dispo-sued@example.test", "Dispo Süd", password, "admin");
  const blocked = await seedPerson(db, "noa@example.test", "Noa", password);
  await db.query("UPDATE people SET access_suspended=1 WHERE id=$1", [blocked.id]);
  await db.query("INSERT INTO events (id,title,location,instructions) VALUES (1,'Stadtfest','Alte Halle','Tor 1')");
  const slot = (id: number, title: string, starts: string, ends: string, cents: number) => db.query(`INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    VALUES ($1,1,$2,$3,$4,1,$5,'[]','[]','invite')`, [id,title,starts,ends,cents]);
  const at = (hours: number) => new Date(Date.now() + hours * 3600000).toISOString();
  await slot(1, "Aufbau", at(24), at(25), 8000);
  await slot(2, "Abbau", at(25), at(26), 4500);
  await slot(3, "Vorbereitung", at(-3), at(-2), 0);
  await slot(4, "Einlass", at(-1), at(1), 0);
  await slot(6, "Zurückgenommene Schicht", at(27), at(28), 0);
  await slot(7, "Aufbau", at(48), at(49), 0);
  await slot(8, "Gemischte Belegung", at(50), at(51), 0);
  await slot(9, "Aufbau (Schicht #1)", at(48), at(49), 0);
  await db.query("UPDATE shifts SET (starts,ends)=(SELECT starts,ends FROM shifts WHERE id=1) WHERE id IN (7,9)");
  await db.query("UPDATE shifts SET slots=3,anonymous_assigned=1 WHERE id=8");
  await db.query("INSERT INTO responses (shift,person,status,answers) VALUES (8,2,'assigned','[]'),(8,3,'interested','[]')");
  await db.query("UPDATE shifts SET cancelled_at=now() WHERE id=6");
  await db.query(`INSERT INTO invitations VALUES (1,2),(2,2),(1,3),(4,2);
    INSERT INTO responses (shift,person,status,answers) VALUES (1,2,'assigned','[]'),(2,2,'assigned','[]'),(3,2,'assigned','[]'),(4,2,'assigned','[]');`);
  const origin = await database.start();
  const base = origin;
  async function visit(path: string, { cookie, data, expected = 200 }: FormRequest = {}) {
    const response = await fetch(base + path, { method: data ? "POST" : "GET", redirect: "manual", proxy: false,
      headers: { origin, ...(cookie ? { Cookie: cookie } : {}) }, body: data && encodeForm(data) });
    const body = await response.text();
    assert.equal(response.status, expected, `${path}: ${body}`);
    return { body, cookie: response.headers.get("set-cookie")?.split(";")[0] };
  }
  async function login(email: string) {
    return (await visit("/anmelden", { data: { email, password }, expected: 303 })).cookie;
  }
  const admin = await login("dispo@example.test");
  const mira = await login("mira@example.test");
  const leni = await login("leni@example.test");
  const andi = await login("andi@example.test");
  const secondDispo = await login("dispo-sued@example.test");
  const newSession = await login("dispo@example.test");
  const home = (await visit("/dispo", { cookie: admin })).body;
  const formContext = profileFormContext(home);
  function cancellationDialog(html: string, id: number) {
    const dialog = new RegExp(`<dialog id="cancel-dispo-${id}"[^>]*>.*?</dialog>`, "s").exec(html);
    assert.ok(dialog);
    return dialog[0];
  }
  assert.match(cancellationDialog(home, 1), /Stadtfest · Aufbau · [^<]+<\/strong> bis [^<]+Schicht #1<\/p><p>1 von 1 Plätzen besetzt/);
  assert.match(cancellationDialog(home, 7), /Stadtfest · Aufbau · [^<]+<\/strong> bis [^<]+Schicht #7<\/p><p>0 von 1 Plätzen besetzt/);
  assert.match(cancellationDialog(home, 9), /Stadtfest · Aufbau \(Schicht #1\) · [^<]+<\/strong> bis [^<]+Schicht #9<\/p>/);
  for (const id of [1, 7, 9]) {
    assert.match(home, new RegExp(`data-open-dialog="cancel-dispo-${id}" aria-label="Schicht zurücknehmen: [^"]+ · Schicht #${id}"`));
  }
  assert.match(cancellationDialog(home, 8), /2 von 3 Plätzen besetzt/);
  assert.doesNotMatch(cancellationDialog(home, 8), /Mira|Leni/);
  await db.query("DELETE FROM shifts WHERE id IN (7,9)");
  await db.query("DELETE FROM responses WHERE shift=8; DELETE FROM shifts WHERE id=8");
  const byId = async (id: number) => (await db.query(shiftQuery + " WHERE s.id=$1", [id])).rows[0];
  const correctionSnapshot = async () => ({ events: (await db.query("SELECT location,instructions,revision FROM events")).rows,
    shifts: (await db.query("SELECT id,locked_location,locked_instructions,placement_revision FROM shifts ORDER BY id")).rows });
  const beforeCorrection = await correctionSnapshot();
  const oldInput = { event: 1, revision: 1, location: "Ort aus altem Tab", instructions: "Hinweis aus altem Tab" };
  const oldCorrection = { ...oldInput, formContext };
  for (const [cookie, data] of [[secondDispo, oldCorrection], [newSession, oldCorrection], [admin, oldInput]] as const) {
    const failure = await visit("/dispo/einsatz-korrigieren", { cookie, data, expected: 422 });
    assert.match(failure.body, /href="#event-1">Zur Korrektur mit der Fehlermeldung/);
    assert.match(failure.body, /id="event-1" tabindex="-1"/);
    assert.match(failure.body, /früheren Sitzung/);
    assert.match(failure.body, /name="location" value="Alte Halle"/);
    assert.match(failure.body, /name="instructions"[^>]*>Tor 1<\/textarea>/);
    assert.doesNotMatch(failure.body, /aus altem Tab/);
  }
  await visit("/dispo/einsatz-korrigieren", { cookie: mira, data: oldCorrection, expected: 404 });
  await visit("/dispo/einsatz-korrigieren", { data: oldCorrection, expected: 422 });
  assert.deepEqual(await correctionSnapshot(), beforeCorrection);
  const renderedCorrection = /<form action="\/dispo\/einsatz-korrigieren"[^>]*>(.*?)<\/form>/s.exec(home);
  assert.ok(renderedCorrection);
  const correction = { event: 1, revision: 1, location: "Neue Halle", instructions: "Nur für Eingeteilte: Tor 4\nKontakt vor Ort: Musterteam",
    formContext: profileFormContext(renderedCorrection[1]) };
  const invalid = await visit("/dispo/einsatz-korrigieren", { cookie: admin,
    data: { ...correction, location: " ", instructions: "Entwurf bei Eingabefehler" }, expected: 422 });
  assert.match(invalid.body, /<input(?=[^>]*aria-invalid="true")(?=[^>]*name="location")(?=[^>]*autofocus="")[^>]*>/);
  assert.match(invalid.body, /name="instructions"[^>]*>Entwurf bei Eingabefehler<\/textarea>/);
  const tooLong = await visit("/dispo/einsatz-korrigieren", { cookie: admin,
    data: { ...correction, instructions: "a".repeat(2001) }, expected: 422 });
  assert.match(tooLong.body, /<textarea(?=[^>]*aria-invalid="true")(?=[^>]*name="instructions")(?=[^>]*autofocus="")[^>]*>/);
  assert.match(tooLong.body, /name="location" value="Neue Halle"/);
  assert.deepEqual(await correctionSnapshot(), beforeCorrection);
  await visit("/dispo/einsatz-korrigieren", { cookie: admin, data: correction, expected: 303 });
  const staleCorrection = await visit("/dispo/einsatz-korrigieren", { cookie: admin, data: correction, expected: 422 });
  assert.match(staleCorrection.body, /Zur Korrektur mit der Fehlermeldung/);
  assert.match(staleCorrection.body, /<li>Aufbau ·[^<]+<\/li><li>Abbau ·[^<]+<\/li>/);
  assert.doesNotMatch(staleCorrection.body, /<li>(Vorbereitung|Einlass) ·/);
  assert.deepEqual(await Promise.all([1, 2, 3, 4].map(async (id: number) => (await byId(id)).location)), ["Neue Halle", "Neue Halle", "Alte Halle", "Alte Halle"]);
  assert.equal((await byId(6)).location, "Alte Halle");
  assert.equal((await byId(6)).instructions, "Tor 1");
  const assignedPortal = (await visit("/", { cookie: mira })).body;
  assert.match(assignedPortal, /Als Nächstes<\/h2>[\s\S]+Tor 4\nKontakt vor Ort: Musterteam[\s\S]+href="\/schichten\/1">Schicht ansehen/);
  assert.doesNotMatch(assignedPortal, /href="\/schichten\/(3|4)">Schicht ansehen/);
  await visit("/schichten/4", { cookie: mira, expected: 404 });
  const responsesBeforeReading = (await db.query("SELECT * FROM responses ORDER BY shift,person")).rows;
  const assignedDetail = (await visit("/schichten/1", { cookie: mira })).body;
  assert.match(assignedDetail, /Treffpunkt und Hinweise<\/h2><p class="preserve">Nur für Eingeteilte: Tor 4\nKontakt vor Ort: Musterteam<\/p>/);
  assert.deepEqual((await db.query("SELECT * FROM responses ORDER BY shift,person")).rows, responsesBeforeReading);
  const invitation = await visit("/schichten/1", { cookie: leni });
  assert.match(invitation.body, /Neue Halle/);
  assert.doesNotMatch(invitation.body, /Tor 4/);
  await visit("/schichten/1", { cookie: andi, expected: 404 });

  const release = { shift: 1, person: 2, revision: 1, formContext };
  const beforeRelease = await byId(1);
  const responseBefore = (await db.query("SELECT * FROM responses WHERE shift=1 AND person=2")).rows;
  for (const cookie of [secondDispo, newSession]) {
    const stale = await visit("/dispo/platz-freigeben", { cookie, data: release, expected: 422 });
    assert.match(stale.body, /href="#shift-1">Zur Schicht mit der Fehlermeldung/);
    assert.match(stale.body, /id="shift-1" tabindex="-1"[\s\S]+früheren Sitzung/);
  }
  await visit("/dispo/platz-freigeben", { cookie: admin, data: { shift: 1, person: 2, revision: 1 }, expected: 422 });
  await visit("/dispo/platz-freigeben", { cookie: mira, data: release, expected: 404 });
  await visit("/dispo/platz-freigeben", { cookie: admin, data: { ...release, shift: 3 }, expected: 422 });
  await visit("/dispo/platz-freigeben", { cookie: admin, data: { ...release, revision: 2 }, expected: 422 });
  assert.deepEqual(await byId(1), beforeRelease);
  assert.deepEqual((await db.query("SELECT * FROM responses WHERE shift=1 AND person=2")).rows, responseBefore);
  assert.match((await visit("/", { cookie: mira })).body, /Erwartete Vergütung<\/span><strong>125,00\s€/);
  await Promise.all([0, 1].map(() => visit("/dispo/platz-freigeben", { cookie: admin, data: release, expected: 303 })));
  await visit("/dispo/platz-freigeben", { cookie: admin, data: release, expected: 303 });
  assert.equal((await byId(1)).placement_revision, beforeRelease.placement_revision + 1);
  const after = (await visit("/", { cookie: mira })).body;
  assert.match(after, /Durch die Dispo freigegeben/);
  assert.match(after, /Erwartete Vergütung<\/span><strong>45,00\s€/);
  const releasedDetail = (await visit("/schichten/1", { cookie: mira })).body;
  assert.equal(releasedDetail.match(/Durch die Dispo freigegeben/g)?.length, 1);
  assert.doesNotMatch(releasedDetail, /Tor 4|Treffpunkt und Hinweise/);
  assert.match(releasedDetail, /Interesse melden/);
  assert.doesNotMatch((await visit("/schichten/1", { cookie: leni })).body, /Durch die Dispo freigegeben/);
  await visit("/interesse", { cookie: leni, data: { shift: 1, formContext: profileFormContext(invitation.body), replyRevision: 0 }, expected: 303 });
  assert.doesNotMatch((await visit("/schichten/1", { cookie: leni })).body, /Tor 4|Treffpunkt und Hinweise/);
  const placement = { shift: 1, person: 3, revision: 1 };
  const boundPlacement = { ...placement, formContext };
  const beforePlacement = await byId(1);
  const beforeReply = (await db.query("SELECT * FROM responses WHERE shift=1 AND person=3")).rows;
  for (const [cookie, data] of [[secondDispo, boundPlacement], [newSession, boundPlacement], [admin, placement]] as const) {
    const stale = await visit("/dispo/einteilen", { cookie, data, expected: 422 });
    assert.match(stale.body, /href="#shift-1">Zur Schicht mit der Fehlermeldung/);
    assert.match(stale.body, /id="shift-1" tabindex="-1"><h3>Aufbau<\/h3><p[^>]+role="alert">[^<]+früheren Sitzung/);
    assert.match(stale.body, /action="\/dispo\/einteilen"[^>]*>(?:<input[^>]*\/>)+<button type="submit" aria-label="Besetzung bestätigen: [^"]+">Besetzung bestätigen/);
  }
  await visit("/dispo/einteilen", { cookie: leni, data: boundPlacement, expected: 404 });
  await visit("/dispo/einteilen", { data: boundPlacement, expected: 422 });
  assert.deepEqual(await byId(1), beforePlacement);
  assert.deepEqual((await db.query("SELECT * FROM responses WHERE shift=1 AND person=3")).rows, beforeReply);
  assert.match((await visit("/", { cookie: leni })).body, /Erwartete Vergütung<\/span><strong>0,00\s€/);
  const freshPage = (await visit("/dispo", { cookie: secondDispo })).body;
  const placementForm = /<form[^>]+action="\/dispo\/einteilen"[^>]*>(.*?)<\/form>/s.exec(freshPage);
  assert.ok(placementForm);
  const freshPlacement = { ...placement, formContext: profileFormContext(placementForm[1]) };
  await Promise.all([0, 1].map(() => visit("/dispo/einteilen", { cookie: secondDispo, data: freshPlacement, expected: 303 })));
  await visit("/dispo/einteilen", { cookie: secondDispo, data: freshPlacement, expected: 303 });
  assert.equal((await byId(1)).placement_revision, beforePlacement.placement_revision + 1);
  assert.equal((await byId(1)).filled, 1);
  assert.match((await visit("/", { cookie: leni })).body, /Erwartete Vergütung<\/span><strong>80,00\s€/);
  await db.query("INSERT INTO invitations VALUES (3,3); INSERT INTO responses (shift,person,status,answers) VALUES (3,3,'interested','[]')");
  const started = await visit("/dispo/einteilen", { cookie: admin, data: { shift: 3, person: 3, revision: 1, formContext }, expected: 422 });
  assert.match(started.body, /Die Schicht hat bereits begonnen/);
  const cancel = { shift: 1, revision: 3, formContext };
  const beforeCancel = await byId(1);
  for (const cookie of [secondDispo, newSession]) {
    const stale = await visit("/dispo/schicht-zuruecknehmen", { cookie, data: cancel, expected: 422 });
    assert.match(stale.body, /href="#shift-1">Zur Schicht mit der Fehlermeldung/);
    assert.match(stale.body, /id="shift-1" tabindex="-1"[\s\S]+früheren Sitzung/);
  }
  await visit("/dispo/schicht-zuruecknehmen", { cookie: admin, data: { shift: 1, revision: 3 }, expected: 422 });
  await visit("/dispo/schicht-zuruecknehmen", { cookie: leni, data: cancel, expected: 404 });
  const changedCancellation = await visit("/dispo/schicht-zuruecknehmen", { cookie: admin, data: { ...cancel, revision: 2 }, expected: 422 });
  assert.match(changedCancellation.body, /href="#shift-1">Zur Schicht mit der Fehlermeldung/);
  assert.match(cancellationDialog(changedCancellation.body, 1), /1 von 1 Plätzen besetzt/);
  await visit("/dispo/schicht-zuruecknehmen", { cookie: admin, data: { ...cancel, shift: 4, revision: 1 }, expected: 422 });
  assert.deepEqual(await byId(1), beforeCancel);
  assert.match((await visit("/", { cookie: leni })).body, /Erwartete Vergütung<\/span><strong>80,00\s€/);
  await Promise.all([0, 1].map(() => visit("/dispo/schicht-zuruecknehmen", { cookie: admin, data: cancel, expected: 303 })));
  assert.equal((await byId(1)).placement_revision, beforeCancel.placement_revision + 1);
  await visit("/schichten/1", { cookie: leni, expected: 404 });
  await visit("/dispo/einsatz-korrigieren", { cookie: admin, data: { ...correction, revision: 2 }, expected: 422 });
  const invitePath = "/dispo/einladen";
  const invite = { shift: 2, person: 4 };
  const boundInvite = { ...invite, formContext };
  const invitations = async () => (await db.query("SELECT * FROM invitations ORDER BY shift,person")).rows;
  const beforeInviting = await invitations();
  const beforeInvitingShift = await byId(2);
  for (const [cookie, data] of [[secondDispo, boundInvite], [newSession, boundInvite], [admin, invite]] as const) {
    const old = await visit(invitePath, { cookie, data, expected: 422 });
    assert.match(old.body, /href="#shift-2">Zur Schicht mit der Fehlermeldung/);
    assert.match(old.body, /id="shift-2" tabindex="-1"><h3>Abbau<\/h3><p[^>]+role="alert">[^<]+früheren Sitzung/);
    assert.match(old.body, /data-open-dialog="invite-2"/);
  }
  await visit(invitePath, { cookie: mira, data: boundInvite, expected: 404 });
  await visit(invitePath, { data: boundInvite, expected: 422 });
  const closed = await visit(invitePath, { cookie: admin, data: { ...boundInvite, shift: 1 }, expected: 422 });
  assert.match(closed.body, /Eine Einladung benötigt eine offene Einladungsschicht/);
  const suspended = await visit(invitePath, { cookie: admin, data: { ...boundInvite, person: blocked.id }, expected: 422 });
  assert.match(suspended.body, /Eine Einladung benötigt eine offene Einladungsschicht/);
  assert.deepEqual(await invitations(), beforeInviting);
  assert.deepEqual(await byId(2), beforeInvitingShift);
  assert.doesNotMatch((await visit("/", { cookie: andi })).body, /Stadtfest · Abbau/);
  await visit("/schichten/2", { cookie: andi, expected: 404 });
  const currentHome = (await visit("/dispo", { cookie: secondDispo })).body;
  const currentDialog = /<dialog id="invite-2"[^>]*>[\s\S]+?<form action="\/dispo\/einladen"[^>]*>(.*?)<\/form>/s.exec(currentHome);
  assert.ok(currentDialog);
  const currentInvite = { ...invite, formContext: profileFormContext(currentDialog[1]) };
  await Promise.all([0, 1].map(() => visit(invitePath, { cookie: secondDispo, data: currentInvite, expected: 303 })));
  assert.match((await visit("/", { cookie: andi })).body, /Stadtfest · Abbau/);
  assert.match((await visit("/schichten/2", { cookie: andi })).body, /Abbau/);
  assert.doesNotMatch((await visit("/", { cookie: leni })).body, /Stadtfest · Abbau/);
  await visit("/schichten/2", { cookie: leni, expected: 404 });
  assert.equal((await byId(2)).placement_revision, 2);
  await visit("/dispo/schicht-zuruecknehmen", { cookie: admin, data: { ...cancel, shift: 2, revision: 1 }, expected: 422 });
  await visit("/interesse", { cookie: mira, data: { shift: 1, formContext: profileFormContext(after), replyRevision: 2 }, expected: 422 });
  const cancelled = (await visit("/", { cookie: leni })).body;
  assert.match(cancelled, /Schicht zurückgenommen/);
  assert.match(cancelled, /Erwartete Vergütung<\/span><strong>0,00\s€/);

  await db.query(`INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    VALUES (5,1,'Weiterer Einsatz','2099-01-03T10:00:00.000Z','2099-01-03T11:00:00.000Z',1,4000,'[]','[]','pool');
    INSERT INTO responses (shift,person,status,answers) VALUES (5,2,'assigned','[]')`);
  await visit("/absagen", { cookie: mira, data: { shift: 5, revision: 1, status: "assigned",
    formContext: profileFormContext((await visit("/", { cookie: mira })).body) }, expected: 303 });
  assert.doesNotMatch((await visit("/schichten/5", { cookie: mira })).body, /Durch die Dispo freigegeben/);
  const shiftDetails = (await visit("/schichten/5", { cookie: mira })).body;
  assert.doesNotMatch(shiftDetails, /Tor 4|Treffpunkt und Hinweise/);
  const formContextMira = profileFormContext(shiftDetails);
  await visit("/interesse", { cookie: mira, data: { shift: 5, formContext: formContextMira, replyRevision: 1 }, expected: 303 });
  await visit("/dispo/einteilen", { cookie: admin, data: { shift: 5, person: 2, revision: 2, formContext }, expected: 303 });
  await visit("/dispo/platz-freigeben", { cookie: admin, data: { shift: 5, person: 2, revision: 2, formContext }, expected: 303 });
  await visit("/interesse", { cookie: mira, data: { shift: 5, formContext: formContextMira, replyRevision: 3 }, expected: 303 });
  await visit("/dispo/einteilen", { cookie: admin, data: { shift: 5, person: 2, revision: 4, formContext }, expected: 303 });
  const assignedAgain = (await visit("/schichten/5", { cookie: mira })).body;
  assert.match(assignedAgain, /Eingeteilt/);
  assert.doesNotMatch(assignedAgain, /Durch die Dispo freigegeben/);
  await db.query("UPDATE events SET instructions='' WHERE id=1");
  assert.doesNotMatch((await visit("/schichten/5", { cookie: mira })).body, /Treffpunkt und Hinweise/);

  const savedEvent = () => db.query("SELECT location,instructions,reference,revision FROM events WHERE id=1").then(result => result.rows[0]);
  const before = await savedEvent();
  const shiftsBefore = (await db.query("SELECT * FROM shifts ORDER BY id")).rows;
  const responsesBefore = (await db.query("SELECT * FROM responses ORDER BY shift,person")).rows;
  const reference = { event: 1, revision: before.revision, reference: "000512", formContext };
  await visit("/dispo/einsatz-referenz", { data: reference, expected: 422 });
  await visit("/dispo/einsatz-referenz", { cookie: mira, data: reference, expected: 404 });
  const oldReference = await visit("/dispo/einsatz-referenz", { cookie: secondDispo, data: reference, expected: 422 });
  assert.match(oldReference.body, /Öffne die externe Referenz erneut am aktuellen Einsatz/);
  const tooLongReference = "0".repeat(251);
  const invalidReference = await visit("/dispo/einsatz-referenz", { cookie: admin, data: { ...reference, reference: tooLongReference }, expected: 422 });
  assert.match(invalidReference.body, /href="#reference-input-1"/);
  assert.match(invalidReference.body, /aria-describedby="reference-input-1-error" aria-invalid="true"[^>]+name="reference"/);
  assert.ok(invalidReference.body.includes(`value="${tooLongReference}"`));
  assert.deepEqual(await savedEvent(), before);
  await visit("/dispo/einsatz-referenz", { cookie: admin, data: reference, expected: 303 });
  const stale = await visit("/dispo/einsatz-referenz", { cookie: admin, data: { ...reference, reference: "ALT" }, expected: 422 });
  assert.match(stale.body, /href="#event-reference-1">Zur externen Referenz mit der Fehlermeldung/);
  assert.match(stale.body, /name="reference"[^>]+value="000512"/);
  assert.doesNotMatch(stale.body, /value="ALT"/);
  const invalidStale = await visit("/dispo/einsatz-referenz", { cookie: admin, data: { ...reference, reference: tooLongReference }, expected: 422 });
  assert.match(invalidStale.body, new RegExp(`action="/dispo/einsatz-referenz"[^]*?name="revision" value="${before.revision}"`));
  assert.doesNotMatch((await visit("/", { cookie: mira })).body, /000512/);
  assert.doesNotMatch((await visit("/", {})).body, /000512/);
  assert.deepEqual(await savedEvent(), { ...before, reference: "000512", revision: before.revision + 1 });
  await visit("/dispo/einsatz-referenz", { cookie: admin, data: { ...reference, revision: before.revision + 1, reference: "000716" }, expected: 303 });
  assert.equal((await savedEvent()).reference, "000716");
  await visit("/dispo/einsatz-referenz", { cookie: admin, data: { ...reference, revision: before.revision + 2, reference: "" }, expected: 303 });
  assert.equal((await savedEvent()).reference, "");
  assert.deepEqual((await db.query("SELECT * FROM shifts ORDER BY id")).rows, shiftsBefore);
  assert.deepEqual((await db.query("SELECT * FROM responses ORDER BY shift,person")).rows, responsesBefore);

  await db.query(`UPDATE people SET name=CASE id WHEN 2 THEN 'Alex Test' ELSE 'Alex  Test' END WHERE id IN (2,3);
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility) VALUES
    (101,1,'Nachtdienst','2099-08-05T08:30:01.000Z','2099-08-05T11:00:00.000Z',2,4000,'[]','[]','pool'),
    (102,1,'Nachtdienst','2099-08-05T08:30:55.000Z','2099-08-05T11:00:00.000Z',2,4000,'[]','[]','pool');
    INSERT INTO responses (shift,person,status,answers) VALUES
    (101,2,'interested','[]'),(101,3,'interested','[]'),(102,2,'assigned','[]');`);
  const similar = (await visit("/dispo", { cookie: admin })).body;
  assert.match(similar, /aria-label="Besetzung bestätigen: Alex Test \(mira@example\.test\) · [^"]+Schicht #101/);
  assert.match(similar, /aria-label="Besetzung bestätigen: Alex  Test \(leni@example\.test\) · [^"]+Schicht #101/);
  assert.match(similar, /aria-label="Platz freigeben: Alex Test · [^"]+Schicht #102/);
});
