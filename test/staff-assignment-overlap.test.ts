import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeTransaction, type Query } from '../src/server/db';
import { assign, respond, withdraw } from '../src/server/planning';
import { staffHome, shiftView } from '../src/views/staff';
import { createTestDatabase, seedPerson } from './runtime';

test('Angebot und Detail zeigen nur tatsächlich zeitgleiche eigene Einteilungen', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const mira = await seedPerson(pool, 'mira@example.test', 'Mira Nord', 'synthetic-overlap-view');
  const lena = await seedPerson(pool, 'lena@example.test', 'Lena West', 'synthetic-overlap-view');
  await pool.query("INSERT INTO events (id,title,location) VALUES (10,'Stadtfest West','Musterhalle')");
  await pool.query(`INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at) VALUES
    (11,10,'Eigener Aufbau','2099-10-24T21:30:00.000Z','2099-10-25T01:00:00.000Z',4,8000,'[]','[]','pool',NULL),
    (12,10,'Eigener Einlass','2099-10-25T01:00:00.000Z','2099-10-25T02:00:00.000Z',4,8000,'[]','[]','pool',NULL),
    (13,10,'Eigener Anschluss','2099-10-25T03:00:00.000Z','2099-10-25T04:00:00.000Z',4,8000,'[]','[]','pool',NULL),
    (14,10,'Eigene Rücknahme','2099-10-25T01:00:00.000Z','2099-10-25T02:00:00.000Z',4,8000,'[]','[]','pool','2099-10-12T12:00:00.000Z'),
    (15,10,'Eigenes Interesse','2099-10-25T01:00:00.000Z','2099-10-25T02:00:00.000Z',4,8000,'[]','[]','pool',NULL),
    (16,10,'Eigene Platzfreigabe','2099-10-25T01:00:00.000Z','2099-10-25T02:00:00.000Z',4,8000,'[]','[]','invite',NULL),
    (20,10,'Zielangebot','2099-10-25T00:30:00.000Z','2099-10-25T03:00:00.000Z',4,8000,'[]','[]','pool',NULL),
    (21,10,'Fremde Einladung','2099-10-25T01:00:00.000Z','2099-10-25T02:00:00.000Z',4,8000,'[]','[]','invite',NULL),
    (22,10,'Fremde Einteilung','2099-10-25T00:30:00.000Z','2099-10-25T02:00:00.000Z',4,8000,'[]','[]','invite',NULL),
    (23,10,'Entwurf','2099-10-25T00:30:00.000Z','2099-10-25T03:00:00.000Z',4,8000,'[]','[]','draft',NULL)`);
  await pool.query('INSERT INTO invitations (shift,person) VALUES (21,$1),(22,$1)', [lena.id]);
  await pool.query("UPDATE shifts SET locked_event_title='Bisheriges Stadtfest' WHERE id=11");
  await pool.query(`INSERT INTO responses (shift,person,status,answers,released_by_dispo) VALUES
    (11,$1,'assigned','[]',0),(12,$1,'assigned','[]',0),(13,$1,'assigned','[]',0),(14,$1,'assigned','[]',0),
    (15,$1,'interested','[]',0),(16,$1,'withdrawn','[]',1),(22,$2,'assigned','[]',0)`, [mira.id, lena.id]);
  const user = { ...mira, status: 'active' as const };
  const time = new Date('2099-10-25T00:15:00.000Z');
  const portal = await staffHome(pool, user, 'Europe/Berlin', { formContext: 'synthetic-context' }, time);
  assert.match(portal, /id="einteilungen"[^>]*>.*Als Nächstes.*Eigener Aufbau/s);
  const offers = portal.split('id="schichten"')[1].split('</section>')[0];
  const ownOffer = offers.split('Stadtfest West · Zielangebot')[1];
  assert.match(ownOffer, /Du bist zeitgleich bereits eingeteilt.*Bisheriges Stadtfest · Eigener Aufbau.*Eigener Einlass.*href="#einteilungen">Meine Einteilungen ansehen/s);
  assert.doesNotMatch(offers, /Fremde Einladung|Fremde Einteilung|Entwurf|Eigener Anschluss|Eigene Rücknahme|Eigenes Interesse|Eigene Platzfreigabe/);
  const detail = (db: Query = pool) => shiftView(db, user, 20, 'Europe/Berlin', 'synthetic-context', {
    filters: { day: '2099-10-25', location: 'Musterhalle', invalidDay: false },
    readingTime: time.toISOString(),
  });
  const view = await detail();
  assert.match(view ?? '', /Bisheriges Stadtfest · Eigener Aufbau.*Eigener Einlass.*href="\/\?schichttag=2099-10-25&amp;ort=Musterhalle#einteilungen">Meine Einteilungen ansehen/s);
  assert.doesNotMatch(view ?? '', /Fremde Einteilung|Eigener Anschluss|Eigene Rücknahme|Eigenes Interesse|Eigene Platzfreigabe/);
  assert.equal(await shiftView(pool, user, 21, 'Europe/Berlin', 'synthetic-context'), null);
  const self = await shiftView(pool, user, 11, 'Europe/Berlin', 'synthetic-context', { readingTime: time.toISOString() });
  assert.ok(self);
  assert.doesNotMatch(self, /Du bist zeitgleich bereits eingeteilt\./);
  await writeTransaction(pool, db => respond(db, 20, mira.id, 0, [], 'Europe/Berlin', null));
  await assert.rejects(writeTransaction(pool, db => assign(db, 20, mira.id, 1, 'Europe/Berlin', 1)), /zeitgleich bereits eingeteilt/);
  assert.equal((await pool.query('SELECT status FROM responses WHERE shift=20 AND person=$1', [mira.id])).rows[0].status, 'interested');
  let interrupted = false;
  const query = async (sql: string, values: unknown[] = []) => {
    const result = await pool.query(sql, values);
    if (!interrupted && sql.includes('row_to_json(r) AS reply')) {
      interrupted = true;
      await writeTransaction(pool, db => withdraw(db, 11, mira.id, 1, 'assigned'));
    }
    return result;
  };
  assert.match(await detail({ query: query as Query['query'] }) ?? '', /Eigener Aufbau/);
  assert.ok(interrupted);
  const updated = await detail();
  assert.doesNotMatch(updated ?? '', /Eigener Aufbau/);
  assert.match(updated ?? '', /Eigener Einlass/);
});
