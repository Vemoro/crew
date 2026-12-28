import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeTransaction } from '../src/server/db';
import { assign, correctShiftCapacity, releasePlace } from '../src/server/planning';
import { adminHome, adminShiftPage } from '../src/views/admin';
import { staffHome } from '../src/views/staff';
import { createTestDatabase, seedPerson } from './runtime';

const notice = /Es liegen Interessen vor\. Alle Plätze sind besetzt\./g;

function card(html: string, id: number) {
  const match = html.split(`id="shift-${id}"`)[1]?.split(/id="shift-\d+"|<\/article>/)[0];
  assert.ok(match);
  return match;
}

test('Dispo erklärt offene Interessen nur bei künftigen vollen Schichten', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const password = 'synthetic-full-shift-password';
  const admin = await seedPerson(pool, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
  const assigned = await seedPerson(pool, 'andi@example.test', 'Andi Beispiel', password);
  const overlap = await seedPerson(pool, 'mira@example.test', 'Mira Beispiel', password);
  const eligible = await seedPerson(pool, 'leni@example.test', 'Leni Beispiel', password);
  const blocked = await seedPerson(pool, 'noa@example.test', 'Noa Beispiel', password);
  await pool.query('UPDATE people SET access_suspended=1 WHERE id=$1', [blocked.id]);
  await pool.query("INSERT INTO events(id,title,location) VALUES (10,'Stadtfest','Musterhalle')");
  await pool.query(`INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility,anonymous_assigned,cancelled_at) VALUES
    (11,10,'Aufbau','2099-06-15T10:00:00Z','2099-06-15T12:00:00Z',1,8000,'[{"name":"Funk","timing":"assign"}]','[]','pool',0,NULL),
    (12,10,'Altbestand','2099-06-16T10:00:00Z','2099-06-16T12:00:00Z',1,5000,'[]','[]','invite',1,NULL),
    (13,10,'Empfang','2099-06-15T11:00:00Z','2099-06-15T13:00:00Z',1,5000,'[]','[]','pool',0,NULL),
    (14,10,'Zurückgenommen','2099-06-15T10:00:00Z','2099-06-15T12:00:00Z',1,5000,'[]','[]','pool',1,'2098-01-01T10:00:00Z'),
    (15,10,'Gerade begonnen','2099-06-14T08:00:00Z','2099-06-14T10:00:00Z',1,5000,'[]','[]','pool',1,NULL),
    (16,10,'Entwurf','2099-06-20T08:00:00Z','2099-06-20T10:00:00Z',1,5000,'[]','[]','draft',1,NULL)`);
  await pool.query(`INSERT INTO responses (shift,person,status,answers) VALUES
    (11,$1,'assigned','[]'),(11,$2,'interested','[]'),(11,$3,'interested','[]'),(11,$4,'interested','[]'),
    (12,$3,'interested','[]'),(13,$2,'assigned','[]'),(14,$3,'interested','[]'),(15,$3,'interested','[]'),
    (16,$3,'interested','[]')`, [assigned.id,overlap.id,eligible.id,blocked.id]);
  await pool.query('INSERT INTO invitations (shift,person) VALUES (12,$1)', [eligible.id]);
  await pool.query("INSERT INTO qualifications (id,person,name,valid_until,verified) VALUES (1,$1,'Funk','2099-06-30',1),(2,$2,'Funk','2099-06-30',1),(3,$3,'Funk','2099-06-30',1)",
    [assigned.id,overlap.id,eligible.id]);
  const timezone = 'Europe/Berlin';
  const context = 'synthetic-full-shift-context';
  const now = new Date('2099-06-14T08:00:00Z');
  const render = () => adminHome(pool, admin, timezone, context, context, undefined, undefined, undefined, undefined, now);
  const readReplies = () => pool.query('SELECT * FROM responses ORDER BY shift,person').then(result => result.rows);
  const replies = await readReplies();
  const full = await render();
  assert.equal(card(full,11).match(notice)?.length, 1);
  assert.equal(card(full,12).match(notice)?.length, 1);
  const detail = () => adminShiftPage(pool, admin, timezone, context, { shift: 12 }, undefined, now);
  assert.equal(card(await detail() ?? '',12).match(notice)?.length, 1);
  assert.match(card(full,11), /Die Person ist zeitgleich bereits eingeteilt\./);
  assert.match(card(full,11), /Fehlende Nachweise: Funk/);
  assert.match(card(full,11), /Zugang gesperrt\. Eine Einteilung ist derzeit nicht möglich\./);
  for (const id of [11,12]) assert.doesNotMatch(card(full,id), /Besetzung bestätigen/);
  for (const id of [13,15,16]) assert.equal(card(full,id).match(notice), null);
  const history = await adminShiftPage(pool, admin, timezone, context, { event: 10, history: true }, undefined, now);
  assert.equal(card(history ?? '',14).match(notice), null);
  const personal = await staffHome(pool, eligible, timezone, { formContext: context }, now);
  assert.equal(personal.match(notice), null);
  await assert.rejects(writeTransaction(pool, db => assign(db, 11, eligible.id, 1, timezone, 1)), /Alle Plätze sind bereits besetzt/);
  await assert.rejects(writeTransaction(pool, db => assign(db, 12, eligible.id, 1, timezone, 1)), /Alle Plätze sind bereits besetzt/);
  assert.deepEqual(await readReplies(), replies);

  await writeTransaction(pool, db => correctShiftCapacity(db, 12, 1, 2));
  assert.equal(card(await render(),12).match(notice), null);
  assert.equal(card(await detail() ?? '',12).match(notice), null);
  assert.match(card(await detail() ?? '',12), /Besetzung bestätigen: Leni Beispiel/);
  await writeTransaction(pool, db => correctShiftCapacity(db, 12, 2, 1));
  assert.equal(card(await render(),12).match(notice)?.length, 1);
  assert.equal(card(await detail() ?? '',12).match(notice)?.length, 1);
  assert.deepEqual(await readReplies(), replies);

  await writeTransaction(pool, db => releasePlace(db, 11, assigned.id, 1));
  const free = card(await render(),11);
  assert.equal(free.match(notice), null);
  assert.match(free, /Besetzung bestätigen: Leni Beispiel/);
  assert.match(free, /aria-disabled="true".*Besetzung bestätigen/);
  assert.match(free, /Die Person ist zeitgleich bereits eingeteilt\./);
  assert.match(free, /Fehlende Nachweise: Funk/);
  assert.match(free, /Zugang gesperrt\. Eine Einteilung ist derzeit nicht möglich\./);
  await writeTransaction(pool, db => assign(db, 11, eligible.id, 1, timezone, 2));
  assert.equal(card(await render(),11).match(notice)?.length, 1);
});
