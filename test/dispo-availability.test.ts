import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCrewHandler } from '../src/server/request';
import { webConfig } from '../src/server/web-config';
import { createTestDatabase, encodeForm, seedPerson } from './runtime';

test('Typische Verfügbarkeit erscheint nur bei offenen Rückmeldungen zu kommenden Schichten in der Dispo', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const secret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = 'synthetic-dispo-availability-signing-secret';
  t.after(() => {
    if (secret === undefined) delete process.env.CREW_AUTH_SECRET;
    else process.env.CREW_AUTH_SECRET = secret;
  });
  const password = 'synthetic-dispo-availability';
  await seedPerson(pool, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
  const first = await seedPerson(pool, 'mira@example.test', 'Mira Nord', password);
  const second = await seedPerson(pool, 'kim@example.test', 'Kim Nord', password);
  const empty = await seedPerson(pool, 'toni@example.test', 'Toni Nord', password);
  await pool.query('UPDATE people SET availability=CASE WHEN id=$1 THEN $2 ELSE $3 END WHERE id IN ($1,$4)',
    [first.id, 'Samstags ab 13 Uhr\nSonntags vormittags', 'Freitags ab 16 Uhr', second.id]);
  await pool.query(`INSERT INTO events(id,title,location) VALUES (10,'Stadtfest West','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at)
    VALUES (11,10,'Aufbau','2099-01-03T11:00:00.000Z','2099-01-03T13:00:00.000Z',3,8000,'[]','[]','pool',NULL),
      (12,10,'Einlass','2020-01-03T11:00:00.000Z','2099-01-03T13:00:00.000Z',1,8000,'[]','[]','pool',NULL),
      (13,10,'Abgesagt','2099-01-05T11:00:00.000Z','2099-01-05T13:00:00.000Z',1,8000,'[]','[]','pool','2020-01-02'),
      (14,10,'Bestätigt','2099-01-06T11:00:00.000Z','2099-01-06T13:00:00.000Z',1,8000,'[]','[]','pool',NULL)`);
  await pool.query(`INSERT INTO responses (shift,person,status,answers) VALUES
    (11,$1,'interested','[]'),(11,$2,'interested','[]'),(11,$3,'interested','[]'),(12,$1,'interested','[]'),
    (13,$1,'interested','[]'),(14,$1,'assigned','[]')`, [first.id,second.id,empty.id]);
  const origin = 'http://127.0.0.1:8080';
  const handle = createCrewHandler(pool, pool, webConfig({ CREW_ORIGIN: origin }));
  async function login(email: string) {
    const response = await handle(new Request(origin + '/anmelden', {
      method: 'POST', headers: { Origin: origin }, body: encodeForm({email, password}),
    }));
    assert.equal(response.status, 303);
    return response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
  }
  const admin = await login('dispo@example.test');
  const staff = await login('toni@example.test');
  const visit = (path: string, cookie = admin) => handle(new Request(origin + path, { headers: { Cookie: cookie } }));
  const card = (markup: string, shift: number) => markup.split(`id="shift-${shift}"`)[1].split('class="shift"')[0];
  const snapshot = () => pool.query('SELECT * FROM responses ORDER BY shift,person').then(result => result.rows);
  const before = await snapshot();
  const html = await (await visit('/dispo')).text();
  assert.equal(card(html, 11).match(/Typische Verfügbarkeit/g)?.length, 2);
  assert.match(card(html, 11), /Mira Nord[\s\S]+Samstags ab 13 Uhr\nSonntags vormittags/);
  assert.match(card(html, 11), /Kim Nord[\s\S]+Freitags ab 16 Uhr/);
  assert.doesNotMatch(card(html, 11).split('Toni Nord')[1], /Typische Verfügbarkeit/);
  for (const shift of [12,13,14]) assert.doesNotMatch(card(html, shift), /Typische Verfügbarkeit/);
  await pool.query('UPDATE people SET availability=$1 WHERE id=$2', ['Samstags ab 15 Uhr',first.id]);
  const updated = card(await (await visit('/dispo')).text(), 11);
  assert.match(updated, /Samstags ab 15 Uhr/);
  assert.doesNotMatch(updated, /Samstags ab 13 Uhr/);
  assert.match(updated, /Besetzung bestätigen/);
  for (const cookie of [staff, '']) {
    const response = await visit('/dispo', cookie);
    assert.equal(response.status, 303);
    assert.doesNotMatch(await (await visit('/', cookie)).text(), /Samstags ab 15 Uhr|Freitags ab 16 Uhr/);
  }
  assert.deepEqual(await snapshot(), before);
});
