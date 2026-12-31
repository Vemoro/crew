import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCrewHandler } from '../src/server/request';
import { webConfig } from '../src/server/web-config';
import { createTestDatabase, encodeForm, seedPerson, type FormFields } from './runtime';

const origin = 'http://127.0.0.1:8080';
const password = 'synthetic-advertisement-application-password';
const north = '/anzeigen/10000000-0000-4000-8000-000000000001';
const south = '/anzeigen/10000000-0000-4000-8000-000000000002';
const east = '/anzeigen/10000000-0000-4000-8000-000000000003';
const west = '/anzeigen/10000000-0000-4000-8000-000000000004';
const apply = (path: string) => `${path}/bewerben`;

function handlers(db: Awaited<ReturnType<typeof createTestDatabase>>['pool']) {
  const prior = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = 'synthetic-advertisement-application-test-secret';
  try {
    return { open: createCrewHandler(db, db, webConfig({ CREW_ORIGIN: origin })),
      paused: createCrewHandler(db, db, webConfig({ CREW_ORIGIN: origin, CREW_REGISTRATION: 'paused' })) };
  } finally {
    if (prior === undefined) delete process.env.CREW_AUTH_SECRET;
    else process.env.CREW_AUTH_SECRET = prior;
  }
}

function field(html: string, name: string) {
  const value = new RegExp(`name="${name}" value="([^"]+)"`).exec(html)?.[1];
  assert.ok(value, name);
  return value;
}

function applicationForm(html: string, path: string) {
  const match = html.split(`<form action="${path}"`)[1]?.split('</form>')[0];
  assert.ok(match, path);
  return { shift: field(match, 'shift'), formContext: field(match, 'formContext'), replyRevision: field(match, 'replyRevision'),
    invitation: field(match, 'invitation') };
}

