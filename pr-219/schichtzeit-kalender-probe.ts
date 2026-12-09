import assert from 'node:assert/strict';
import { createTestDatabase, seedPerson, startDynamicTestServer, stopTestServer, encodeForm } from '../crew-kalender/test/runtime';
import { writeTransaction } from '../crew-kalender/src/server/db';
import { assign, cancelShift, respond } from '../crew-kalender/src/server/planning';
const db = await createTestDatabase();
const password = 'synthetic-calendar-successor';
let app: Awaited<ReturnType<typeof startDynamicTestServer>>['app'] | undefined;
try {
  const person = await seedPerson(db.pool, 'mira@example.test', 'Mira Beispiel', password);
  await db.pool.query(`INSERT INTO events (id,title,location) VALUES (10,'Stadtfest West','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    VALUES (11,10,'Aufbau vorher','2099-01-03T11:00:00.000Z','2099-01-03T13:00:00.000Z',2,8000,'[]','[]','pool'),
      (12,10,'Aufbau neuer Termin','2099-01-04T11:00:00.000Z','2099-01-04T13:00:00.000Z',2,8000,'[]','[]','pool')`);
  await db.pool.query("INSERT INTO responses (shift,person,status,answers) VALUES (11,$1,'assigned','[]')", [person.id]);
  const endpoint = await startDynamicTestServer(db.url);
  app = endpoint.app;
  const login = await fetch(endpoint.origin+'/anmelden', { method:'POST', redirect:'manual', headers:{Origin:endpoint.origin},
    body:encodeForm({ email:'mira@example.test',password }) });
  assert.equal(login.status,303);
  const cookie = login.headers.get('set-cookie')!.split(';')[0];
  const get = (shift: number) => fetch(`${endpoint.origin}/schichten/${shift}/kalender.ics`, { redirect:'manual', headers:{Cookie:cookie} });
  const initial = await get(11);
  assert.equal(initial.status, 200);
  const bytes = await initial.text();
  assert.match(bytes, /DTSTART:20990103T110000Z/);
  assert.equal((await get(12)).status, 404);
  await writeTransaction(db.pool, tx => cancelShift(tx, 11, 1));
  assert.equal((await get(11)).status, 404);
  await writeTransaction(db.pool, tx => respond(tx, 12, person.id, 0, [], 'Europe/Berlin'));
  await writeTransaction(db.pool, tx => assign(tx, 12, person.id, 1, 'Europe/Berlin'));
  const successor = await get(12);
  assert.equal(successor.status, 200);
  const newBytes = await successor.text();
  assert.match(newBytes, /DTSTART:20990104T110000Z/);
  assert.notEqual(newBytes.match(/^UID:(.+)$/m)?.[1], bytes.match(/^UID:(.+)$/m)?.[1]);
  assert.match(bytes, /DTSTART:20990103T110000Z/);
  console.log('Kalenderprobe erfolgreich: alter Abruf 404, neuer Abruf erst nach erneuter Einteilung und mit eigener Kennung und Uhrzeit, alte Datei bleibt statisch.');
} finally {
  try { await stopTestServer(app); } finally { await db.close(); }
}
