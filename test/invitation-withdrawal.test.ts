import assert from 'node:assert/strict';
import { test } from 'node:test';
import { migrate } from '../src/server/schema';
import { currentPlacementRevision, createHttpTest, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

test('Eine Einzelrücknahme trennt alte Einladungen und Antworten von späteren Einladungen', async t => {
  const instance = await createHttpTest(t);
  const { pool } = instance;
  const password = 'synthetic-invitation-withdrawal-password';
  const adminUser = await seedPerson(pool, 'dispo@example.test', 'Dispo Nord', password, 'admin');
  const otherAdmin = await seedPerson(pool, 'dispo-sued@example.test', 'Dispo Süd', password, 'admin');
  const mira = await seedPerson(pool, 'mira@example.test', 'Mira Nord', password);
  const leni = await seedPerson(pool, 'leni@example.test', 'Leni Süd', password);
  await pool.query(`DROP TABLE event_desk_projects;
    ALTER TABLE invitations DROP COLUMN attempt, DROP COLUMN declined_at;
    ALTER TABLE responses DROP COLUMN withdrawn_from;
    ALTER TABLE shifts DROP COLUMN predecessor;
    DROP TABLE placement_decisions;
    DROP TABLE IF EXISTS actual_shift_times; ALTER TABLE shifts DROP COLUMN IF EXISTS locked_event_title; ALTER TABLE qualification_requests DROP COLUMN IF EXISTS pdf_required; DROP TABLE IF EXISTS unavailable_days; ALTER TABLE people DROP COLUMN IF EXISTS unavailable_revision; DROP TABLE public_advertisements; DROP TABLE advertisement_portals; DROP TABLE advertisement_approvals; DROP TABLE advertisement_drafts; ALTER TABLE shifts DROP COLUMN IF EXISTS calendar_uid, DROP COLUMN IF EXISTS calendar_updated_at; DELETE FROM crew_schema WHERE version>=6;
    INSERT INTO events (id,title,location) VALUES (10,'Stadtfest West','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    VALUES (11,10,'Aufbau','2099-01-03T11:00:00.000Z','2099-01-03T13:00:00.000Z',2,8000,'[]','["Welche Aufgabe?"]','invite')`);
  await pool.query('INSERT INTO invitations (shift,person) VALUES (11,$1),(11,$2)', [mira.id, leni.id]);
  await Promise.all([migrate(pool), migrate(pool)]);
  const invitations = async () => (await pool.query<{ person: number; attempt: string }>(
    'SELECT person,attempt FROM invitations WHERE shift=11 ORDER BY person')).rows;
  assert.equal(new Set((await invitations()).map(entry => entry.attempt)).size, 2);
  const origin = await instance.start();
  const offer = '/schichten/11';
  const withdraw = '/dispo/einladung-zuruecknehmen';
  async function visit(path: string, expected: number, cookie = '', data?: FormFields) {
    const response = await fetch(origin + path, { method: data ? 'POST' : 'GET', body: data && encodeForm(data), proxy: false,
      redirect: 'manual', headers: { Origin: origin, Cookie: cookie } });
    const html = await response.text();
    assert.equal(response.status, expected, path);
    return { html, cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  const login = async (email: string) => (await visit('/anmelden', 303, '', { email, password })).cookie!;
  const admin = await login(adminUser.email);
  const second = await login(otherAdmin.email);
  const staff = await login(mira.email);
  const another = await login(leni.email);
  const adminPage = (await visit('/dispo', 200, admin)).html;
  const initialOffer = (await visit(offer, 200, staff)).html;
  const firstAttempt = /name="invitation" value="([^"]+)"/.exec(initialOffer)?.[1];
  assert.ok(firstAttempt);
  assert.match(adminPage, /Einladung für Mira Nord zurücknehmen/);
  const context = profileFormContext(adminPage);
  const withdrawal = { shift: 11, person: mira.id, formContext: context, invitation: firstAttempt };
  const initialInterest = { shift: 11, formContext: profileFormContext(initialOffer), invitation: firstAttempt,
    replyRevision: 0, answer: 'Synthetische frühere Antwort' };
  const revision = async () => (await pool.query('SELECT placement_revision FROM shifts WHERE id=11')).rows[0].placement_revision;
  const oldInvite = { shift: 11, person: mira.id, formContext: context, revision: 1 };
  await visit('/dispo/einladen', 303, admin, oldInvite);
  await visit(withdraw, 404, staff, withdrawal);
  await visit(withdraw, 422, second, withdrawal);
  await visit(withdraw, 422, '', withdrawal);
  assert.equal(await revision(), 1);
  await visit(withdraw, 303, admin, withdrawal);
  await visit(withdraw, 303, admin, withdrawal);
  assert.equal(await revision(), 2);
  assert.deepEqual((await invitations()).map(entry => entry.person), [leni.id]);
  await visit('/dispo/schicht-zuruecknehmen', 422, admin, { shift: 11, revision: 1, formContext: context });
  await visit(offer, 404, staff);
  await visit('/dispo/einladen', 422, admin, oldInvite);
  await visit(offer, 404, staff);
  await visit(offer, 200, another);
  assert.doesNotMatch((await visit('/', 200, staff)).html, /Stadtfest West · Aufbau/);
  await visit('/interesse', 422, staff, initialInterest);
  await visit('/dispo/einladen', 303, admin, { ...oldInvite, revision: 2 });
  await visit(withdraw, 422, admin, withdrawal);
  const rejected = await visit('/interesse', 422, staff, initialInterest);
  assert.match(rejected.html, /Die Einladung hat sich geändert/);
  assert.doesNotMatch(rejected.html, /Synthetische frühere Antwort|action="\/interesse"/);
  assert.equal((await pool.query('SELECT * FROM responses')).rowCount, 0);

  const reopened = (await visit(offer, 200, staff)).html;
  const freshAttempt = /name="invitation" value="([^"]+)"/.exec(reopened)?.[1];
  assert.ok(freshAttempt);
  assert.notEqual(freshAttempt, firstAttempt);
  assert.doesNotMatch(reopened, /Synthetische frühere Antwort/);
  await visit('/interesse', 303, staff, { ...initialInterest, invitation: freshAttempt, answer: 'Aktuelle Antwort' });
  const currentWithdrawal = { ...withdrawal, invitation: freshAttempt };
  await visit(withdraw, 422, admin, currentWithdrawal);
  await visit('/dispo/einteilen', 303, admin, { shift: 11, placementRevision: await currentPlacementRevision(pool, 11), person: mira.id, revision: 1, formContext: context });
  await visit(withdraw, 422, admin, currentWithdrawal);
  assert.match((await visit('/', 200, staff)).html, /80,00\s*€/);
  assert.equal((await pool.query('SELECT status FROM responses')).rows[0].status, 'assigned');
  const before = await revision();
  await visit('/absagen', 303, staff, { shift: 11, revision: 1, status: 'assigned', formContext: initialInterest.formContext });
  await visit(withdraw, 422, admin, currentWithdrawal);
  await visit('/interesse', 303, staff, { ...initialInterest, invitation: freshAttempt, replyRevision: 1, answer: 'Erneutes Interesse' });
  assert.equal(await revision(), before + 1);
  const otherAttempt = (await invitations()).find(entry => entry.person === leni.id)!.attempt;
  await pool.query(`UPDATE shifts SET starts='2020-01-01T10:00:00.000Z' WHERE id=11`);
  await visit(withdraw, 422, admin, { ...withdrawal, person: leni.id, invitation: otherAttempt });
  await pool.query(`UPDATE shifts SET starts='2099-01-03T11:00:00.000Z',cancelled_at='2020-01-01T10:00:00.000Z' WHERE id=11`);
  await visit(withdraw, 422, admin, { ...withdrawal, person: leni.id, invitation: otherAttempt });
  assert.deepEqual((await invitations()).map(entry => entry.person), [mira.id, leni.id]);

  await pool.query(`INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    VALUES (12,10,'Zweite Schicht','2099-01-04T11:00:00.000Z','2099-01-04T13:00:00.000Z',2,8000,'[]','[]','invite')`);
  await visit('/dispo/einladen', 303, admin, { shift: 12, person: mira.id, formContext: context, revision: 1 });
  const secondOffer = (await visit('/schichten/12', 200, staff)).html;
  const concurrentAttempt = /name="invitation" value="([^"]+)"/.exec(secondOffer)?.[1];
  assert.ok(concurrentAttempt);
  const post = (path: string, cookie: string, fields: FormFields) => fetch(origin + path, { method: 'POST',
    body: encodeForm(fields), redirect: 'manual', proxy: false, headers: { Origin: origin, Cookie: cookie } });
  const [removal, reply] = await Promise.all([
    post(withdraw, admin, { ...withdrawal, shift: 12, invitation: concurrentAttempt }),
    post('/interesse', staff, { shift: 12, replyRevision: 0, invitation: concurrentAttempt, formContext: initialInterest.formContext }),
  ]);
  assert.deepEqual([removal.status, reply.status].sort(), [303, 422]);
  const concurrentState = (await pool.query(`SELECT
    EXISTS(SELECT 1 FROM invitations WHERE shift=12) AS invited,
    EXISTS(SELECT 1 FROM responses WHERE shift=12) AS replied`)).rows[0];
  assert.deepEqual(concurrentState, { invited: reply.status === 303, replied: reply.status === 303 });
});
