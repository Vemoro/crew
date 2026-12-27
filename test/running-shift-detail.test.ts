import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeTransaction } from '../src/server/db';
import { correctEvent } from '../src/server/planning';
import { staffHome, shiftView } from '../src/views/staff';
import { createHttpTest, encodeForm, seedPerson } from './runtime';

test('Eigene laufende Schichten behalten einen lesenden Detailzugriff bis zum Ende', async t => {
  const database = await createHttpTest(t);
  const db = database.pool;
  const password = 'synthetic-running-detail-password';
  const owner = await seedPerson(db, 'mira@example.test', 'Mira Nord', password);
  const other = await seedPerson(db, 'leni@example.test', 'Leni West', password);
  const outsider = await seedPerson(db, 'andi@example.test', 'Andi Süd', password);
  const starts = '2026-01-03T08:00:00.000Z';
  const ends = '2099-01-03T12:00:00.000Z';
  await db.query("INSERT INTO events (id,title,location,instructions) VALUES (10,'Stadtfest West','Musterhalle','Treffpunkt Tor 4')");
  await db.query(`INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at) VALUES
    (11,10,'Aufbau',$1,$2,2,8000,'[{"name":"funk","timing":"assign"}]','["Tor?"]','pool',NULL),
    (12,10,'Einlass',$1,$2,2,8000,'[]','[]','invite',NULL),
    (13,10,'Abbau',$1,$2,2,8000,'[]','[]','pool',$3),
    (14,10,'Sicherung',$1,$2,2,8000,'[]','[]','pool',NULL),
    (15,10,'Ausgabe',$1,$2,2,8000,'[]','[]','pool',NULL)`, [starts, ends, '2026-01-02T18:00:00.000Z']);
  await db.query('INSERT INTO invitations(shift,person) VALUES (12,$1),(12,$2)', [owner.id,other.id]);
  await db.query(`INSERT INTO responses (shift,person,status,answers,released_by_dispo) VALUES
    (11,$1,'assigned','["Tor 4"]',0),(12,$1,'assigned','[]',0),(13,$1,'assigned','[]',0),
    (14,$1,'withdrawn','[]',1),(15,$1,'withdrawn','[]',0),(11,$2,'interested','[]',0),(12,$2,'interested','[]',0)`, [owner.id, other.id]);

  const timezone='Europe/Berlin';
  const formContext='synthetic-form-context';
  const view=(person: typeof owner,id: number,time: Date) => shiftView(db,person,id,timezone,formContext,{ readingTime: time });
  const before = await view(owner,11,new Date(Date.parse(starts)-1));
  assert.match(before ?? '', /Meine Antworten/);
  assert.match(before ?? '', /Vor der Einteilung erforderlich<\/h2><p>funk/);
  await writeTransaction(db, tx => correctEvent(tx,10,1,'Anderer Ort','Anderer Treffpunkt'));
  const snapshot = (await db.query('SELECT * FROM responses ORDER BY shift,person')).rows;
  for (const id of [11,12]) {
    const running = await view(owner,id,new Date(starts));
    assert.match(running ?? '', /Musterhalle[\s\S]+Eingeteilt[\s\S]+Läuft[\s\S]+Treffpunkt Tor 4/);
    assert.doesNotMatch(running ?? '', /Anderer Ort|Meine Antworten|Vor der Bewerbung|Vor der Einteilung|action="\/(interesse|absagen)"/);
    assert.match(await view(owner,id,new Date(Date.parse(ends)-1)) ?? '', /Treffpunkt Tor 4/);
    assert.equal(await view(owner,id,new Date(ends)),null);
    assert.equal(await view(other,id,new Date(starts)),null);
  }
  for (const id of [13,14,15]) assert.equal(await view(owner,id,new Date(starts)),null);
  const portal = await staffHome(db,{...owner,status:'active'},timezone,{formContext},new Date(starts));
  assert.match(portal,/id="einteilungen"[\s\S]*href="\/schichten\/11"/);
  assert.match(portal,/Treffpunkt Tor 4/);
  assert.doesNotMatch(portal,/action="\/absagen"/);
  const origin = await database.start();
  const visit = (path: string, cookie = '') => fetch(origin + path, { redirect: 'manual', proxy: false, headers: { Cookie: cookie } });
  const loginPage = await visit('/anmelden?schicht=11');
  assert.equal(loginPage.status,200);
  const loginHtml = await loginPage.text();
  assert.match(loginHtml,/name="schicht" value="11"/);
  assert.doesNotMatch(loginHtml,/Treffpunkt Tor 4|Musterhalle/);
  async function login(email: string) {
    const response = await fetch(origin + '/anmelden', {
      method:'POST', headers:{ origin }, redirect:'manual', proxy:false, body:encodeForm({ email, password, schicht:11 }),
    });
    assert.equal(response.status,303);
    assert.equal(response.headers.get('location'),'/schichten/11');
    const cookie = response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
    assert.ok(cookie);
    return cookie;
  }
  const signedOut = await visit('/schichten/11');
  assert.equal(signedOut.status,303);
  assert.equal(signedOut.headers.get('location'),'/anmelden?schicht=11');
  assert.doesNotMatch(await signedOut.text(), /Treffpunkt Tor 4/);
  const personal = await login(owner.email);
  const interested = await login(other.email);
  const unrelated = await login(outsider.email);
  for (const id of [11,12]) {
    const detail = await visit(`/schichten/${id}`,personal);
    assert.equal(detail.status,200);
    assert.match(await detail.text(),/Treffpunkt Tor 4/);
    assert.match(detail.headers.get('cache-control') ?? '', /no-store/);
    for (const cookie of [interested, unrelated]) {
      const hidden = await visit(`/schichten/${id}`,cookie);
      assert.equal(hidden.status,404);
      assert.doesNotMatch(await hidden.text(),/Treffpunkt Tor 4|Musterhalle/);
    }
  }
  const returned = await visit('/schichten/13',personal);
  assert.equal(returned.status,200);
  assert.match(await returned.text(),/Schicht zurückgenommen/);
  for (const id of [14,15]) assert.equal((await visit(`/schichten/${id}`,personal)).status,404);
  assert.deepEqual((await db.query('SELECT * FROM responses ORDER BY shift,person')).rows,snapshot);
});
