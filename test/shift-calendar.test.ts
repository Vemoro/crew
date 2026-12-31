import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeTransaction } from '../src/server/db';
import { correctEvent } from '../src/server/planning';
import { ensureSchema, migrate } from '../src/server/schema';
import { createHttpTest, createTestDatabase, encodeForm, seedPerson } from './runtime';

const calendarPath = '/schichten/11/kalender.ics';
const password = 'synthetic-shift-calendar';
const title = 'Aufbau, ' + 'Überprüfung 😀 '.repeat(7).trim();
const location = 'Musterhalle; Nord\\West';

test('Eigene wirksame Einteilung lädt genau eine Kalenderdatei mit stabiler Kennung', async t => {
  const { pool, start } = await createHttpTest(t);
  const assigned = await seedPerson(pool, 'mira@example.test', 'Mira Nord', password);
  const interested = await seedPerson(pool, 'noa@example.test', 'Noa Ost', password);
  const unrelated = await seedPerson(pool, 'jani@example.test', 'Jani West', password);
  await seedPerson(pool, 'dispo@example.test', 'Dispo', password, 'admin');
  await pool.query("INSERT INTO events (id,title,location,instructions,reference) VALUES (10,'Stadtfest West','Neuer Ort','Treffpunkt Tor 4','Interne Referenz')");
  await pool.query(`INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility,locked_location)
    VALUES (11,10,$1,'2099-10-25T02:30:00+02:00','2099-10-25T03:30:00+01:00',3,8000,'[]','["Interne Frage?"]','pool',$2)`, [title, location]);
  await pool.query(`INSERT INTO responses (shift,person,status,answers) VALUES
    (11,$1,'assigned','["Interne Antwort"]'),(11,$2,'interested','[]')`, [assigned.id, interested.id]);
  const origin = await start();
  async function login(email: string) {
    const response = await fetch(origin + '/anmelden', { method: 'POST', headers: { origin }, redirect: 'manual', proxy: false,
      body: encodeForm({email, password}) });
    assert.equal(response.status, 303);
    const cookie = response.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie);
    return cookie;
  }
  const cookie = await login(assigned.email);
  const get = (session = '', method = 'GET') => fetch(origin + calendarPath, { headers: { Cookie: session }, method, redirect: 'manual', proxy: false });
  const denied = async (session = '') => assert.equal((await get(session)).status, 404);
  const portal = async () => (await fetch(origin + '/', { headers: { Cookie: cookie }, proxy: false })).text();

  const download = await get(cookie);
  assert.equal(download.status, 200);
  assert.equal(download.headers.get('content-type'), 'text/calendar; charset=utf-8');
  assert.equal(download.headers.get('content-disposition'), 'attachment; filename="crew-schicht-11.ics"');
  assert.equal(download.headers.get('cache-control'), 'no-store');
  const raw = await download.text();
  assert.ok((await portal()).includes(`href="${calendarPath}"`));
  assert.ok(raw.endsWith('END:VCALENDAR\r\n'));
  assert.ok(raw.split('\r\n').every(line => Buffer.byteLength(line) <= 75));
  const unfolded = raw.replaceAll('\r\n ', '');
  assert.equal(unfolded.match(/^BEGIN:VEVENT\r$/gm)?.length, 1);
  assert.match(unfolded, /UID:[0-9a-f-]{36}\r\n/);
  assert.match(unfolded, /DTSTART:20991025T003000Z\r\nDTEND:20991025T023000Z/);
  assert.ok(unfolded.includes(`SUMMARY:${title.replace(',', '\\,')}`));
  assert.ok(unfolded.includes('LOCATION:Musterhalle\\; Nord\\\\West'));
  assert.doesNotMatch(raw, /Interne|Treffpunkt|Mira Nord|example\.test|Neuer Ort/);
  assert.equal(await (await get(cookie)).text(), raw);
  await writeTransaction(pool, db => correctEvent(db, 10, 1, { title: 'Stadtfest West', location: 'Halle Süd', instructions: 'Neuer Treffpunkt' }));
  assert.equal(await (await get(cookie)).text(), raw, 'Der bereits festgeschriebene Einsatzort bleibt erhalten');
  await pool.query("UPDATE shifts SET locked_location=NULL,calendar_updated_at='2029-01-03T08:00:00Z' WHERE id=11");
  const beforeInstructions = await (await get(cookie)).text();
  await writeTransaction(pool, db => correctEvent(db, 10, 2, { title: 'Stadtfest West', location: 'Halle Süd', instructions: 'Tor 6' }));
  assert.equal(await (await get(cookie)).text(), beforeInstructions);
  await writeTransaction(pool, db => correctEvent(db, 10, 3, { title: 'Stadtfest West', location: 'Halle Ost', instructions: 'Tor 7' }));
  const updated = await (await get(cookie)).text();
  assert.match(updated, /LOCATION:Halle Ost\r\n/);
  assert.doesNotMatch(updated, /DTSTAMP:20290103T080000Z/);
  assert.equal(updated.match(/UID:[^\r]+/)?.[0], raw.match(/UID:[^\r]+/)?.[0]);
  const head = await get(cookie, 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');

  await denied();
  await denied(await login('dispo@example.test'));
  await denied(await login(interested.email));
  await denied(await login(unrelated.email));
  await pool.query("UPDATE shifts SET visibility='invite' WHERE id=11");
  await denied(cookie);
  await pool.query('INSERT INTO invitations (shift,person) VALUES (11,$1)', [assigned.id]);
  assert.equal((await get(cookie)).status, 200);
  await pool.query("UPDATE shifts SET starts='2020-01-01T10:00:00Z' WHERE id=11");
  assert.equal((await get(cookie)).status, 200, 'Laufende Einteilung');
  await pool.query("UPDATE invitations SET declined_at=now() WHERE shift=11 AND person=$1", [assigned.id]);
  assert.ok(!(await portal()).includes(`href="${calendarPath}"`));
  await denied(cookie);
  await pool.query('UPDATE invitations SET declined_at=NULL WHERE shift=11 AND person=$1', [assigned.id]);

  await pool.query("UPDATE responses SET status='withdrawn' WHERE shift=11 AND person=$1", [assigned.id]);
  await denied(cookie);
  await pool.query("UPDATE responses SET released_by_dispo=1 WHERE shift=11 AND person=$1", [assigned.id]);
  await denied(cookie);
  await pool.query("UPDATE responses SET status='assigned',released_by_dispo=0 WHERE shift=11 AND person=$1", [assigned.id]);
  await pool.query('UPDATE shifts SET cancelled_at=NOW() WHERE id=11');
  assert.ok(!(await portal()).includes(`href="${calendarPath}"`));
  await denied(cookie);
  await pool.query("UPDATE shifts SET cancelled_at=NULL,visibility='draft' WHERE id=11");
  assert.ok(!(await portal()).includes(`href="${calendarPath}"`));
  await denied(cookie);

  await pool.query("UPDATE shifts SET visibility='pool' WHERE id=11");
  await pool.query("UPDATE people SET status='pending' WHERE id=$1", [assigned.id]);
  await denied(cookie);
  await pool.query("UPDATE people SET status='active',access_suspended=1 WHERE id=$1", [assigned.id]);
  await denied(cookie);
  await pool.query('UPDATE people SET access_suspended=0 WHERE id=$1', [assigned.id]);
  await pool.query(`UPDATE auth_sessions SET "expiresAt"=now() WHERE "userId"=(SELECT auth_id FROM people WHERE id=$1)`, [assigned.id]);
  await denied(cookie);
  const renewed = await login(assigned.email);
  await pool.query("UPDATE shifts SET starts='2020-01-01T10:00:00Z',ends=statement_timestamp()::text WHERE id=11");
  await denied(renewed);
  await pool.query("UPDATE shifts SET starts='2099-12-31T23:30:00+01:00',ends='2100-01-01T00:30:00+01:00' WHERE id=11");
  assert.match(await (await get(renewed)).text(), /DTSTART:20991231T223000Z\r\nDTEND:20991231T233000Z/);
});

