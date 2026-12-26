import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHttpTest, encodeForm, profileFormContext, seedPerson } from './runtime';

test('Dispo liest typische Verfügbarkeit bei offenem Interesse vom aktuellen Profil', async t => {
  const { pool, start } = await createHttpTest(t);
  const password = 'synthetic-dispo-availability';
  const admin = await seedPerson(pool, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
  const first = await seedPerson(pool, 'mira@example.test', 'Mira Nord', password);
  const second = await seedPerson(pool, 'kim@example.test', 'Kim Nord', password);
  const empty = await seedPerson(pool, 'toni@example.test', 'Toni Nord', password);
  await pool.query('UPDATE people SET availability=CASE WHEN id=$1 THEN $2 WHEN id=$3 THEN $4 ELSE $5 END WHERE id IN ($1,$3,$6)',
    [first.id, 'Samstags ab 13 Uhr\nSonntags vormittags', second.id, 'Freitags ab 16 Uhr', '   ', empty.id]);
  await pool.query(`INSERT INTO events(id,title,location) VALUES (10,'Stadtfest West','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at)
    VALUES (11,10,'Aufbau','2099-01-03T11:00:00Z','2099-01-03T13:00:00Z',3,8000,'[]','[]','pool',NULL),
      (12,10,'Einlass','2020-01-03T11:00:00Z','2099-01-03T13:00:00Z',1,8000,'[]','[]','pool',NULL),
      (13,10,'Abgesagt','2099-01-05T11:00:00Z','2099-01-05T13:00:00Z',1,8000,'[]','[]','pool','2020-01-02'),
      (14,10,'Bestätigt','2099-01-06T11:00:00Z','2099-01-06T13:00:00Z',1,8000,'[]','[]','pool',NULL),
      (15,10,'Rückzug','2099-01-07T11:00:00Z','2099-01-07T13:00:00Z',1,8000,'[]','[]','pool',NULL)`);
  await pool.query(`INSERT INTO responses (shift,person,status,answers) VALUES
    (11,$1,'interested','[]'),(11,$2,'interested','[]'),(11,$3,'interested','[]'),(12,$1,'interested','[]'),
    (13,$1,'interested','[]'),(14,$1,'assigned','[]'),(15,$1,'withdrawn','[]')`, [first.id,second.id,empty.id]);
  const origin = await start();
  async function visit(path: string, cookie = '', data?: Record<string, string>) {
    return fetch(origin + path, { method: data ? 'POST' : 'GET', headers: { origin, Cookie: cookie },
      body: data && encodeForm(data), redirect: 'manual', proxy: false });
  }
  async function login(email: string) {
    const response = await visit('/anmelden', '', { email, password });
    assert.equal(response.status, 303);
    const cookie = response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
    assert.ok(cookie);
    return cookie;
  }
  const manager = await login(admin.email);
  const mira = await login(first.email);
  const toni = await login(empty.email);
  const snapshot = () => pool.query('SELECT * FROM responses ORDER BY shift,person').then(result => result.rows);
  const before = await snapshot();
  const readDispo = async () => {
    const response = await visit('/dispo', manager);
    assert.equal(response.status, 200);
    return response.text();
  };
  const html = await readDispo();
  const initial = card(html, 11);
  assert.equal(initial.match(/Typische Verfügbarkeit/g)?.length, 2);
  assert.match(initial, /Mira Nord(?:(?!<\/li>)[\s\S])+Samstags ab 13 Uhr\nSonntags vormittags/);
  assert.match(initial, /Kim Nord(?:(?!<\/li>)[\s\S])+Freitags ab 16 Uhr/);
  assert.doesNotMatch(initial.split('Toni Nord')[1], /Typische Verfügbarkeit/);
  for (const shift of [12,13,14,15]) assert.doesNotMatch(card(html, shift), /Typische Verfügbarkeit/);

  const profile = await (await visit('/', mira)).text();
  const availabilityVersion = /name="availabilityVersion" value="([^"]+)"/.exec(profile)?.[1];
  assert.ok(availabilityVersion);
  const result = await visit('/verfuegbarkeit', mira, {
    availability: 'Samstags ab 15 Uhr <Treffpunkt>', availabilityVersion, formContext: profileFormContext(profile),
  });
  assert.equal(result.status, 303);
  const updated = card(await readDispo(), 11);
  assert.match(updated, /Samstags ab 15 Uhr &lt;Treffpunkt&gt;/);
  assert.doesNotMatch(updated, /Samstags ab 13 Uhr|<Treffpunkt>/);
  assert.equal(updated.match(/action="\/dispo\/einteilen"/g)?.length, 3);

  for (const cookie of [toni, '']) {
    const response = await visit('/dispo', cookie);
    assert.equal(response.status, 303);
    assert.doesNotMatch(await response.text(), /Samstags ab 15 Uhr|Freitags ab 16 Uhr/);
    assert.doesNotMatch(await (await visit('/', cookie)).text(), /Samstags ab 15 Uhr|Freitags ab 16 Uhr/);
  }
  assert.deepEqual(await snapshot(), before);
});

function card(markup: string, shift: number) {
  const match = markup.split(`id="shift-${shift}"`)[1]?.split(/id="shift-\d+"|<\/article>/)[0];
  assert.ok(match);
  return match;
}
