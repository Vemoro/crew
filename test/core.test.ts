import assert from "node:assert/strict";
import { test } from "node:test";
import { missingQualifications, type Shift } from "../src/server/planning";
import { currentPlacementRevision, createHttpTest, seedPerson, encodeForm, profileFormContext, type FormFields } from "./runtime";

function future(days: number) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

test("Bewerbung, Einladungen, Voraussetzungen, Schichtbesetzung und Vergütung", async t => {
  const database = await createHttpTest(t);
  const db = database.pool;
  const password = "synthetic-test-password";
  await seedPerson(db, "dispo@example.test", "Dispo", password, "admin");
  const origin = await database.start();
  const base = origin;
  function client() {
    let session: string | undefined;
    return async (path: string, fields?: FormFields | FormData | URLSearchParams, status = 200, source = origin, head = false) => {
      const body = fields instanceof FormData || fields instanceof URLSearchParams || !fields ? fields : encodeForm(fields);
      const headers: Record<string, string> = { Origin: source };
      if (session) headers.Cookie = session;
      const response = await fetch(base + path, { method: head ? "HEAD" : body ? "POST" : "GET", body, headers, redirect: "manual", proxy: false });
      const cookie = response.headers.get("set-cookie");
      if (cookie) session = cookie.split(";")[0];
      const html = await response.text();
      assert.equal(response.status, status, `${path}: ${html}`);
      return html;
    };
  }
  const admin = client();
  const mira = client();
  const leni = client();
  const pending = client();
  async function interest(person: ReturnType<typeof client>, shift: number, status: number, answers: string[] = [], revision = 0,
    invitation?: string) {
    const formContext = profileFormContext(await person("/"));
    const fields = encodeForm({ shift, formContext, replyRevision: revision });
    if (invitation) fields.set("invitation", invitation);
    for (const answer of answers) fields.append("answer", answer);
    return person("/interesse", fields, status);
  }
  const secondDispo = client();
  await admin("/anmelden", { email: "dispo@example.test", password }, 303);
  await mira("/registrieren", { email: "mira=abend@example.test", name: "Mira <Nord>", availability: "Abends\nSamstags", password }, 303);
  await leni("/registrieren", { email: "leni@example.test", name: "Leni Süd", password }, 303);
  await pending("/registrieren", { email: "offen@example.test", name: "Offen", password }, 303);
  await seedPerson(db, "dispo-sued@example.test", "Dispo Süd", password, "admin");
  await secondDispo("/anmelden", { email: "dispo-sued@example.test", password }, 303);
  assert.match(await mira("/"), /In Prüfung/);
  assert.match(await mira("/"), /Mira &lt;Nord&gt;/);
  assert.doesNotMatch(await mira("/"), /Leni Süd/);
  await mira("/dispo", undefined, 303);
  const reviewContext = async (operator: typeof admin) => {
    const form = /<form action="\/dispo\/freigabe"[^>]*>(.*?)<\/form>/s.exec(await operator("/dispo?profil=2"));
    assert.ok(form);
    return profileFormContext(form[1]);
  };
  const initialDecision = { person: 2, status: "pending", revision: 1, note: "Erste Rückmeldung" };
  const firstReview = { ...initialDecision, formContext: await reviewContext(admin) };
  const staleReview = { ...firstReview, note: "Zweite Rückmeldung" };
  const sameAccountNewSession = client();
  await sameAccountNewSession("/anmelden", { email: "dispo@example.test", password }, 303);
  const pendingDecision = async () => (await db.query("SELECT status,review_note,application_revision FROM people WHERE id=2")).rows[0];
  const initialState = await pendingDecision();
  for (const [operator, values] of [[secondDispo, firstReview], [sameAccountNewSession, firstReview], [admin, initialDecision]] as const) {
    const sessionFailure = await operator("/dispo/freigabe", values, 422);
    assert.match(sessionFailure, /href="#person-2">Zum Personalprofil mit der Fehlermeldung/);
    assert.match(sessionFailure, /id="person-2" tabindex="-1"><details open=""[\s\S]+früheren Sitzung/);
    assert.doesNotMatch(sessionFailure, /Erste Rückmeldung/);
  }
  await client()("/dispo/freigabe", firstReview, 422);
  await mira("/dispo/freigabe", { ...firstReview, person: 3 }, 404);
  assert.deepEqual(await pendingDecision(), initialState);
  const secondReview = { ...firstReview, formContext: await reviewContext(secondDispo) };
  const concurrentReviews = await Promise.allSettled([
    admin("/dispo/freigabe", firstReview, 303), secondDispo("/dispo/freigabe", secondReview, 303),
  ]);
  assert.equal(concurrentReviews.filter(result => result.status === "fulfilled").length, 1);
  const rejectedReview = concurrentReviews.find(result => result.status === "rejected");
  assert.match(rejectedReview?.reason.message ?? "", /Die Bewerbung ist nicht mehr auf dem Stand des Formulars/);
  assert.deepEqual(await pendingDecision(), { status: "pending", review_note: "Erste Rückmeldung", application_revision: 2 });
  const conflict = await admin("/dispo/freigabe", staleReview, 422);
  assert.match(conflict, /href="#person-2">Zum Personalprofil mit der Fehlermeldung/);
  assert.match(conflict, /id="person-2"[^>]*><details open=""/);
  assert.match(conflict, /Erste Rückmeldung/);
  assert.doesNotMatch(conflict, /Zweite Rückmeldung/);
  assert.match(await mira("/"), /Erste Rückmeldung/);
  assert.doesNotMatch(await leni("/"), /Erste Rückmeldung/);
  const displayedApproval = { ...firstReview, status: "active", revision: 2 };
  async function changeAvailability(availability: string) {
    const profile = await mira("/");
    const availabilityVersion = /name="availabilityVersion" value="([^"]+)"/.exec(profile)?.[1];
    assert.ok(availabilityVersion);
    await mira("/verfuegbarkeit", { availability, availabilityVersion, formContext: profileFormContext(profile) }, 303);
  }
  await changeAvailability("Abends\r\nSamstags");
  assert.equal((await pendingDecision()).application_revision, 2);
  await changeAvailability("Abends\rSamstags");
  assert.equal((await pendingDecision()).application_revision, 2);
  await changeAvailability("Morgens");
  const outdatedAvailability = await admin("/dispo/freigabe", displayedApproval, 422);
  assert.match(outdatedAvailability, /Zum Personalprofil mit der Fehlermeldung/);
  assert.match(outdatedAvailability, /Die Bewerbung ist nicht mehr auf dem Stand des Formulars/);
  assert.match(outdatedAvailability, /Morgens/);
  assert.deepEqual(await pendingDecision(), { status: "pending", review_note: "Erste Rückmeldung", application_revision: 3 });
  const approval = { ...displayedApproval, revision: 3, formContext: await reviewContext(admin) };
  await admin("/dispo/freigabe", approval, 303);
  const accessFormContext = profileFormContext(await admin("/dispo"));
  await admin("/dispo/kontozugang", { person: 2, revision: 1, action: "suspend", formContext: accessFormContext }, 303);
  const suspendedConflict = await admin("/dispo/freigabe", staleReview, 422);
  assert.match(suspendedConflict, /Zugang gesperrt[\s\S]+Gespeicherte Bewerbungsentscheidung[\s\S]+Im Pool[\s\S]+Erste Rückmeldung/);
  await admin("/dispo/kontozugang", { person: 2, revision: 2, action: "resume", formContext: accessFormContext }, 303);
  const loginPage = await mira("/anmelden");
  const staleSession = /name="staleSession" value="([^"]+)"/.exec(loginPage)?.[1];
  assert.ok(staleSession);
  await mira("/anmelden", { email: "mira=abend@example.test", password, staleSession }, 303);
  assert.match(await admin("/dispo/freigabe", approval, 422), /Erste Rückmeldung/);
  assert.match(await admin("/dispo/freigabe", staleReview, 422), /Erste Rückmeldung/);
  assert.deepEqual((await db.query("SELECT status,review_note FROM people WHERE id=2")).rows,
    [{ status: "active", review_note: "Erste Rückmeldung" }]);
  await admin("/dispo/freigabe", { person: 3, status: "rejected", revision: 1, formContext: firstReview.formContext }, 303);
  assert.match(await leni("/"), /Abgelehnt/);
  await admin("/dispo/freigabe", { person: 3, status: "active", revision: 2, formContext: firstReview.formContext }, 303);
  await mira("/dispo?suche=mira", undefined, 303);
  const foundByName = await admin("/dispo?suche=LeNi&status=active");
  assert.match(foundByName, /id="person-3"/);
  assert.match(foundByName, /id="person-3" tabindex="-1"/);
  assert.doesNotMatch(foundByName, /id="person-2"/);
  assert.match(foundByName, /Aktive Poolmitglieder<\/span><strong>2<\/strong>/);
  const foundByEmail = await admin("/dispo?suche=ABEND%40example.test");
  assert.match(foundByEmail, /id="person-2"/);
  assert.doesNotMatch(foundByEmail, /id="person-3"/);
  assert.match(await admin("/dispo?status=pending"), /id="person-4"/);
  const noMatch = await admin("/dispo?suche=abend&status=pending");
  assert.match(noMatch, /Keine Personen passen zu den Filtern/);
  assert.match(noMatch, /href="\/dispo#personal">Filter zurücksetzen/);
  assert.doesNotMatch(noMatch, /id="person-2"/);
  assert.match(await admin("/dispo/einsatz", { title: "Stadtfest West", location: "Musterhalle", reference: "Desk DEMO-1",
    instructions: "Treffpunkt Tor 4" }, 422, "https://not-crew.example.test"), /Ursprung/);
  const eventForm = /<form[^>]+action="\/dispo\/einsatz"[^>]*>[\s\S]*?<\/form>/.exec(await admin("/dispo"))?.[0] ?? "";
  const creationRequest = eventForm.match(/name="creationRequest" value="([^"]+)"/)?.[1];
  const eventContext = eventForm.match(/name="formContext" value="([a-f0-9]+)"/)?.[1];
  assert.ok(creationRequest && eventContext);
  await admin("/dispo/einsatz", { title: "Stadtfest West", location: "Musterhalle", reference: "Desk DEMO-1",
    instructions: "Treffpunkt Tor 4", creationRequest, formContext: eventContext }, 303);

  async function addShift(title: string, pay: string, day: number, start: string, end: string, fields: FormFields = {}) {
    const form = /<form[^>]+action="\/dispo\/schicht"[^>]*>[\s\S]*?<\/form>/.exec(await admin("/dispo"))?.[0] ?? "";
    const shiftAttempt = /name="shiftAttempt" value="([^"]+)"/.exec(form)?.[1];
    const formContext = /name="formContext" value="([a-f0-9]+)"/.exec(form)?.[1];
    assert.ok(shiftAttempt && formContext);
    await admin("/dispo/schicht", { title, pay, event: 1, slots: 1, shiftAttempt, formContext,
      starts: `${future(day)}T${start}`, ends: `${future(day)}T${end}`, ...fields }, 303);
  }
  await addShift("Aufbau", "80", 7, "14:00", "18:00", {
    apply: "Staplerschein", assign: "Sicherheitsfreigabe", questions: "An welchem Eingang wartest du?\nWann bist du vor Ort?",
  });
  await addShift("Abbau", "45", 7, "18:00", "20:00");
  await addShift("Einlass", "25", 7, "15:00", "17:00");
  assert.doesNotMatch(await mira("/"), /Aufbau/);
  const draftBefore = (await db.query("SELECT visibility,placement_revision FROM shifts WHERE id=1")).rows;
  const questionsBefore = (await db.query("SELECT questions FROM shifts ORDER BY id")).rows;
  const draftPage = await admin("/dispo");
  assert.match(draftPage, /<summary>Pflichtfragen<\/summary><ol><li>An welchem Eingang wartest du\?<\/li><li>Wann bist du vor Ort\?<\/li><\/ol>/);
  assert.equal(draftPage.match(/<summary>Pflichtfragen<\/summary>/g)?.length, 1);
  assert.deepEqual((await db.query("SELECT visibility,placement_revision FROM shifts WHERE id=1")).rows, draftBefore);
  assert.deepEqual((await db.query("SELECT questions FROM shifts ORDER BY id")).rows, questionsBefore);
  assert.equal((await db.query("SELECT * FROM responses")).rowCount, 0);
  const missingAudience = await admin("/dispo/sichtbarkeit", { shift: 1, audience: "", revision: 1, formContext: profileFormContext(draftPage) }, 422);
  assert.match(missingAudience, /aria-invalid="true"[^>]*name="audience"/);
  assert.match(missingAudience, /Wähle aus, wer die Schicht sehen soll/);
  await admin("/dispo/sichtbarkeit", { shift: 1, visibility: "pool" }, 422);
  await mira("/dispo/sichtbarkeit", { shift: 1, audience: "pool" }, 404);
  await mira("/dispo/sichtbarkeit", { shift: 1, publishAudience: "pool" }, 404);
  const previewDraft = async (shift: number, audience: string) => admin("/dispo/sichtbarkeit", {
    shift, audience, revision: 1, formContext: profileFormContext(await admin("/dispo")),
  }, 200);
  const preview = await previewDraft(1, "pool");
  assert.match(preview, /„Aufbau“ im Einsatz „Stadtfest West“/);
  assert.match(preview, /für den aktiven Pool sichtbar/);
  assert.match(preview, /name="publishAudience" value="pool"/);
  const oldPool = { shift: 1, publishAudience: "pool", revision: 1, formContext: profileFormContext(preview) };
  const invitationPreview = await previewDraft(2, "invite");
  assert.match(invitationPreview, /erst für einzeln eingeladene Personen sichtbar/);
  const oldInvite = { shift: 2, publishAudience: "invite", revision: 1, formContext: profileFormContext(invitationPreview) };
  const inviteBefore = (await db.query("SELECT visibility,placement_revision FROM shifts WHERE id=2")).rows;
  const staleConfirmation = await secondDispo("/dispo/sichtbarkeit", oldPool, 422);
  assert.match(staleConfirmation, /href="#shift-1"[^>]*>Zur Schicht mit der Fehlermeldung/);
  assert.match(staleConfirmation, /Bestätigung gehört zu einer früheren Sitzung/);
  await secondDispo("/dispo/sichtbarkeit", oldInvite, 422);
  await admin("/dispo/sichtbarkeit", { shift: 2, publishAudience: "invite" }, 422);
  await admin("/abmelden", { formContext: profileFormContext(await admin("/dispo")) }, 303);
  await admin("/anmelden", { email: "dispo@example.test", password }, 303);
  await admin("/dispo/sichtbarkeit", oldPool, 422);
  assert.doesNotMatch(await mira("/"), /Aufbau/);
  assert.deepEqual((await db.query("SELECT visibility,placement_revision FROM shifts WHERE id=1")).rows, draftBefore);
  assert.deepEqual((await db.query("SELECT visibility,placement_revision FROM shifts WHERE id=2")).rows, inviteBefore);
  const currentPreview = await previewDraft(1, "pool");
  const currentPool = { ...oldPool, formContext: profileFormContext(currentPreview) };
  await admin("/dispo/sichtbarkeit", currentPool, 303);
  await admin("/dispo/sichtbarkeit", currentPool, 422);
  const currentInvite = await previewDraft(2, "invite");
  await admin("/dispo/sichtbarkeit", { ...oldInvite, formContext: profileFormContext(currentInvite) }, 303);
  assert.match(await admin("/dispo?suche=nicht-vorhanden"), /<option value="2">Mira &lt;Nord&gt; · mira=abend@example\.test<\/option>/);
  const currentThird = await previewDraft(3, "pool");
  await admin("/dispo/sichtbarkeit", { shift: 3, publishAudience: "pool", revision: 1, formContext: profileFormContext(currentThird) }, 303);
  assert.doesNotMatch(await pending("/"), /Stadtfest West/);
  await pending("/schichten/1", undefined, 404);
  await leni("/schichten/2", undefined, 404);
  await interest(leni, 2, 422);
  assert.doesNotMatch(await mira("/"), /Treffpunkt Tor 4/);
  assert.match(await mira("/"), /Vor der Bewerbung fehlen geprüfte Nachweise: staplerschein/);
  assert.doesNotMatch(await mira("/"), /Vor der Bewerbung fehlen geprüfte Nachweise: sicherheitsfreigabe/);
  const invitationForm = /<dialog id="invite-2"[^>]*>.*?<form action="\/dispo\/einladen"[^>]*>(.*?)<\/form>/s.exec(await admin("/dispo"));
  assert.ok(invitationForm);
  const invitationRevision = Number(/name="revision" value="(\d+)"/.exec(invitationForm[1])?.[1]);
  await admin("/dispo/einladen", { shift: 2, person: 2, revision: invitationRevision, formContext: profileFormContext(invitationForm[1]) }, 303);
  assert.match(await mira("/schichten/2"), /Abbau/);
  const requirements = await mira("/schichten/1");
  assert.match(requirements, /Vor der Bewerbung erforderlich<\/h2><p>staplerschein<\/p>/);
  assert.match(requirements, /Vor der Einteilung erforderlich<\/h2><p>sicherheitsfreigabe<\/p>/);
  assert.equal(requirements.match(/staplerschein/g)?.length, 1);
  assert.equal(requirements.match(/sicherheitsfreigabe/g)?.length, 1);
  assert.doesNotMatch(requirements, /Interesse melden/);
  assert.match(await interest(mira, 1, 422, ["Tor 4"]), /fehlen geprüfte Qualifikationen/);
  const proof = new FormData();
  const formContext = profileFormContext(await mira("/"));
  proof.set("formContext", formContext);
  proof.set("name", "Staplerschein");
  proof.set("evidence", new Blob(["%PDF-1.7 Testnachweis"], { type: "application/pdf" }), "muster.pdf");
  await mira("/qualifikation", proof, 303);
  assert.match(await mira("/nachweis/1"), /PDF/);
  assert.match(await admin("/nachweis/1"), /PDF/);
  await leni("/nachweis/1", undefined, 404);
  assert.match(await admin("/dispo?profil=2"), /href="\/nachweis\/1\/pruefung\/1"/);
  assert.equal(await admin("/nachweis/1/pruefung/1"), "%PDF-1.7 Testnachweis");
  proof.set("qualification", "1");
  proof.set("revision", "1");
  proof.set("confirmReplacement", "yes");
  proof.set("validUntil", future(20));
  proof.set("evidence", new Blob(["%PDF-1.7 Neuer Testnachweis"], { type: "application/pdf" }), "neu.pdf");
  await mira("/qualifikation", proof, 303);
  const beforeReview = (await db.query("SELECT * FROM qualifications WHERE id=1")).rows;
  assert.match(await admin("/nachweis/1/pruefung/1", undefined, 409), /\/dispo\?profil=2&amp;nachweis=1#nachweis-1/);
  const currentReview = await admin("/dispo?profil=2&nachweis=1");
  assert.match(currentReview, /id="person-2"[^>]*><details open=""/);
  assert.match(currentReview, /data-entry-focus="true"><strong>staplerschein<\/strong>[\s\S]*?href="\/nachweis\/1\/pruefung\/2"/);
  assert.equal(await admin("/nachweis/1/pruefung/1", undefined, 409, origin, true), "");
  assert.equal(await admin("/nachweis/1/pruefung/2"), "%PDF-1.7 Neuer Testnachweis");
  assert.equal(await mira("/nachweis/1"), "%PDF-1.7 Neuer Testnachweis");
  assert.equal(await mira("/nachweis/1/pruefung/2", undefined, 404), await mira("/nachweis/999/pruefung/2", undefined, 404));
  await leni("/nachweis/1/pruefung/2", undefined, 404);
  await client()("/nachweis/1/pruefung/2", undefined, 404);
  const qualificationContext = profileFormContext(await admin("/dispo"));
  await admin("/dispo/nachweis", { qualification: 1, revision: 1, formContext: qualificationContext }, 422);
  assert.deepEqual((await db.query("SELECT * FROM qualifications WHERE id=1")).rows, beforeReview);
  await admin("/dispo/nachweis", { qualification: 1, revision: 2, formContext: qualificationContext }, 303);
  assert.doesNotMatch(await mira("/"), /Vor der Bewerbung fehlen geprüfte Nachweise: staplerschein/);
  const readyToApply = await mira("/schichten/1");
  assert.doesNotMatch(readyToApply, /Vor der Bewerbung erforderlich|staplerschein/);
  assert.match(readyToApply, /Vor der Einteilung erforderlich<\/h2><p>sicherheitsfreigabe<\/p>/);
  assert.match(readyToApply, /Interesse melden/);
  await admin("/nachweis/1/pruefung/2", undefined, 409);
  assert.equal(await admin("/nachweis/1/pruefung/4", undefined, 404),
    await admin("/nachweis/999/pruefung/1", undefined, 404));
  assert.equal(await admin("/nachweis/1/pruefung/3"), "%PDF-1.7 Neuer Testnachweis");
  assert.match(await interest(mira, 1, 422), /beantworte alle Fragen/);
  const invalidAnswers = await interest(mira, 1, 422, ["Beispiel Tor 4", " "]);
  assert.match(invalidAnswers, /beantworte alle Fragen/);
  assert.match(invalidAnswers, /<textarea[^>]*>Beispiel Tor 4<\/textarea>/);
  const firstAnswer = "Tor 4\nBei der fiktiven Annahme warten";
  await interest(mira, 1, 303, [firstAnswer, "13:30"]);
  const currentAnswers = () => db.query("SELECT answers,revision FROM responses WHERE shift=1 AND person=2").then(result => result.rows[0]);
  const beforeRead = await currentAnswers();
  assert.match(await mira("/"), /Meine Rückmeldungen[\s\S]+<a href="\/schichten\/1">Schicht ansehen<\/a>/);
  assert.match(await mira("/schichten/1"), /Meine Antworten[\s\S]+<dt>An welchem Eingang wartest du\?<\/dt><dd class="preserve">Tor 4\nBei der fiktiven Annahme warten<\/dd>[\s\S]+<dd class="preserve">13:30<\/dd>/);
  assert.deepEqual(await currentAnswers(), beforeRead);
  assert.doesNotMatch(await leni("/schichten/1"), /Meine Antworten|Bei der fiktiven Annahme warten/);
  assert.doesNotMatch(await pending("/schichten/1", undefined, 404), /Bei der fiktiven Annahme warten/);
  assert.match(await admin("/dispo"), /An welchem Eingang wartest du\?[\s\S]+Tor 4/);
  assert.match(await mira("/"), /sicherheitsfreigabe prüfen lassen/);
  const placementContext = profileFormContext(await admin("/dispo"));
  assert.match(await admin("/dispo/einteilen", { shift: 1, placementRevision: await currentPlacementRevision(db, 1), person: 2, revision: 1, formContext: placementContext }, 422), /Fehlende geprüfte Qualifikationen/);
  await mira("/qualifikation", { name: "Sicherheitsfreigabe", validUntil: future(1), formContext }, 303);
  await admin("/dispo/nachweis", { qualification: 2, revision: 1, formContext: qualificationContext }, 303);
  await admin("/dispo/einteilen", { shift: 1, placementRevision: await currentPlacementRevision(db, 1), person: 2, revision: 1, formContext: placementContext }, 422);
  const replacement = await mira("/?nachweis=2");
  assert.match(replacement, /name="revision" value="2"/);
  await mira("/qualifikation", { validUntil: future(8), formContext, qualification: 2, revision: 2, confirmReplacement: "yes" }, 303);
  await admin("/dispo/einteilen", { shift: 1, placementRevision: await currentPlacementRevision(db, 1), person: 2, revision: 1, formContext: placementContext }, 422);
  await admin("/dispo/nachweis", { qualification: 2, revision: 1, formContext: qualificationContext }, 422);
  await admin("/dispo/nachweis", { qualification: 2, revision: 3, formContext: qualificationContext }, 303);
  await mira("/absagen", { shift: 1, status: "interested", revision: 1, formContext }, 303);
  assert.doesNotMatch(await mira("/schichten/1"), /Meine Antworten|Bei der fiktiven Annahme warten/);
  await interest(mira, 1, 303, ["Tor 6", "13:30"], 1);
  assert.match(await admin("/dispo/einteilen", { shift: 1, placementRevision: await currentPlacementRevision(db, 1), person: 2, revision: 1, formContext: placementContext }, 422), /Bewerbung hat sich geändert/);
  assert.match(await mira("/"), /Erwartete Vergütung<\/span><strong>0,00\s€/);
  assert.match(await admin("/dispo"), /An welchem Eingang wartest du\?[\s\S]+Tor 6/);
  await admin("/dispo/einteilen", { shift: 1, placementRevision: await currentPlacementRevision(db, 1), person: 2, revision: 2, formContext: placementContext }, 303);
  await admin("/dispo/einteilen", { shift: 1, placementRevision: await currentPlacementRevision(db, 1), person: 2, revision: 2, formContext: placementContext }, 303);
  assert.match(await mira("/"), /Erwartete Vergütung<\/span><strong>80,00\s€/);
  assert.match(await mira("/"), /Treffpunkt Tor 4/);
  assert.match(await mira("/"), /Meine Rückmeldungen[\s\S]+<a href="\/schichten\/1">Schicht ansehen<\/a>/);
  assert.match(await mira("/schichten/1"), /Meine Antworten[\s\S]+Tor 6[\s\S]+13:30/);
  const invitation = /name="invitation" value="([^"]+)"/.exec(await mira("/schichten/2"))?.[1];
  assert.ok(invitation);
  await interest(mira, 2, 303, [], 0, invitation);
  assert.doesNotMatch(await mira("/schichten/2"), /Meine Antworten/);
  assert.match(await mira("/"), /Erwartete Vergütung<\/span><strong>80,00\s€/);
  await admin("/dispo/einteilen", { shift: 2, placementRevision: await currentPlacementRevision(db, 2), person: 2, revision: 1, formContext: placementContext }, 303);
  assert.match(await mira("/"), /Erwartete Vergütung<\/span><strong>125,00\s€/);

  await interest(mira, 3, 303);
  assert.match(await admin("/dispo/einteilen", { shift: 3, placementRevision: await currentPlacementRevision(db, 3), person: 2, revision: 1, formContext: placementContext }, 422), /zeitgleich/);
  assert.match(await mira("/absagen", { shift: 1, status: "interested", revision: 2, formContext }, 422), /Rückmeldung hat sich geändert/);
  assert.match(await mira("/absagen", { shift: 1, status: "assigned", revision: 1, formContext }, 422), /Rückmeldung hat sich geändert/);
  assert.match(await mira("/"), /Erwartete Vergütung<\/span><strong>125,00\s€/);
  await mira("/absagen", { shift: 1, status: "assigned", revision: 2, formContext }, 303);
  await mira("/absagen", { shift: 1, status: "assigned", revision: 2, formContext }, 303);
  assert.match(await mira("/"), /Erwartete Vergütung<\/span><strong>45,00\s€/);
  assert.match(await admin("/dispo"), /0 von 1 Plätzen besetzt/);
  await interest(leni, 3, 303);
  const secondPlacementContext = profileFormContext(await secondDispo("/dispo"));
  const placementRevision = async () => (await db.query("SELECT placement_revision FROM shifts WHERE id=3")).rows[0].placement_revision;
  const beforeLastPlace = await placementRevision();
  const outcomes = await Promise.allSettled([
    admin("/dispo/einteilen", { shift: 3, placementRevision: beforeLastPlace, person: 2, revision: 1, formContext: placementContext }, 303),
    secondDispo("/dispo/einteilen", { shift: 3, placementRevision: beforeLastPlace, person: 3, revision: 1, formContext: secondPlacementContext }, 303),
  ]);
  assert.equal(outcomes.filter(outcome => outcome.status === "fulfilled").length, 1);
  const rejected = outcomes.find(outcome => outcome.status === "rejected");
  assert.ok(rejected);
  assert.match(rejected.reason.message, /Die Besetzung hat sich geändert/);
  assert.equal(await placementRevision(), beforeLastPlace + 1);
  const finalReplies = (await db.query("SELECT status,revision FROM responses WHERE shift=3 ORDER BY status")).rows;
  assert.deepEqual(finalReplies, [{ status: "assigned", revision: 1 }, { status: "interested", revision: 1 }]);
  await addShift("Parallele Probe A", "60", 8, "14:00", "18:00");
  await addShift("Parallele Probe B", "60", 8, "15:00", "18:00");
  for (const shift of [4, 5]) {
    const preview = await previewDraft(shift, "pool");
    await admin("/dispo/sichtbarkeit", { shift, publishAudience: "pool", revision: 1, formContext: profileFormContext(preview) }, 303);
    await interest(mira, shift, 303);
  }
  const overlap = await Promise.allSettled([4, 5].map(async shift => admin("/dispo/einteilen", { shift, placementRevision: await currentPlacementRevision(db, shift), person: 2, revision: 1, formContext: placementContext }, 303)));
  assert.equal(overlap.filter(outcome => outcome.status === "fulfilled").length, 1);
  const conflicting = overlap.find(outcome => outcome.status === "rejected");
  assert.ok(conflicting);
  assert.match(conflicting.reason.message, /zeitgleich/);
  await mira("/abmelden", { formContext: profileFormContext(await mira("/")) }, 303);
  await mira("/nachweis/1", undefined, 404);
  for (let count = 0; count < 9; count += 1) {
    await mira("/anmelden", { email: "mira=abend@example.test", password }, 303);
    await mira("/abmelden", { formContext: profileFormContext(await mira("/")) }, 303);
  }
});