test('Schema 21 vergibt eindeutige Kennungen im Altbestand und prüft den Datenbankvertrag', async t => {
  const { pool, start } = await createHttpTest(t);
  const other = await createTestDatabase();
  t.after(other.close);
  const origin = await start();
  await pool.query('ALTER TABLE shifts DROP COLUMN calendar_uid, DROP COLUMN calendar_updated_at; DELETE FROM crew_schema WHERE version=21');
  const staff = await seedPerson(pool, 'mira@example.test', 'Mira Nord', password);
  const schedule = `INSERT INTO events (id,title,location) VALUES (10,'Stadtfest','Musterhalle');
    INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    VALUES (11,10,'Aufbau','2099-01-01T10:00:00Z','2099-01-01T12:00:00Z',2,8000,'[]','[]','pool');`;
  await pool.query(schedule);
  await other.pool.query(schedule);
  await pool.query("INSERT INTO responses (shift,person,status,answers) VALUES (11,$1,'assigned','[]')", [staff.id]);
  const stored = async () => (await pool.query(`SELECT
    (SELECT to_jsonb(s) - 'calendar_uid' - 'calendar_updated_at' FROM shifts s WHERE id=11) AS shift,
    (SELECT to_jsonb(r) FROM responses r WHERE shift=11) AS response`)).rows;
  const before = await stored();
  const ready = async () => {
    const response = await fetch(origin + '/ready', { proxy: false });
    await response.text();
    return response.status;
  };
  assert.equal(await ready(), 503);
  await assert.rejects(writeTransaction(pool, async db => {
    await ensureSchema(db);
    throw new Error('Synthetischer Migrationsabbruch');
  }), /Synthetischer Migrationsabbruch/);
  assert.equal(await ready(), 503);
  assert.deepEqual(await stored(), before);
  await Promise.all([migrate(pool), migrate(pool)]);
  assert.equal(await ready(), 200);
  assert.deepEqual(await stored(), before);
  const uid = async () => (await pool.query('SELECT calendar_uid FROM shifts WHERE id=11')).rows[0].calendar_uid;
  const original = await uid();
  assert.match(original, /^[0-9a-f-]{36}$/);
  assert.notEqual((await other.pool.query('SELECT calendar_uid FROM shifts WHERE id=11')).rows[0].calendar_uid, original);
  await migrate(pool);
  assert.equal(await uid(), original);
  const successor = await pool.query(`INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility,predecessor)
    VALUES (12,10,'Nachfolger','2099-01-02T10:00:00Z','2099-01-02T12:00:00Z',2,8000,'[]','[]','pool',11) RETURNING calendar_uid`);
  assert.notEqual(successor.rows[0].calendar_uid, original);
  await pool.query('ALTER TABLE shifts ALTER COLUMN calendar_uid DROP DEFAULT');
  assert.equal(await ready(), 500);
  await pool.query('ALTER TABLE shifts ALTER COLUMN calendar_uid SET DEFAULT gen_random_uuid()');
  assert.equal(await ready(), 200);
  await pool.query('ALTER TABLE shifts ALTER COLUMN calendar_updated_at DROP DEFAULT');
  assert.equal(await ready(), 500);
  await pool.query('ALTER TABLE shifts ALTER COLUMN calendar_updated_at SET DEFAULT now()');
  assert.equal(await ready(), 200);
  await pool.query('ALTER TABLE shifts DROP CONSTRAINT shifts_calendar_uid_key');
  assert.equal(await ready(), 500);
});
