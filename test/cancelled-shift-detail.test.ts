import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHttpTest, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

test('Zurückgenommene Schicht hat nur mit eigener Zuordnung einen Lesestatus', async t => {
  const instance = await createHttpTest(t);
  const { pool } = instance;
  const password = 'synthetic-cancelled-detail-password';
  const assigned = await seedPerson(pool, 'mira@example.test', 'Mira Nord', password);
  const interested = await seedPerson(pool, 'leni@example.test', 'Leni Süd', password);
  const invited = await seedPerson(pool, 'kim@example.test', 'Kim West', password);
  const other = await seedPerson(pool, 'jan@example.test', 'Jan Ost', password);
  await seedPerson(pool, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
  await pool.query(`
    INSERT INTO events (id,title,location,instructions) VALUES (10,'Stadtfest West','Interne Halle','Interner Treffpunkt West');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at) VALUES
      (11,10,'Aufbau vorher','2099-01-03T11:00:00.000Z','2099-01-03T13:00:00.000Z',2,8000,'[]','["Interne Frage"]','invite',NULL),
      (12,10,'Nachfolgetermin','2099-01-04T15:00:00.000Z','2099-01-04T17:00:00.000Z',2,8000,'[]','[]','invite',NULL),
      (13,10,'Vergangene laufende Schicht','2020-01-01T15:00:00.000Z','2020-01-01T17:00:00.000Z',2,8000,'[]','[]','pool',NULL),
      (14,10,'Frühere Rücknahme','2020-01-02T15:00:00.000Z','2020-01-02T17:00:00.000Z',2,8000,'[]','[]','invite','2020-01-01T10:00:00.000Z'),
      (15,10,'Unveröffentlichter Altentwurf','2099-01-05T15:00:00.000Z','2099-01-05T17:00:00.000Z',2,8000,'[]','[]','draft','2020-01-01T10:00:00.000Z'),
      (16,10,'Zurückgenommenes Poolangebot','2099-01-06T15:00:00.000Z','2099-01-06T17:00:00.000Z',2,8000,'[]','[]','pool','2020-01-01T10:00:00.000Z')
  `);
  const removed = (await pool.query<{ attempt: string }>(
    'INSERT INTO invitations (shift,person) VALUES (11,$1) RETURNING attempt', [other.id])).rows[0];
  await pool.query('INSERT INTO invitations (shift,person) VALUES (11,$1),(11,$2),(11,$3),(14,$1),(15,$1)',
    [assigned.id, interested.id, invited.id]);
  await pool.query(`INSERT INTO responses (shift,person,status,answers) VALUES
    (11,$1,'assigned','["Private Antwort Mira"]'),(11,$2,'interested','["Private Antwort Leni"]'),(13,$1,'assigned','[]'),(16,$1,'interested','[]')`,
  [assigned.id, interested.id]);
  const origin = await instance.start();
  async function visit(path: string, expected: number, cookie = '', data?: FormFields, method = data ? 'POST' : 'GET') {
    const response = await fetch(origin + path, { method, body: data && encodeForm(data), proxy: false, redirect: 'manual',
      headers: { Origin: origin, Cookie: cookie } });
    const html = await response.text();
    assert.equal(response.status, expected, path);
    return { html, location: response.headers.get('Location'), cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  const login = async (email: string, schicht?: number) => visit('/anmelden', 303, '', { email, password, ...(schicht && { schicht }) });
  const path = '/schichten/11';
  assert.equal((await visit(path, 303)).location, '/anmelden?schicht=11');
  const signedIn = await login(assigned.email, 11);
  assert.equal(signedIn.location, path);
  const own = signedIn.cookie!;
  const interestedCookie = (await login(interested.email)).cookie!;
  const invitedCookie = (await login(invited.email)).cookie!;
  const otherCookie = (await login(other.email)).cookie!;
  const admin = (await login('dispo@example.test')).cookie!;
  await visit(path, 200, otherCookie);
  const context = profileFormContext((await visit('/dispo',200,admin)).html);
  await visit('/dispo/einladung-zuruecknehmen',303,admin,{ shift:11,person:other.id,invitation:removed.attempt,formContext:context });
  const revision = (await pool.query<{ placement_revision: number }>('SELECT placement_revision FROM shifts WHERE id=11')).rows[0].placement_revision;
  await visit('/dispo/schicht-zuruecknehmen',303,admin,{ shift:11,revision,formContext:context });
  for (const cookie of [own, interestedCookie, invitedCookie]) {
    const { html } = await visit(path, 200, cookie);
    assert.match(html, /Aufbau vorher[\s\S]+Schicht zurückgenommen[\s\S]+03\.01\.2099, 12:00 bis 03\.01\.2099, 14:00 · Zeitzone: Europe\/Berlin/);
    assert.match(html, /href="\/#bewerbungen">Zu meinen Rückmeldungen/);
    assert.doesNotMatch(html, /Interner Treffpunkt|Interne Halle|Interne Frage|Private Antwort|Nachfolgetermin|action="\/interesse"/);
    assert.equal((await visit(path, 200, cookie, undefined, 'HEAD')).html, '');
    await visit('/schichten/12', 404, cookie);
  }
  for (const cookie of [otherCookie, admin]) assert.doesNotMatch((await visit(path, 404, cookie)).html, /Aufbau vorher/);
  await visit('/schichten/13', 404, own);
  assert.match((await visit('/schichten/14', 200, own)).html, /Frühere Rücknahme[\s\S]+Schicht zurückgenommen/);
  await visit('/schichten/14', 404, otherCookie);
  assert.doesNotMatch((await visit('/schichten/15', 404, own)).html, /Unveröffentlichter Altentwurf/);
  assert.match((await visit('/schichten/16', 200, own)).html, /Zurückgenommenes Poolangebot/);
  assert.doesNotMatch((await visit('/schichten/16', 404, otherCookie)).html, /Zurückgenommenes Poolangebot/);
  const before = (await pool.query('SELECT * FROM responses ORDER BY shift,person')).rows;
  const old = await visit('/interesse', 422, interestedCookie, { shift: 11,
    formContext: profileFormContext((await visit('/', 200, interestedCookie)).html), replyRevision: 1, answer: 'Synthetischer alter POST' });
  assert.doesNotMatch(old.html, /Synthetischer alter POST|action="\/interesse"/);
  assert.deepEqual((await pool.query('SELECT * FROM responses ORDER BY shift,person')).rows, before);
  const switchContext = profileFormContext((await visit('/',200,invitedCookie)).html);
  const switched = await visit('/anmelden',303,invitedCookie,{ email:other.email,password,schicht:11,formContext:switchContext });
  assert.equal(switched.location,path);
  await visit(path,404,switched.cookie);
  await visit(path,303,invitedCookie);
  await pool.query("UPDATE people SET status='pending' WHERE id=$1", [interested.id]);
  await visit(path, 404, interestedCookie);
  await pool.query('UPDATE people SET access_suspended=1 WHERE id=$1', [assigned.id]);
  await visit(path, 303, own);
});
