import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCrewHandler } from '../src/server/request';
import { webConfig } from '../src/server/web-config';
import { createTestDatabase, encodeForm, seedPerson, type FormFields } from './runtime';

test('Offene Schichten lassen sich auf den lokalen Kalendertag begrenzen', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const oldSecret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = 'synthetic-personal-offer-day-secret';
  t.after(() => {
    if (oldSecret === undefined) delete process.env.CREW_AUTH_SECRET;
    else process.env.CREW_AUTH_SECRET = oldSecret;
  });

  const password = 'synthetic-personal-day-filter';
  const person = await seedPerson(pool, 'mira@example.test', 'Mira Beispiel', password);
  const other = await seedPerson(pool, 'kim@example.test', 'Kim Beispiel', password);
  await pool.query("INSERT INTO events(id,title,location) VALUES (10,'Stadtfest','Musterhalle')");
  // The chosen day is 25 hours long in Berlin. Its second UTC boundary is 23:00.
  await pool.query(`INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility) VALUES
    (11,10,'Ende um Mitternacht','2099-10-24T21:00:00.000Z','2099-10-24T22:00:00.000Z',1,8000,'[]','[]','pool'),
    (12,10,'Über Mitternacht','2099-10-24T21:45:00.000Z','2099-10-24T22:30:00.000Z',1,8000,'[]','[]','pool'),
    (13,10,'Offener Funkdienst','2099-10-25T09:00:00.000Z','2099-10-25T10:00:00.000Z',1,8000,'[]','[]','pool'),
    (14,10,'Einladung spät am Abend','2099-10-25T22:15:00.000Z','2099-10-25T22:45:00.000Z',1,8000,'[]','[]','invite'),
    (15,10,'Beginn am Folgetag','2099-10-25T23:00:00.000Z','2099-10-26T00:00:00.000Z',1,8000,'[]','[]','pool'),
    (16,10,'Fremde Einladung','2099-10-25T15:00:00.000Z','2099-10-25T16:00:00.000Z',1,8000,'[]','[]','invite'),
    (17,10,'Unveröffentlichter Entwurf','2099-10-25T13:00:00.000Z','2099-10-25T14:00:00.000Z',1,8000,'[]','[]','draft'),
    (18,10,'Bestätigter Abbau','2099-10-26T09:00:00.000Z','2099-10-26T10:00:00.000Z',1,8000,'[]','[]','pool')`);
  await pool.query('INSERT INTO invitations(shift,person) VALUES (14,$1),(16,$2)', [person.id,other.id]);
  await pool.query("INSERT INTO responses(shift,person,status,answers) VALUES (18,$1,'assigned','[]')", [person.id]);

  const origin = 'http://127.0.0.1:41768';
  const handle = createCrewHandler(pool, pool, webConfig({ CREW_ORIGIN: origin }), 'Europe/Berlin');
  let cookie = '';
  const visit = (path: string, data?: FormFields) => handle(new Request(origin + path, {
    method: data ? 'POST' : 'GET', headers: { Origin: origin, ...(cookie ? { Cookie: cookie } : {}) },
    body: data && encodeForm(data),
  }));
  const login = await visit('/anmelden', { email: person.email, password });
  assert.equal(login.status, 303);
  cookie = login.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');

  const offers = (html: string) => html.split('<section id="schichten"')[1]?.split('</section>')[0] ?? '';
  const all = await (await visit('/')).text();
  assert.match(offers(all), /Ende um Mitternacht[^]*Über Mitternacht[^]*Offener Funkdienst[^]*Einladung spät am Abend[^]*Beginn am Folgetag/);

  const html = await (await visit('/?schichttag=2099-10-25')).text();
  const filtered = offers(html);
  assert.match(filtered, /name="schichttag"[^>]*value="2099-10-25"/);
  assert.match(filtered, /Über Mitternacht[^]*Offener Funkdienst[^]*Einladung spät am Abend/);
  assert.doesNotMatch(filtered, /Ende um Mitternacht|Beginn am Folgetag|Fremde Einladung|Unveröffentlichter Entwurf|Bestätigter Abbau/);
  assert.match(filtered, /href="\/schichten\/14\?schichttag=2099-10-25"/);
  assert.equal((await visit('/schichten/14')).status, 200);
  assert.match(html.split('<section id="schichten"')[0], /Bestätigter Abbau/);
  assert.match(html, /Erwartete Vergütung[^]*80,00/);

  assert.match(offers(await (await visit('/?schichttag=2099-10-27')).text()), /Keine offenen Schichtangebote für diesen Tag/);
  const invalid = offers(await (await visit('/?schichttag=2099-02-30')).text());
  assert.match(invalid, /<input(?=[^>]*aria-invalid="true")(?=[^>]*autofocus="")[^>]*name="schichttag"/);
  assert.match(invalid, /Gib ein gültiges Datum ein/);
  assert.match(invalid, /Offener Funkdienst/);
});
