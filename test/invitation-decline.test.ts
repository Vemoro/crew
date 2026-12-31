import assert from 'node:assert/strict';
import { test } from 'node:test';
import { migrate } from '../src/server/schema';
import { createTestDatabase, encodeForm, profileFormContext, seedPerson, startDynamicTestServer, stopTestServer, type FormFields } from './runtime';

test('Persönliche Ablehnung bindet Einladung und Sitzung und bleibt nach Neustart sichtbar', async t => {
  const { pool, url, close } = await createTestDatabase();
  let server: Awaited<ReturnType<typeof startDynamicTestServer>> | undefined;
  t.after(async () => { try { await stopTestServer(server?.app); } finally { await close(); } });
  const password = 'synthetic-invitation-decline-password';
  const adminUser = await seedPerson(pool, 'dispo@example.test', 'Dispo Nord', password, 'admin');
  const mira = await seedPerson(pool, 'mira@example.test', 'Mira Nord', password);
  const leni = await seedPerson(pool, 'leni@example.test', 'Mira Nord', password);
  const noa = await seedPerson(pool, 'noa@example.test', 'Noa West', password);
  await pool.query(`DROP TABLE event_desk_projects;
    ALTER TABLE invitations DROP COLUMN declined_at;
    ALTER TABLE responses DROP COLUMN withdrawn_from;
    ALTER TABLE shifts DROP COLUMN predecessor;
    DROP TABLE placement_decisions;
    DROP TABLE IF EXISTS actual_shift_times; ALTER TABLE shifts DROP COLUMN IF EXISTS locked_event_title; ALTER TABLE qualification_requests DROP COLUMN IF EXISTS pdf_required; DROP TABLE IF EXISTS unavailable_days; ALTER TABLE people DROP COLUMN IF EXISTS unavailable_revision; DROP TABLE public_advertisements; DROP TABLE advertisement_portals; DROP TABLE advertisement_approvals; DROP TABLE advertisement_drafts; ALTER TABLE shifts DROP COLUMN IF EXISTS calendar_uid, DROP COLUMN IF EXISTS calendar_updated_at; DELETE FROM crew_schema WHERE version>=7;
    INSERT INTO events (id,title,location,instructions) VALUES
    (10,'Stadtfest West','Musterhalle','Treffpunkt Tor 4'),(20,'Markt Nord','Marktplatz','Interner Einlass');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    VALUES (11,10,'Aufbau','2099-01-03T11:00:00.000Z','2099-01-03T13:00:00.000Z',2,8000,'[]','["Welche Aufgabe?"]','invite'),
    (12,10,'Einlass','2099-01-04T11:00:00.000Z','2099-01-04T13:00:00.000Z',2,8000,'[]','[]','invite'),
    (13,10,'Abbau','2099-01-05T11:00:00.000Z','2099-01-05T13:00:00.000Z',2,8000,'[]','[]','invite'),
    (14,10,'Schichtbeginn','2099-01-06T11:00:00.000Z','2099-01-06T13:00:00.000Z',2,8000,'[]','[]','invite'),
    (15,20,'Aufbau','2099-01-07T14:00:00.000Z','2099-01-07T16:00:00.000Z',2,8000,'[]','[]','invite')`);
  await pool.query('INSERT INTO invitations (shift,person) VALUES (11,$1),(11,$2),(12,$1),(13,$1),(14,$1),(15,$1)', [mira.id, leni.id]);
  await migrate(pool);
  server = await startDynamicTestServer(url);
  const decline = '/einladung-ablehnen';
  const withdraw = '/dispo/einladung-zuruecknehmen';
  const offer = (id: number) => `/schichten/${id}`;
  async function visit(path: string, expected: number | undefined, cookie = '', data?: FormFields) {
    const origin = server!.origin;
    const response = await fetch(origin + path, { method: data ? 'POST' : 'GET', body: data && encodeForm(data), proxy: false,
      redirect: 'manual', headers: { Origin: origin, Cookie: cookie } });
    const html = await response.text();
    if (expected !== undefined) assert.equal(response.status, expected, path);
    return { html, status: response.status, cookie: response.headers.get('set-cookie')?.split(';')[0], location: response.headers.get('location') };
  }
  const login = async (email: string) => (await visit('/anmelden', 303, '', { email, password })).cookie!;
  let staff = await login(mira.email);
  const another = await login(leni.email);
  let admin = await login(adminUser.email);
  const adminContext = profileFormContext((await visit('/dispo', 200, admin)).html);
  async function fields(shift: number, cookie = staff) {
    const { html } = await visit(offer(shift), 200, cookie);
    const invitation = /name="invitation" value="([^"]+)"/.exec(html)?.[1];
    assert.ok(invitation);
    assert.match(html, /Einladung ablehnen/);
    return { shift, invitation, formContext: profileFormContext(html) };
  }
  const initial = await fields(11);
  assert.match((await visit(offer(11), 200, staff)).html, /Schichteinladung ablehnen\?[^]*„Aufbau“ am /);
  await visit(decline, 422, another, initial);
  const otherFields = await fields(11, another);
  await visit(decline, 422, another, { ...otherFields, invitation: initial.invitation });
  await visit(decline, 422, staff, { ...initial, shift: 999 });
  staff = await login(mira.email);
  await visit(decline, 422, staff, initial);
  const fresh = await fields(11);
  const invitationRow = async (id: number) => (await pool.query('SELECT attempt,declined_at FROM invitations WHERE shift=$1 AND person=$2', [id,mira.id])).rows[0];
  assert.equal((await invitationRow(11)).declined_at, null);
  assert.equal((await visit(decline, 303, staff, fresh)).location, '/#bewerbungen');
  const declinedFirst = await invitationRow(11);
  await visit(decline, 303, staff, fresh);
  await visit(withdraw, 422, admin, { ...fresh, person: mira.id, formContext: adminContext });
  await visit('/dispo/einladen', 303, admin, { shift: 11, person: mira.id, revision: 1, formContext: adminContext });
  assert.deepEqual(await invitationRow(11), declinedFirst);
  const obsoleteReply = await visit('/interesse', 422, staff, { ...fresh, replyRevision: 0, answer: 'Alte Eingabe' });
  assert.match(obsoleteReply.html, /Einladung abgelehnt[^]*Zu meinen Rückmeldungen/);
  assert.doesNotMatch(obsoleteReply.html, /Alte Eingabe|action="\/interesse"/);
  await visit(decline, 303, staff, await fields(15));
  const firstDetails = (await visit(offer(11), 200, staff)).html;
  const secondDetails = (await visit(offer(15), 200, staff)).html;
  assert.match(firstDetails, /Stadtfest West[^]*<h1>Aufbau<\/h1>[^]*03\.01\.2099, 12:00 bis 03\.01\.2099, 14:00[^]*Einladung abgelehnt/);
  assert.match(secondDetails, /Markt Nord[^]*<h1>Aufbau<\/h1>[^]*07\.01\.2099, 15:00 bis 07\.01\.2099, 17:00[^]*Einladung abgelehnt/);
  for (const html of [firstDetails, secondDetails]) {
    assert.match(html, /href="\/#bewerbungen">Zu meinen Rückmeldungen/);
    assert.doesNotMatch(html, /Treffpunkt Tor 4|Interner Einlass|action="\/(?:interesse|absagen|einladung-ablehnen)"/);
  }
  await visit(offer(11), 404, await login(noa.email));
  assert.match((await visit(offer(11), 303)).location ?? '', /\/anmelden.*11/);
  assert.doesNotMatch((await visit(offer(11), 200, another)).html, /Einladung abgelehnt/);
  assert.equal((await pool.query('SELECT * FROM responses WHERE shift=11')).rowCount, 0);
  assert.deepEqual((await pool.query('SELECT slots,cents,anonymous_assigned FROM shifts WHERE id=11')).rows[0],
    { slots: 2, cents: 8000, anonymous_assigned: 0 });

  const second = await fields(12);
  await visit(withdraw, 303, admin, { ...second, person: mira.id, formContext: adminContext });
  await visit(decline, 422, staff, second);
  await visit('/dispo/einladen', 303, admin, { shift: 12, person: mira.id, revision: 2, formContext: adminContext });
  await visit(decline, 422, staff, second);
  const next = await fields(12);
  const [declineWon, replyWon] = await Promise.all([
    visit(decline, undefined, staff, next), visit('/interesse', undefined, staff, { ...next, replyRevision: 0 }),
  ]);
  assert.deepEqual([declineWon.status, replyWon.status].sort(), [303, 422]);
  assert.equal(Boolean((await invitationRow(12)).declined_at), declineWon.status === 303);
  assert.equal((await pool.query('SELECT * FROM responses WHERE shift=12')).rowCount, replyWon.status === 303 ? 1 : 0);

  const third = await fields(13);
  await visit('/interesse', 303, staff, { ...third, replyRevision: 0 });
  const current = (await visit(offer(13), 200, staff)).html;
  assert.doesNotMatch(current, /Einladung ablehnen/);
  await visit('/absagen', 303, staff, { shift: 13, revision: 1, status: 'interested', formContext: third.formContext });
  await visit(decline, 422, staff, third);
  assert.doesNotMatch((await visit(offer(13), 200, staff)).html, /Einladung ablehnen/);
  await visit('/interesse', 303, staff, { ...third, replyRevision: 1 });
  const afterStart = await fields(14);
  await pool.query("UPDATE shifts SET starts='2020-01-06T11:00:00.000Z',ends='2020-01-06T13:00:00.000Z' WHERE id=14");
  await visit(decline, 422, staff, afterStart);
  assert.equal((await invitationRow(14)).declined_at, null);

  await stopTestServer(server.app);
  server = await startDynamicTestServer(url);
  staff = await login(mira.email);
  admin = await login(adminUser.email);
  const home = (await visit('/', 200, staff)).html;
  const open = /id="schichten"[^]*?<\/section>/.exec(home)?.[0];
  assert.ok(open);
  assert.doesNotMatch(open, /Aufbau/);
  assert.match(home, /Meine Rückmeldungen[^]*Aufbau[^]*Einladung abgelehnt/);
  assert.match(home, /Erwartete Vergütung<\/span><strong>0,00\s*€/);
  const dispo = (await visit('/dispo', 200, admin)).html;
  assert.match(dispo, /Mira Nord \(mira@example\.test\) (?:<[^>]+>)*Einladung abgelehnt/);
  assert.match(dispo, /Mira Nord \(leni@example\.test\) (?:<[^>]+>)*Keine Rückmeldung/);
  assert.match(dispo, /Noch keine Bewerbungen/);
  await visit('/dispo/schicht-zuruecknehmen', 303, admin, { shift: 11, revision: 2,
    formContext: profileFormContext((await visit('/dispo', 200, admin)).html) });
  const cancelledDetail = (await visit(offer(11), 200, staff)).html;
  assert.match(cancelledDetail, /Schicht zurückgenommen/);
  assert.doesNotMatch(cancelledDetail, /action="\/(?:interesse|einladung-ablehnen)"/);
  const afterCancellation = (await visit('/', 200, staff)).html;
  assert.match(afterCancellation, /Aufbau[^]*Schicht zurückgenommen[^]*Einladung abgelehnt/);
  assert.equal(afterCancellation.match(/Stadtfest West · Aufbau/g)?.length, 1);
  await visit(decline, 422, another, otherFields);
  assert.deepEqual(await invitationRow(11), declinedFirst);
  await pool.query("UPDATE shifts SET starts='2020-01-03T11:00:00.000Z',ends='2020-01-03T13:00:00.000Z' WHERE id=11");
  await pool.query("UPDATE shifts SET starts='2020-01-07T14:00:00.000Z',ends='2020-01-07T16:00:00.000Z' WHERE id=15");
  await visit(offer(15), 404, staff);
  const portal = (await visit('/',200,staff)).html;
  assert.match(portal,/href="\/rueckmeldungen\/verlauf">Vergangene Rückmeldungen/);
  assert.doesNotMatch(portal,/Stadtfest West · Aufbau/);
  assert.match((await visit('/rueckmeldungen/verlauf',200,staff)).html,/Vergangene Rückmeldungen[^]*Aufbau[^]*Schicht zurückgenommen[^]*Einladung abgelehnt/);
});
