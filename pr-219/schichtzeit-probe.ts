import assert from 'node:assert/strict';
import { createTestDatabase, encodeForm, seedPerson, startDynamicTestServer, stopTestServer } from '../crew-main/test/runtime';
import { writeTransaction } from '../crew-main/src/server/db';
import { assign, canSee, cancelShift, inviteToShift, releasePlace, respond, shiftQuery, type Shift } from '../crew-main/src/server/planning';

const db = await createTestDatabase();
const password = 'synthetic-reschedule-probe';
const timezone = 'Europe/Berlin';
let app: Awaited<ReturnType<typeof startDynamicTestServer>>['app'] | undefined;
try {
  const mira = await seedPerson(db.pool, 'mira@example.test', 'Mira Beispiel', password);
  const kim = await seedPerson(db.pool, 'kim@example.test', 'Kim Beispiel', password);
  await seedPerson(db.pool, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
  await db.pool.query(`INSERT INTO events (id,title,location) VALUES (10,'Stadtfest West','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility,anonymous_assigned)
      VALUES (11,10,'Aufbau vorher','2099-01-03T11:00:00.000Z','2099-01-03T13:00:00.000Z',3,8000,'[]','[]','pool',1),
        (12,10,'Einlass parallel','2099-01-04T11:00:00.000Z','2099-01-04T13:00:00.000Z',1,6000,'[]','[]','pool',0),
        (13,10,'Aufbau neuer Termin','2099-01-04T12:00:00.000Z','2099-01-04T14:00:00.000Z',3,8000,
          '[{"name":"staplerschein","timing":"assign"}]','[]','pool',0),
        (14,10,'Technik neuer Termin','2099-01-05T14:00:00.000Z','2099-01-05T16:00:00.000Z',2,8000,'[]','[]','invite',0),
        (15,10,'Technik vorher','2099-01-05T11:00:00.000Z','2099-01-05T13:00:00.000Z',2,8000,'[]','[]','invite',0)`);
  await db.pool.query(`INSERT INTO responses (shift,person,status,answers)
    VALUES (11,$1,'assigned','[]'),(12,$1,'assigned','[]'),(11,$2,'interested','[]')`, [mira.id,kim.id]);
  await db.pool.query("INSERT INTO qualifications (id,person,name,valid_until,verified) VALUES (1,$1,'staplerschein','2099-01-03',1)", [mira.id]);
  const endpoint = await startDynamicTestServer(db.url);
  app = endpoint.app;
  const login = async (email: string) => {
    const response = await fetch(endpoint.origin + '/anmelden', { method:'POST', redirect:'manual',
      headers:{ Origin:endpoint.origin }, body:encodeForm({ email,password }) });
    assert.equal(response.status, 303);
    return response.headers.get('set-cookie')!.split(';')[0];
  };
  const read = (path: string, cookie: string) => fetch(endpoint.origin + path, { redirect:'manual', headers:{ Cookie:cookie } });
  const miraSession = await login('mira@example.test');
  const kimSession = await login('kim@example.test');
  const adminSession = await login('dispo@example.test');
  const shift = async (id: number) => (await db.pool.query<Shift>(shiftQuery + ' WHERE s.id=$1', [id])).rows[0];
  const pay = async () => Number((await db.pool.query(`SELECT sum(s.cents) AS cents FROM shifts s JOIN responses r ON r.shift=s.id
    WHERE r.person=$1 AND r.status='assigned' AND s.cancelled_at IS NULL AND s.ends>$2`, [mira.id,new Date().toISOString()])).rows[0].cents);
  assert.equal(await pay(), 14000);
  const old = await shift(11);
  assert.equal(old.filled, 2);
  assert.equal(await canSee(db.pool, old, kim.id), true);
  assert.equal((await read('/schichten/11', miraSession)).status, 200);
  await writeTransaction(db.pool, tx => cancelShift(tx, 11, old.placement_revision));
  assert.equal(await pay(), 6000);
  assert.equal(await canSee(db.pool, await shift(11), kim.id), false);
  assert.equal((await shift(11)).filled, 2);
  assert.equal((await read('/schichten/11', miraSession)).status, 404);
  assert.equal((await read('/schichten/11', kimSession)).status, 404);
  const miraHome = await (await read('/', miraSession)).text();
  const oldPortalCard = /<h3>Stadtfest West · Aufbau vorher<\/h3>.*?<\/li>/s.exec(miraHome)?.[0];
  assert.match(oldPortalCard ?? '', /Schicht zurückgenommen/);
  assert.doesNotMatch(oldPortalCard ?? '', /Schicht ansehen/);
  const oldAdminCard = /id="shift-11".*?<\/article>/s.exec(await (await read('/dispo', adminSession)).text())?.[0];
  assert.match(oldAdminCard ?? '', /Mira Beispiel/);
  assert.doesNotMatch(oldAdminCard ?? '', /2 von 3 Plätzen besetzt/);
  await assert.rejects(writeTransaction(db.pool, tx => respond(tx, 11, kim.id, 0, [], timezone)), /nicht verfügbar/);
  await assert.rejects(writeTransaction(db.pool, tx => assign(tx, 11, kim.id, 1, timezone)), /nicht mehr zur Besetzung/);
  assert.equal((await shift(13)).filled, 0);
  await writeTransaction(db.pool, tx => respond(tx, 13, mira.id, 0, [], timezone));
  await assert.rejects(writeTransaction(db.pool, tx => assign(tx, 13, mira.id, 1, timezone)), /Fehlende geprüfte Qualifikationen/);
  await db.pool.query("UPDATE qualifications SET valid_until='2099-01-04' WHERE person=$1", [mira.id]);
  await assert.rejects(writeTransaction(db.pool, tx => assign(tx, 13, mira.id, 1, timezone)), /zeitgleich bereits eingeteilt/);
  await writeTransaction(db.pool, tx => releasePlace(tx, 12, mira.id, 1));
  await writeTransaction(db.pool, tx => assign(tx, 13, mira.id, 1, timezone));
  assert.equal(await pay(), 8000);
  await writeTransaction(db.pool, tx => inviteToShift(tx, 15, kim.id));
  assert.equal(await canSee(db.pool, await shift(15), kim.id), true);
  assert.equal((await read('/schichten/15', kimSession)).status, 200);
  await writeTransaction(db.pool, async tx => cancelShift(tx, 15, (await shift(15)).placement_revision));
  assert.equal(await canSee(db.pool, await shift(15), kim.id), false);
  assert.equal((await read('/schichten/15', kimSession)).status, 404);
  assert.match(await (await read('/', kimSession)).text(), /Technik vorher<\/h3>[^]*?Schicht zurückgenommen/);
  assert.match(await (await read('/dispo', adminSession)).text(), /Technik vorher[\s\S]*Eingeladen: Kim Beispiel/);
  assert.equal(await canSee(db.pool, await shift(14), kim.id), false);
  await writeTransaction(db.pool, tx => inviteToShift(tx, 14, kim.id));
  assert.equal(await canSee(db.pool, await shift(14), kim.id), true);
  assert.equal(await canSee(db.pool, await shift(14), mira.id), false);
  await db.pool.query("UPDATE shifts SET starts=$1 WHERE id=14", [new Date(Date.now() - 3_600_000).toISOString()]);
  await assert.rejects(writeTransaction(db.pool, async tx => cancelShift(tx, 14, (await shift(14)).placement_revision)), /bereits begonnen/);
  console.log('Synthetische Schichtprobe erfolgreich: alte Aktionen gesperrt, Vergütung 140 → 60 → 80, Altbelegung und Einladung erhalten, neue Qualifikation und Überschneidung geprüft.');
} finally {
  try { await stopTestServer(app); } finally { await db.close(); }
}