test("Ein bis zum Schichttag gültiger Nachweis reicht bis zum exklusiven Ende um Mitternacht", async t => {
  const database = await createHttpTest(t);
  const db = database.pool;
  await seedPerson(db, "mira@example.test", "Mira Nord", "synthetic-midnight-password");
  await db.query("INSERT INTO qualifications (id,person,name,valid_until,verified) VALUES (1,1,'aufbau','2030-01-02',1)");
  const requirements = JSON.stringify([{ name: "aufbau", timing: "apply" }]);
  const atMidnight: Shift = {
    id: 1, event: 1, title: "Aufbau", starts: "2030-01-02T21:00:00.000Z", ends: "2030-01-02T23:00:00.000Z",
    slots: 1, cents: 8000, requirements, questions: "[]", visibility: "pool", cancelled_at: null,
    placement_revision: 1, anonymous_assigned: 0, event_title: "Stadtfest", location: "Musterhalle", instructions: "", filled: 0,
  };
  const afterMidnight = { ...atMidnight, ends: "2030-01-02T23:01:00.000Z" };
  assert.deepEqual(await missingQualifications(db, atMidnight, 1, "assign", "Europe/Berlin"), []);
  assert.deepEqual(await missingQualifications(db, afterMidnight, 1, "assign", "Europe/Berlin"), ["aufbau"]);
  await db.query("INSERT INTO events (id,title,location) VALUES (1,'Stadtfest','Musterhalle')");
  for (const [shiftId, title, end, filled] of [[1, "Ende um Mitternacht", "2099-01-02T23:00:00.000Z", 0],
    [2, "Ende nach Mitternacht", "2099-01-02T23:01:00.000Z", 1]]) {
    await db.query(`INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility,anonymous_assigned)
      VALUES ($1,1,$2,'2099-01-02T21:00:00.000Z',$3,1,8000,$4,'[]','pool',$5)`, [shiftId, title, end, requirements, filled]);
  }
  await db.query("UPDATE qualifications SET valid_until='2099-01-02' WHERE id=1");
  const origin = await database.start();
  const login = await fetch(origin + "/anmelden", { method: "POST", headers: { Origin: origin }, redirect: "manual", proxy: false,
    body: encodeForm({ email: "mira@example.test", password: "synthetic-midnight-password" }) });
  assert.equal(login.status, 303);
  const cookie = login.headers.getSetCookie()[0].split(";")[0];
  const portal = await (await fetch(origin, { headers: { Cookie: cookie }, proxy: false })).text();
  const hint = "Vor der Bewerbung fehlen geprüfte Nachweise: aufbau";
  assert.doesNotMatch(portal.split("Ende nach Mitternacht")[0], new RegExp(hint));
  assert.match(portal, /Ende nach Mitternacht[\s\S]*Vor der Bewerbung fehlen geprüfte Nachweise: aufbau[\s\S]*Für die Nachbesetzung vormerken/);
  const posting = await fetch(origin + "/interesse", { method: "POST", headers: { Origin: origin, Cookie: cookie }, redirect: "manual", proxy: false,
    body: encodeForm({ shift: 2, formContext: profileFormContext(portal), replyRevision: 0 }) });
  assert.equal(posting.status, 422);
  assert.match(await posting.text(), /Für diese Bewerbung fehlen geprüfte Qualifikationen/);
});
