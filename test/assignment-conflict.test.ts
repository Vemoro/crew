import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeTransaction } from '../src/server/db';
import { assign, releasePlace } from '../src/server/planning';
import { adminHome } from '../src/views/admin';
import { staffHome } from '../src/views/staff';
import { createTestDatabase, seedPerson } from './runtime';

test('Dispo erkennt bestehende Überschneidungen und der Schreibpfad prüft den aktuellen Stand', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const password = 'synthetic-assignment-conflict';
  const admin = await seedPerson(pool, 'dispo@example.test', 'Dispo', password, 'admin');
  const staff = await seedPerson(pool, 'mira@example.test', 'Mira Nord', password);
  const other = await seedPerson(pool, 'leni@example.test', 'Leni Süd', password);
  await pool.query("INSERT INTO events (id,title,location) VALUES (1,'Stadtfest','Musterhalle')");
  await pool.query(`INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at) VALUES
    (1,1,'Abenddienst','2099-01-03T11:00:00.000Z','2099-01-03T13:00:00.000Z',2,8000,'[]','[]','pool',NULL),
    (2,1,'Zeitgleich','2099-01-03T10:00:00.000Z','2099-01-03T12:00:00.000Z',1,6000,'[]','[]','pool',NULL),
    (3,1,'Direkt davor','2099-01-03T09:00:00.000Z','2099-01-03T11:00:00.000Z',1,6000,'[]','[]','pool',NULL),
    (4,1,'Zurückgenommen','2099-01-03T10:00:00.000Z','2099-01-03T12:00:00.000Z',1,6000,'[]','[]','pool','2098-01-01T00:00:00.000Z')`);
  await pool.query(`INSERT INTO responses (shift,person,status,answers) VALUES
    (1,$1,'interested','[]'),(2,$1,'assigned','[]'),(3,$1,'assigned','[]'),(4,$1,'assigned','[]'),
    (1,$2,'interested','[]'),(2,$2,'interested','[]')`, [staff.id, other.id]);
  const timezone = 'Europe/Berlin';
  const response = async (name: string) => {
    const body = await adminHome(pool, admin, timezone, 'synthetic-context', 'synthetic-secret');
    const target = body.split('id="shift-1"')[1].split('class="shift"')[0];
    return target.split(`<li><strong>${name}</strong>`)[1].split('</li>')[0];
  };
  const notice = 'Die Person ist zeitgleich bereits eingeteilt.';
  assert.match(await response('Mira Nord'), new RegExp(notice.replace('.', '\\.')));
  const blocked = await response('Mira Nord');
  assert.match(blocked, /href="#shift-2">Zur überschneidenden Schicht/);
  assert.match(blocked, /aria-disabled="true" aria-describedby="assignment-conflict-1-\d+">Besetzung bestätigen/);
  assert.doesNotMatch(blocked, /action="\/dispo\/einteilen"/);
  assert.match(await response('Leni Süd'), /Besetzung bestätigen/);
  assert.doesNotMatch(await staffHome(pool, { ...staff, status: 'active' }, timezone, { formContext: 'synthetic-context' }),
    /Die Person ist zeitgleich bereits eingeteilt|Leni Süd/);

  await writeTransaction(pool, db => releasePlace(db, 2, staff.id, 1));
  assert.match(await response('Mira Nord'), /Besetzung bestätigen/);
  await writeTransaction(pool, db => assign(db, 2, other.id, 1, timezone));
  await assert.rejects(() => writeTransaction(pool, db => assign(db, 1, other.id, 1, timezone)), /zeitgleich bereits eingeteilt/);
  assert.match(await response('Leni Süd'), /zeitgleich bereits eingeteilt/);
  await writeTransaction(pool, db => assign(db, 1, staff.id, 1, timezone));
  assert.deepEqual((await pool.query('SELECT person,status FROM responses WHERE shift=1 ORDER BY person')).rows,
    [{ person: staff.id, status: 'assigned' }, { person: other.id, status: 'interested' }]);
});

test('Dispo erklärt offene Interessen an vollen künftigen Schichten einmal je Schicht', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const password = 'synthetic-assignment-capacity';
  const admin = await seedPerson(pool, 'dispo@example.test', 'Dispo', password, 'admin');
  const booked = await seedPerson(pool, 'kim@example.test', 'Kim Nord', password);
  const eligible = await seedPerson(pool, 'mira@example.test', 'Mira Süd', password);
  const overlap = await seedPerson(pool, 'leni@example.test', 'Leni West', password);
  await pool.query(`INSERT INTO events (id,title,location) VALUES (10,'Stadtfest West','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at,anonymous_assigned)
    VALUES (11,10,'Aufbau','2099-01-03T11:00:00.000Z','2099-01-03T13:00:00.000Z',1,8000,'[]','[]','pool',NULL,0),
      (12,10,'Einlass','2099-01-03T11:30:00.000Z','2099-01-03T13:00:00.000Z',1,8000,'[]','[]','pool',NULL,0),
      (13,10,'Altbestand','2099-01-04T11:00:00.000Z','2099-01-04T13:00:00.000Z',1,8000,'[]','[]','pool',NULL,1),
      (14,10,'Laufende Schicht','2020-01-03T11:30:00.000Z','2099-01-03T13:00:00.000Z',1,8000,'[]','[]','pool',NULL,1),
      (15,10,'Zurückgenommen','2099-01-03T11:30:00.000Z','2099-01-03T13:00:00.000Z',1,8000,'[]','[]','pool','2020-01-01',1)`);
  await pool.query(`INSERT INTO responses (shift,person,status,answers) VALUES
    (11,$1,'assigned','[]'),(11,$2,'interested','[]'),(11,$3,'interested','[]'),(12,$3,'assigned','[]'),
    (13,$2,'interested','[]'),(14,$2,'interested','[]'),(15,$2,'interested','[]')`, [booked.id, eligible.id, overlap.id]);
  const timezone = 'Europe/Berlin';
  const html = () => adminHome(pool, admin, timezone, 'synthetic-context', 'synthetic-secret');
  const card = (markup: string, shift: number) => markup.split(`id="shift-${shift}"`)[1].split('class="shift"')[0];
  const hint = /Alle Plätze sind belegt\. Es liegen Interessen für eine mögliche Nachbesetzung vor\./g;
  const before = await html();
  for (const shift of [11, 13]) assert.equal(card(before, shift).match(hint)?.length, 1);
  for (const shift of [12, 14, 15]) assert.doesNotMatch(card(before, shift), hint);
  assert.match(card(before, 11), /Die Person ist zeitgleich bereits eingeteilt/);
  for (const shift of [11, 13]) await assert.rejects(() => writeTransaction(pool,
    db => assign(db, shift, eligible.id, 1, timezone)), /Alle Plätze sind bereits besetzt/);

  await writeTransaction(pool, db => releasePlace(db, 11, booked.id, 1));
  const after = card(await html(), 11);
  assert.doesNotMatch(after, hint);
  assert.match(after, /Die Person ist zeitgleich bereits eingeteilt/);
  await assert.rejects(() => writeTransaction(pool, db => assign(db, 11, overlap.id, 1, timezone)),
    /zeitgleich bereits eingeteilt/);
  await writeTransaction(pool, db => assign(db, 11, eligible.id, 1, timezone));
  assert.doesNotMatch(await staffHome(pool, { ...eligible, status: 'active' }, timezone,
    { formContext: 'synthetic-context' }), hint);
});
