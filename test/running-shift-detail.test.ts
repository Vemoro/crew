import assert from 'node:assert/strict';
import { test } from 'node:test';
import { correctEvent } from '../src/server/planning';
import { staffHome, shiftView } from '../src/views/staff';
import { createTestDatabase, seedPerson } from './runtime';

test('Eigene laufende Schichten behalten einen lesenden Detailzugriff bis zum Ende', async t => {
  const database = await createTestDatabase();
  t.after(database.close);
  const db = database.pool;
  const owner = await seedPerson(db, 'mira@example.test', 'Mira Nord', 'synthetic-running-detail-password');
  const other = await seedPerson(db, 'leni@example.test', 'Leni West', 'synthetic-running-detail-password');
  const starts = '2026-01-03T08:00:00.000Z';
  const ends = '2099-01-03T12:00:00.000Z';
  await db.query("INSERT INTO events (id,title,location,instructions) VALUES (10,'Stadtfest West','Musterhalle','Treffpunkt Tor 4')");
  await db.query(`INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at) VALUES
    (11,10,'Aufbau',$1,$2,2,8000,'[]','["Tor?"]','pool',NULL),
    (12,10,'Einlass',$1,$2,2,8000,'[]','[]','invite',NULL),
    (13,10,'Abbau',$1,$2,2,8000,'[]','[]','pool',$3),
    (14,10,'Sicherung',$1,$2,2,8000,'[]','[]','pool',NULL),
    (15,10,'Ausgabe',$1,$2,2,8000,'[]','[]','pool',NULL)`, [starts, ends, '2026-01-02T18:00:00.000Z']);
  await db.query('INSERT INTO invitations VALUES (12,$1)', [owner.id]);
  await db.query(`INSERT INTO responses (shift,person,status,answers,released_by_dispo) VALUES
    (11,$1,'assigned','["Tor 4"]',0),(12,$1,'assigned','[]',0),(13,$1,'assigned','[]',0),
    (14,$1,'withdrawn','[]',1),(15,$1,'withdrawn','[]',0),(11,$2,'interested','[]',0)`, [owner.id, other.id]);

  const timezone='Europe/Berlin';
  const formContext='synthetic-form-context';
  const view=(person: typeof owner,id: number,time: Date) => shiftView(db,person,id,timezone,formContext,undefined,time);
  const before = await view(owner,11,new Date(Date.parse(starts)-1));
  assert.match(before ?? '', /Meine Antworten/);
  await correctEvent(db,10,1,'Anderer Ort','Anderer Treffpunkt');
  const snapshot = (await db.query('SELECT * FROM responses ORDER BY shift,person')).rows;
  for (const id of [11,12]) {
    const running = await view(owner,id,new Date(starts));
    assert.match(running ?? '', /Musterhalle[\s\S]+Eingeteilt[\s\S]+Läuft[\s\S]+Treffpunkt Tor 4/);
    assert.doesNotMatch(running ?? '', /Anderer Ort|Meine Antworten|Vor der Bewerbung|Vor der Einteilung|action="\/(interesse|absagen)"/);
    assert.equal(await view(owner,id,new Date(ends)),null);
    assert.equal(await view(other,id,new Date(starts)),null);
  }
  for (const id of [13,14,15]) assert.equal(await view(owner,id,new Date(starts)),null);
  const portal = await staffHome(db,{...owner,status:'active'},timezone,{formContext},new Date(starts));
  assert.match(portal,/id="naechste-schichten"[\s\S]*href="\/schichten\/11"/);
  assert.match(portal,/Treffpunkt Tor 4/);
  assert.doesNotMatch(portal,/action="\/absagen"/);
  assert.deepEqual((await db.query('SELECT * FROM responses ORDER BY shift,person')).rows,snapshot);
});