test('Der ursprüngliche Anzeigenlink verbindet Poolaufnahme, Schichtzugriff und ausdrückliches Interesse', async t => {
  const database = await createTestDatabase();
  t.after(database.close);
  const db = database.pool;
  const { open, paused } = handlers(db);
  await seedPerson(db, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
  await seedPerson(db, 'andere@example.test', 'Anderes Personalkonto', password);
  await db.query(`INSERT INTO events (id,title,location,instructions)
    VALUES (10,'Internes Sommerfest','Interner Ort','Interner Treffpunkt');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    VALUES (11,10,'Interne Aufgabe','2099-01-03T11:00:00Z','2099-01-03T13:00:00Z',2,8000,'[]','["Fiktive Pflichtfrage"]','invite');
    INSERT INTO advertisement_approvals(attempt,shift,channel,channel_key,snapshot,snapshot_hash)
    SELECT id::uuid,11,channel,lower(channel),
      '{"title":"Aufbau beim Stadtfest","work":"Öffentliche Aufgabe","requirements":"","location":"Musterstadt",
        "compensation":"80 EUR","starts":"2099-01-03T11:00:00Z","ends":"2099-01-03T13:00:00Z","timezone":"Europe/Berlin","available":2}'::jsonb,
      'synthetic-approval'
    FROM (VALUES ('20000000-0000-4000-8000-000000000001','Kanal Nord'),('20000000-0000-4000-8000-000000000002','Kanal Süd'),
           ('20000000-0000-4000-8000-000000000003','Kanal Ost'),('20000000-0000-4000-8000-000000000004','Kanal West')) AS a(id,channel);
    INSERT INTO public_advertisements(reference,shift,channel_key,approval,expires_at)
    SELECT ('10000000-0000-4000-8000-00000000000' || right(attempt::text,1))::uuid,shift,channel_key,attempt,'2099-01-03T11:00:00Z'
    FROM advertisement_approvals;`);
  async function visit(path: string, status: number, cookie = '', data?: FormFields, handler = open) {
    const response = await handler(new Request(origin + path, { method: data ? 'POST' : 'GET',
      headers: { Origin: origin, Cookie: cookie }, body: data && encodeForm(data) }));
    const body = await response.text();
    assert.equal(response.status, status, path);
    return { body, location: response.headers.get('location'), cookie: response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ') };
  }
  const anon = (await visit(north, 200)).body;
  assert.match(anon, /href="\/registrieren">Für den Personalpool bewerben/);
  assert.ok(anon.includes(`href="${apply(north)}"`));
  assert.doesNotMatch(anon, /Interner Treffpunkt|Fiktive Pflichtfrage|name="shift"/);
  assert.doesNotMatch((await visit(north, 200, '', undefined, paused)).body, /href="\/registrieren"/);
  assert.equal((await visit(apply(north), 303, '', undefined, paused)).location, '/anmelden');
  assert.equal((await visit(apply(north), 303)).location, '/anmelden');

  const applicant = 'neu@example.test';
  const registered = await visit('/registrieren', 303, '', { email: applicant, password, name: 'Fiktives Personal' });
  const cookie = (await visit('/anmelden', 303, registered.cookie, { email: applicant, password })).cookie;
  const admin = (await visit('/anmelden', 303, '', { email: 'dispo@example.test', password })).cookie;
  const other = (await visit('/anmelden', 303, '', { email: 'andere@example.test', password })).cookie;
  const thirdPerson = await seedPerson(db, 'dritte@example.test', 'Drittes Personalkonto', password);
  const third = (await visit('/anmelden', 303, '', { email: 'dritte@example.test', password })).cookie;
  assert.equal((await visit(apply(north), 303, cookie)).location, '/');
  assert.match((await visit('/', 200, cookie)).body, /Meine Bewerbung/);
  const person = (await db.query('SELECT id,application_revision FROM people WHERE email=$1', [applicant])).rows[0];
  const review = (await visit(`/dispo?profil=${person.id}`, 200, admin)).body;
  const reviewForm = review.split('<form action="/dispo/freigabe"')[1]?.split('</form>')[0];
  assert.ok(reviewForm);
  await visit('/dispo/freigabe', 303, admin, { person: person.id, status: 'active', revision: person.application_revision,
    formContext: field(reviewForm, 'formContext') });
  await visit(apply(north), 404, cookie);
  await db.query('INSERT INTO invitations(shift,person) VALUES(11,$1)', [person.id]);
  await visit(apply(north), 404, other);
  await visit(apply(north), 404, admin);
  assert.equal((await visit(north, 200, cookie)).body, anon);

  const first = applicationForm((await visit(apply(north), 200, cookie)).body, apply(north));
  await db.query(`UPDATE shifts SET requirements='[{"name":"Fiktiver Nachweis","timing":"apply"}]' WHERE id=11`);
  const missing = (await visit(apply(north), 200, cookie)).body;
  assert.match(missing, /Vor der Bewerbung erforderlich/);
  assert.doesNotMatch(missing, new RegExp(`<form action="${apply(north)}"`));
  await visit(apply(north), 422, cookie, { ...first, answer: 'Fiktive Antwort' });
  await db.query("UPDATE shifts SET requirements='[]' WHERE id=11");
  await visit(apply(south), 422, cookie, { ...first, answer: 'Fiktive Antwort' });
  await visit(apply(north), 422, other, { ...first, answer: 'Fiktive Antwort' });
  await visit('/interesse', 422, cookie, { ...first, answer: 'Fiktive Antwort' });
  const correction = (await visit(apply(north), 422, cookie, first)).body;
  assert.match(correction, /Bitte beantworte alle Fragen/);
  assert.equal(applicationForm(correction, apply(north)).formContext, first.formContext);
  assert.equal((await db.query('SELECT count(*)::int AS count FROM responses')).rows[0].count, 0);
  const answer = { ...first, answer: 'Fiktive Antwort' };
  await visit(apply(north), 303, cookie, answer);
  await visit(apply(north), 303, cookie, answer);
  const response = (await db.query('SELECT person,status,answers FROM responses')).rows;
  assert.deepEqual(response, [{ person: person.id, status: 'interested', answers: '["Fiktive Antwort"]' }]);
  const northEntry = (await db.query('SELECT id FROM public_advertisements WHERE reference=$1', [north.split('/').at(-1)])).rows[0];
  await visit('/dispo/anzeigenentwurf/11', 303, admin, { formContext: field(reviewForm, 'formContext'),
    advertisementAction: 'withdraw-public-link', entry: northEntry.id });
  await visit(apply(north), 422, cookie, answer);
  await visit(apply(north), 404, cookie);
  assert.deepEqual((await db.query('SELECT person,status,answers FROM responses')).rows, response);

  const otherPerson = (await db.query("SELECT id FROM people WHERE email='andere@example.test'")).rows[0];
  await db.query('INSERT INTO invitations(shift,person) VALUES(11,$1)', [otherPerson.id]);
  const eastForm = applicationForm((await visit(apply(east), 200, other)).body, apply(east));
  const eastReference = east.split('/').at(-1);
  await db.query("UPDATE public_advertisements SET expires_at=clock_timestamp()+interval '3 seconds' WHERE reference=$1", [eastReference]);
  const locker = await db.connect();
  try {
    await locker.query('BEGIN');
    await locker.query('SELECT id FROM shifts WHERE id=11 FOR UPDATE');
    const { rows: [{ pid }] } = await locker.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
    const submitted = visit(apply(east), 422, other, { ...eastForm, answer: 'Fiktive Antwort' });
    void submitted.catch(() => {});
    const deadline = Date.now() + 1800;
    for (;;) {
      const { blocked } = (await db.query(`SELECT EXISTS (SELECT 1 FROM pg_stat_activity
        WHERE datname=current_database() AND wait_event_type='Lock' AND $1::integer=ANY(pg_blocking_pids(pid))) AS blocked`, [pid])).rows[0];
      if (blocked) break;
      assert.ok(Date.now() < deadline, 'Die Interessenmeldung muss vor der Anzeigenfrist an der Schichtsperre warten.');
      await Bun.sleep(20);
    }
    const { remaining } = (await locker.query(`SELECT extract(epoch from (expires_at-clock_timestamp()))::float AS remaining
      FROM public_advertisements WHERE reference=$1`, [eastReference])).rows[0];
    assert.ok(remaining > 0);
    await locker.query('SELECT pg_sleep($1)', [remaining + 0.05]);
    await locker.query('COMMIT');
    assert.match((await submitted).body, /Anzeige ist nicht mehr verfügbar/);
  } finally {
    await locker.query('ROLLBACK');
    locker.release();
  }
  assert.deepEqual((await db.query('SELECT person,status,answers FROM responses')).rows, response);

  await db.query('INSERT INTO invitations(shift,person) VALUES(11,$1)', [thirdPerson.id]);
  const closeForm = async (path: string) => {
    const row = (await db.query('SELECT id FROM public_advertisements WHERE reference=$1', [path.split('/').at(-1)])).rows[0];
    return { formContext: field(reviewForm, 'formContext'), advertisementAction: 'withdraw-public-link', entry: row.id };
  };
  async function waitForLock(connection: typeof locker, advisory = false) {
    const { rows: [{ pid }] } = await connection.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
    const deadline = Date.now() + 3000;
    for (;;) {
      // Observe from an autocommit connection so consecutive polls use fresh statistics.
      const { waiting } = (await db.query(`SELECT EXISTS (SELECT 1 FROM pg_stat_activity
        WHERE datname=current_database() AND wait_event_type='Lock' AND (CASE WHEN $1 THEN wait_event='advisory'
          ELSE $2::integer=ANY(pg_blocking_pids(pid)) END)) AS waiting`, [advisory,pid])).rows[0];
      if (waiting) return;
      assert.ok(Date.now() < deadline, 'Der konkurrierende Schreibvorgang muss an einer Sperre warten.');
      await Bun.sleep(20);
    }
  }
  for (const interestFirst of [true, false]) {
    const path = interestFirst ? west : south;
    const activeCookie = interestFirst ? other : third;
    const form = applicationForm((await visit(apply(path), 200, activeCookie)).body, apply(path));
    const closing = await closeForm(path);
    const submit = () => visit(apply(path), interestFirst ? 303 : 422, activeCookie, { ...form, answer: 'Weitere fiktive Antwort' });
    const close = () => visit('/dispo/anzeigenentwurf/11', 303, admin, closing);
    const blocker = await db.connect();
    let firstWrite: ReturnType<typeof submit> | undefined;
    let secondWrite: ReturnType<typeof submit> | undefined;
    try {
      await blocker.query('BEGIN');
      if (interestFirst) await blocker.query('SELECT id FROM shifts WHERE id=11 FOR UPDATE');
      else await blocker.query('SELECT id FROM public_advertisements WHERE id=$1 FOR UPDATE', [closing.entry]);
      firstWrite = interestFirst ? submit() : close();
      void firstWrite.catch(() => {});
      await waitForLock(blocker);
      secondWrite = interestFirst ? close() : submit();
      void secondWrite.catch(() => {});
      await waitForLock(blocker, true);
      await blocker.query('COMMIT');
      await Promise.all([firstWrite, secondWrite]);
    } finally {
      await blocker.query('ROLLBACK');
      blocker.release();
      await Promise.allSettled([firstWrite, secondWrite]);
    }
  }
  assert.deepEqual((await db.query('SELECT person,status FROM responses ORDER BY person')).rows,
    [otherPerson.id, person.id].sort((a,b) => a-b).map(person => ({person,status:'interested'})));
});
