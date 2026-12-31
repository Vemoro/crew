import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { migrate } from '../src/server/schema';
import { createTestDatabase, encodeForm, profileFormContext, seedPerson, startDynamicTestServer, stopTestServer, type FormFields } from './runtime';

test('Crew-Links brauchen eigene Freigabe und bleiben nach Schließung dauerhaft geschlossen', async t => {
  const { pool, url, close } = await createTestDatabase();
  let running: Awaited<ReturnType<typeof startDynamicTestServer>> | undefined;
  t.after(async () => { try { await stopTestServer(running?.app); } finally { await close(); } });
  const password = 'synthetic-open-advertisement-password';
  const worker = await seedPerson(pool, 'mira@example.test', 'Mira Privatprofil', password);
  const applicant = await seedPerson(pool, 'kim@example.test', 'Kim Beispiel', password);
  await seedPerson(pool, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
  await seedPerson(pool, 'dispo-alt@example.test', 'Dispo Alternate', password, 'admin');
  const shift = '/dispo/anzeigenentwurf/11';
  await pool.query(`DROP TABLE public_advertisements;
    DROP INDEX advertisement_approval_identity;
    ALTER TABLE shifts DROP COLUMN calendar_uid, DROP COLUMN calendar_updated_at; DELETE FROM crew_schema WHERE version>=20;
    INSERT INTO events (id,title,location,instructions,reference)
      VALUES (10,'Internes Stadtfest','Interner Ort','Interner Treffpunkt','Interne Kennung');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
      VALUES (11,10,'Interne Aufgabe','2099-01-03T11:00:00.000Z','2099-01-03T13:00:00.000Z',1,8000,'[]','["Interne Frage"]','pool'),
        (12,10,'Getrennte Poolschicht','2099-01-04T11:00:00.000Z','2099-01-04T13:00:00.000Z',1,8000,'[]','[]','pool');
    INSERT INTO advertisement_drafts (shift,title,work,requirements,location,compensation)
      VALUES (11,'Aufbauhilfe','Öffentliche Aufgabe','Öffentliche Voraussetzung','Köln','18 EUR je Stunde');
    INSERT INTO advertisement_approvals (attempt,shift,channel,channel_key,snapshot,snapshot_hash)
      SELECT id::uuid,11,channel,lower(channel),
        '{"title":"Altfreigabe","work":"Öffentlicher Alttext","requirements":"","location":"Köln",
          "compensation":"18 EUR je Stunde","starts":"2099-01-03T11:00:00.000Z","ends":"2099-01-03T13:00:00.000Z",
          "available":1,"timezone":"Europe/Berlin"}'::jsonb,'synthetic-old-hash'
      FROM (VALUES ('10000000-0000-4000-8000-000000000001','Alt Nord'),
                   ('10000000-0000-4000-8000-000000000002','Alt Süd')) AS old(id,channel)`);
  const old = (await pool.query('SELECT * FROM advertisement_approvals ORDER BY id')).rows;
  await Promise.all([migrate(pool), migrate(pool)]);
  assert.deepEqual((await pool.query('SELECT * FROM advertisement_approvals ORDER BY id')).rows, old);
  assert.equal((await pool.query('SELECT * FROM public_advertisements')).rowCount, 0);
  running = await startDynamicTestServer(url);

  async function visit(path: string, expected: number, cookie = '', data?: FormFields, method = data ? 'POST' : 'GET') {
    const origin = running!.origin;
    const response = await fetch(origin + path, { method, redirect: 'manual', proxy: false,
      headers: { Origin: origin, Cookie: cookie }, body: data && encodeForm(data) });
    const body = await response.text();
    assert.equal(response.status, expected, `${method} ${path}: ${body.slice(0, 1000)}`);
    return { body, headers: response.headers, cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  const login = async (email: string) => (await visit('/anmelden', 303, '', { email, password })).cookie!;
  const admin = await login('dispo@example.test');
  const other = await login('dispo-alt@example.test');
  const staff = await login('mira@example.test');
  const applicantCookie = await login('kim@example.test');
  const context = profileFormContext((await visit(shift, 200, admin)).body);
  async function approve(channel: string, target = shift) {
    const preview = await visit(target, 200, admin, { formContext: context, advertisementAction: 'review', channel });
    const proof = /name="approvalProof" value="([^"]+)"/.exec(preview.body)?.[1];
    assert.ok(proof);
    await visit(target, 303, admin, { formContext: context, advertisementAction: 'approve', channel, approvalProof: proof });
    return proof.split('.')[0];
  }
  const links = async () => (await pool.query<{ id: number; reference: string; closure: string | null }>(
    'SELECT id,reference,closure FROM public_advertisements ORDER BY id')).rows;
  const linkPath = (row: Awaited<ReturnType<typeof links>>[number]) => '/anzeigen/' + row.reference;
  function interestForm(body: string, action: string) {
    const form = body.split(`<form action="${action}"`)[1]?.split('</form>')[0];
    assert.ok(form, action);
    const shiftId = /name="shift" value="([0-9]+)"/.exec(form)?.[1];
    assert.equal(shiftId, '11');
    const revision = /name="replyRevision" value="([0-9]+)"/.exec(form)?.[1];
    assert.ok(revision);
    return { shift: shiftId, formContext: profileFormContext(form), replyRevision: revision, answer: 'Fiktive Antwort' };
  }
  await visit('/anzeigen/' + old[0].attempt, 404);
  await visit('/anzeigen/' + old[1].attempt, 404);
  await visit('/anzeigen/11', 404);

  const north = await approve('Fiktiver Kanal Nord');
  const publish = { formContext: context, advertisementAction: 'publish-public-link', approval: north,
    previousLink: 0, previousLinkActive: 'false' };
  await visit(shift, 422, '', publish);
  await visit(shift, 404, staff, publish);
  await visit(shift, 422, other, publish);
  await visit(shift, 303, admin, publish);
  await visit(shift, 422, admin, publish);
  const [first] = await links();
  const active = await visit(linkPath(first), 200);
  const protectedShift = await visit('/schichten/12', 303);
  assert.equal(protectedShift.headers.get('Location'), '/anmelden?schicht=12');
  assert.doesNotMatch(protectedShift.body, /Getrennte Poolschicht/);
  assert.match((await visit('/schichten/12', 200, staff)).body, /Getrennte Poolschicht/);
  assert.match(active.body, /Aufbauhilfe.*Öffentliche Aufgabe.*Öffentliche Voraussetzung.*18 EUR je Stunde/s);
  assert.doesNotMatch(active.body, /Interner|Interne |Fiktiver Kanal|Mira Privatprofil|Getrennte Poolschicht|\/schichten\//);
  assert.equal((await visit(linkPath(first), 200, staff)).body, active.body);
  assert.equal((await visit(linkPath(first), 200, '', undefined, 'HEAD')).body, '');
  assert.equal(active.headers.get('Cache-Control'), 'no-store');
  assert.equal(active.headers.get('Referrer-Policy'), 'no-referrer');
  assert.equal(active.headers.get('X-Robots-Tag'), 'noindex, nofollow');
  await visit(linkPath(first), 405, staff, { shift: 11 });
  assert.equal((await pool.query('SELECT * FROM responses')).rowCount, 0);
  const firstApplication = `${linkPath(first)}/bewerben`;
  const earlierForm = interestForm((await visit(firstApplication, 200, applicantCookie)).body, firstApplication);
  const correction = await visit(firstApplication, 422, applicantCookie, { ...earlierForm, answer: '' });
  assert.match(correction.body, /Bitte beantworte alle Fragen/);
  const correctionForm = interestForm(correction.body, firstApplication);
  assert.equal(correctionForm.formContext, earlierForm.formContext);

  const draft = { formContext: context, revision: 1, title: 'Neuer Entwurf', work: 'Neue Aufgabe', location: 'Köln', compensation: '18 EUR je Stunde' };
  await visit(shift, 303, admin, draft);
  assert.doesNotMatch((await visit(linkPath(first), 200)).body, /Neue Aufgabe/);
  const replacement = await approve('Fiktiver Kanal Nord');
  await visit(shift, 303, admin, { ...publish, approval: replacement, previousLink: first.id, previousLinkActive: 'true' });
  const [, replaced] = await links();
  await visit(linkPath(first), 410);
  const expiredCorrection = await visit(firstApplication, 422, applicantCookie, correctionForm);
  assert.match(expiredCorrection.body, /Anzeige oder die ausgeschriebene Schicht ist nicht verfügbar/);
  assert.equal((await pool.query('SELECT * FROM responses')).rowCount, 0);
  assert.match((await visit(linkPath(replaced), 200)).body, /Neue Aufgabe/);
  const next = await approve('Fiktiver Kanal Nord');
  const replaceCurrent = { ...publish, approval: next, previousLink: replaced.id, previousLinkActive: 'true' };
  const withdraw = { formContext: context, advertisementAction: 'withdraw-public-link', entry: first.id };
  await visit(shift, 422, admin, withdraw);
  const activeWithdrawal = { ...withdraw, entry: replaced.id };
  await visit(shift, 422, '', activeWithdrawal);
  await visit(shift, 404, staff, activeWithdrawal);
  await visit(shift, 422, other, activeWithdrawal);
  await visit(linkPath(replaced), 200);
  const otherContext = profileFormContext((await visit(shift, 200, other)).body);
  await visit(shift, 303, other, { ...withdraw, formContext: otherContext, entry: replaced.id });
  await visit(linkPath(replaced), 410);
  await visit(shift, 422, admin, replaceCurrent);
  await visit(shift, 303, admin, { ...replaceCurrent, previousLinkActive: 'false' });
  const [,, filled] = await links();
  const filledApplication = `${linkPath(filled)}/bewerben`;
  const prePlacementForm = interestForm((await visit(filledApplication, 200, applicantCookie)).body, filledApplication);
  await pool.query(`INSERT INTO responses (shift,person,status,answers) VALUES (11,$1,'interested','[]')`, [worker.id]);
  const placement = { formContext: profileFormContext((await visit('/dispo', 200, admin)).body), shift: 11, person: worker.id, revision: 1, placementRevision: 1 };
  await visit('/dispo/einteilen', 303, admin, placement);
  await visit('/dispo/platz-freigeben', 303, admin, placement);
  // There has been no public request between the last assignment and the release.
  await stopTestServer(running.app);
  running = await startDynamicTestServer(url);
  const closed = await visit(linkPath(filled), 410);
  assert.match(closed.body, /Anzeige geschlossen/);
  assert.doesNotMatch(closed.body, /Neue Aufgabe|Internes Stadtfest/);
  assert.deepEqual((await links()).map(row => row.closure), ['replaced','withdrawn','filled']);
  const applicantResponses = async () => (await pool.query('SELECT status,answers FROM responses WHERE person=$1', [applicant.id])).rows;
  const expiredPlacement = await visit(filledApplication, 422, applicantCookie, prePlacementForm);
  assert.match(expiredPlacement.body, /Anzeige oder die ausgeschriebene Schicht ist nicht verfügbar/);
  assert.deepEqual(await applicantResponses(), []);
  const poolForm = interestForm((await visit('/schichten/11', 200, applicantCookie)).body, '/interesse');
  await visit('/interesse', 303, applicantCookie, poolForm);
  assert.deepEqual(await applicantResponses(), [{ status: 'interested', answers: '["Fiktive Antwort"]' }]);
  await visit(shift, 303, admin, { ...publish, approval: next, previousLink: filled.id });
  const [,,, cancelled] = await links();
  await visit('/dispo/schicht-zuruecknehmen', 303, admin, { ...placement, revision: 3 });
  await visit(linkPath(cancelled), 410);
  assert.equal((await links())[3].closure, 'cancelled');
  // Reset the isolated fixture to exercise the start and expiry checks separately.
  await pool.query('UPDATE shifts SET cancelled_at=NULL WHERE id=11');
  await visit(linkPath(cancelled), 410);
  await visit(shift, 303, admin, { ...publish, approval: next, previousLink: cancelled.id });
  const [,,,, expired] = await links();
  await pool.query(`UPDATE shifts SET starts='2000-01-03T11:00:00.000Z' WHERE id=11`);
  await visit(linkPath(expired), 410);
  await pool.query(`UPDATE shifts SET starts='2099-01-03T11:00:00.000Z' WHERE id=11;
    UPDATE public_advertisements SET expires_at=clock_timestamp() WHERE closed_at IS NULL`);
  await visit(linkPath(expired), 410);
  await visit('/anzeigen/' + randomUUID(), 404);
  await visit(`/anzeigen/${randomUUID()}/bewerben`, 404, applicantCookie);

  await pool.query(`INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility,anonymous_assigned)
      VALUES (13,10,'Entwurfsrolle','2099-01-03T11:00:00.000Z','2099-01-03T13:00:00.000Z',2,8000,'[]','[]','draft',1);
    INSERT INTO advertisement_drafts(shift,title,work,requirements,location,compensation)
      VALUES (13,'Angebot beim Stadtfest','Aufbau','','Musterstadt','80 EUR')`);
  const draftPath = '/dispo/anzeigenentwurf/13';
  const draftApproval = await approve('Fiktiver Kanal West', draftPath);
  await visit(draftPath, 303, admin, { ...publish, approval: draftApproval });
  const draftLink = (await links()).at(-1)!;
  const edit = { formContext: context, shift: 13, title: 'Entwurfsrolle', starts: '2099-01-03T10:00', ends: '2099-01-03T14:00', slots: 2, pay: '80' };
  await visit('/dispo/schicht-bearbeiten', 303, admin, { ...edit, revision: 1 });
  const storedEnd = async () => (await pool.query('SELECT expires_at FROM public_advertisements WHERE id=$1', [draftLink.id])).rows[0].expires_at.toISOString();
  assert.equal(await storedEnd(), '2099-01-03T09:00:00.000Z');
  await visit('/dispo/schicht-bearbeiten', 303, admin, { ...edit, revision: 2, starts: '2099-01-03T12:00', slots: 1 });
  assert.equal(await storedEnd(), '2099-01-03T09:00:00.000Z');
  await visit('/dispo/schicht-bearbeiten', 303, admin, { ...edit, revision: 3, slots: 2 });
  await visit(linkPath(draftLink), 410);
  await pool.query(`INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility,anonymous_assigned)
      VALUES (14,10,'Planung mit Altbelegung','2099-01-03T11:00:00.000Z','2099-01-03T13:00:00.000Z',3,8000,'[]','[]','pool',1);
    INSERT INTO advertisement_drafts(shift,title,work,requirements,location,compensation)
      VALUES (14,'Aufbau beim Stadtfest','Aufbau','','Musterstadt','80 EUR')`);
  const capacityPath = '/dispo/anzeigenentwurf/14';
  const capacityApproval = await approve('Fiktiver Kanal West', capacityPath);
  await visit(capacityPath, 303, admin, { ...publish, approval: capacityApproval });
  const capacityLink = (await links()).at(-1)!;
  const correct = (revision: number, slots: number, expected = 303) =>
    visit('/dispo/platzanzahl', expected, admin, { formContext: context, shift: 14, revision, slots });
  const initialCapacityPage = await visit(linkPath(capacityLink), 200);
  await correct(1, 2);
  await correct(1, 1, 422);
  assert.equal((await visit(linkPath(capacityLink), 200)).body, initialCapacityPage.body);
  await pool.query(`ALTER TABLE public_advertisements ADD CONSTRAINT synthetic_closure_failure
    CHECK (closure IS DISTINCT FROM 'filled') NOT VALID`);
  try {
    await correct(2, 1, 500);
    const afterFailure = (await pool.query('SELECT slots,placement_revision FROM shifts WHERE id=14')).rows[0];
    assert.deepEqual(afterFailure, { slots: 2, placement_revision: 2 });
    assert.equal((await links()).at(-1)?.closure, null);
    assert.equal((await visit(linkPath(capacityLink), 200)).body, initialCapacityPage.body);
  } finally {
    await pool.query('ALTER TABLE public_advertisements DROP CONSTRAINT synthetic_closure_failure');
  }
  await correct(2, 1);
  await correct(3, 3);
  // There has been no public request between reducing capacity to the anonymous placement and increasing it.
  await stopTestServer(running.app);
  running = await startDynamicTestServer(url);
  assert.doesNotMatch((await visit(linkPath(capacityLink), 410)).body, /Aufbau beim Stadtfest/);
  assert.equal((await links()).at(-1)?.closure, 'filled');
  await visit(capacityPath, 303, admin, { ...publish, approval: capacityApproval, previousLink: capacityLink.id });
  const reopened = (await links()).at(-1)!;
  assert.notEqual(reopened.reference, capacityLink.reference);
  assert.match((await visit(linkPath(reopened), 200)).body, /Aufbau beim Stadtfest/);
  await visit(linkPath(capacityLink), 410);

});
