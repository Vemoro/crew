import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeTransaction } from '../src/server/db';
import { correctEvent } from '../src/server/planning';
import { ensureSchema, migrate } from '../src/server/schema';
import { calendarAssignment, shiftCalendar } from '../src/server/shift-calendar';
import { createHttpTest, createTestDatabase, encodeForm, seedPerson } from './runtime';

const calendarPath = '/schichten/11/kalender.ics';
const starts = '2099-10-25T00:30:00.000Z';
const ends = '2099-10-25T02:30:00.000Z';
const title = 'Aufbau, ' + 'Überprüfung 😀 '.repeat(7).trim();
const location = 'Musterhalle; Nord\\West';
const password = 'synthetic-shift-calendar';

async function seedShift(pool: Awaited<ReturnType<typeof createTestDatabase>>['pool']) {
  await pool.query("INSERT INTO events (id,title,location,instructions,reference) VALUES (10,'Stadtfest West','Neuer Ort','Treffpunkt Tor 4','Interne Referenz')");
  await pool.query(`INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility,locked_location)
    VALUES (11,10,$1,$2,$3,4,8000,'[]','["Interne Frage?"]','pool',$4)`, [title, starts, '2099-10-25T03:30:00+01:00', location]);
}

test('Eigene aktive Einteilung lädt eine einzelne Kalenderdatei mit stabiler Kennung', async t => {
  const { pool, start } = await createHttpTest(t);
  const mira = await seedPerson(pool, 'mira@example.test', 'Mira Nord', password);
  const leni = await seedPerson(pool, 'leni@example.test', 'Leni West', password);
  const noa = await seedPerson(pool, 'noa@example.test', 'Noa Ost', password);
  await seedPerson(pool, 'dispo@example.test', 'Dispo', password, 'admin');
  await seedShift(pool);
  await pool.query(`INSERT INTO responses (shift,person,status,answers) VALUES
    (11,$1,'assigned','["Interne Antwort"]'),(11,$2,'assigned','[]'),(11,$3,'interested','[]')`, [mira.id, leni.id, noa.id]);
  const origin = await start();
  async function login(email: string) {
    const response = await fetch(origin + '/anmelden', { method: 'POST', headers: { origin }, redirect: 'manual', proxy: false,
      body: encodeForm({email, password}) });
    assert.equal(response.status, 303);
    const cookie = response.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie);
    return cookie;
  }
  const cookie = await login(mira.email);
  const get = (session = '', method = 'GET') => fetch(origin + calendarPath, { headers: { Cookie: session }, method, redirect: 'manual', proxy: false });
  const denied = async (session = '') => assert.equal((await get(session)).status, 404);
  const download = await get(cookie);
  assert.equal(download.status, 200);
  assert.equal(download.headers.get('content-type'), 'text/calendar; charset=utf-8');
  assert.equal(download.headers.get('content-disposition'), 'attachment; filename="crew-schicht-11.ics"');
  assert.equal(download.headers.get('cache-control'), 'no-store');
  const raw = await download.text();
  const portal = async () => (await fetch(origin + '/', { headers: { Cookie: cookie }, proxy: false })).text();
  assert.ok((await portal()).includes(`href="${calendarPath}"`));
  assert.ok(raw.endsWith('END:VCALENDAR\r\n'));
  assert.ok(raw.split('\r\n').every(line => Buffer.byteLength(line) <= 75));
  const unfolded = raw.replaceAll('\r\n ', '');
  assert.match(unfolded, /DTSTART:20991025T003000Z\r\nDTEND:20991025T023000Z/);
  assert.ok(unfolded.includes(`SUMMARY:${title.replace(',', '\\,')}`));
  assert.ok(unfolded.includes('LOCATION:Musterhalle\\; Nord\\\\West'));
  assert.doesNotMatch(raw, /Interne|Treffpunkt|Mira Nord|example\.test|Neuer Ort/);
  const uid = (file: string) => /UID:([0-9a-f-]{36})\r\n/.exec(file)?.[1];
  assert.ok(uid(raw));
  assert.equal(uid(await (await get(await login(leni.email))).text()), uid(raw));
  assert.equal(await (await get(cookie)).text(), raw);
  await writeTransaction(pool, db => correctEvent(db, 10, 1, 'Geänderter Einsatzort', 'Tor 6'));
  assert.equal(await (await get(cookie)).text(), raw);
  await pool.query("UPDATE shifts SET locked_location=NULL,calendar_updated_at='2029-01-03T08:00:00Z' WHERE id=11");
  const beforeInstructions = await (await get(cookie)).text();
  assert.match(beforeInstructions, /DTSTAMP:20290103T080000Z/);
  await writeTransaction(pool, db => correctEvent(db, 10, 2, 'Geänderter Einsatzort', 'Nur neuer Treffpunkt'));
  assert.equal(await (await get(cookie)).text(), beforeInstructions);
  await writeTransaction(pool, db => correctEvent(db, 10, 3, 'Neue Halle', 'Tor 7'));
  const updated = await (await get(cookie)).text();
  assert.match(updated, /LOCATION:Neue Halle/);
  assert.doesNotMatch(updated, /DTSTAMP:20290103T080000Z/);
  assert.equal(uid(updated), uid(raw));
  const head = await get(cookie, 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  assert.equal(head.headers.get('content-type'), 'text/calendar; charset=utf-8');
  await denied();
  await denied(await login('dispo@example.test'));
  await denied(await login(noa.email));

  assert.ok(await calendarAssignment(pool, 11, mira.id, new Date('2099-10-25T01:30:00.000Z')));
  assert.equal(await calendarAssignment(pool, 11, mira.id, new Date(ends)), undefined);
  await pool.query("UPDATE responses SET status='withdrawn' WHERE shift=11 AND person=$1", [mira.id]);
  await denied(cookie);
  await pool.query("UPDATE responses SET released_by_dispo=1 WHERE shift=11 AND person=$1", [mira.id]);
  await denied(cookie);
  await pool.query("UPDATE responses SET status='assigned',released_by_dispo=0 WHERE shift=11 AND person=$1", [mira.id]);
  await pool.query('UPDATE shifts SET cancelled_at=NOW() WHERE id=11');
  await denied(cookie);
  const cancelledHtml = await fetch(origin+'/schichten/11', { headers:{ Cookie:cookie }, proxy:false, redirect:'manual' });
  assert.equal(cancelledHtml.status,200);
  assert.match(await cancelledHtml.text(),/Schicht zurückgenommen/);
  await pool.query('UPDATE shifts SET cancelled_at=NULL WHERE id=11');
  await pool.query("UPDATE shifts SET visibility='draft' WHERE id=11");
  assert.ok(!(await portal()).includes(`href="${calendarPath}"`));
  await denied(cookie);
  await pool.query("UPDATE shifts SET visibility='pool' WHERE id=11");
  await pool.query("UPDATE people SET status='pending' WHERE id=$1", [mira.id]);
  await denied(cookie);
  await pool.query("UPDATE people SET status='active',access_suspended=1 WHERE id=$1", [mira.id]);
  await denied(cookie);
});

test('Migration 12 ergänzt den Altbestand atomar und lässt Kennungen bei Wiederholung stabil', async t => {
  const one = await createTestDatabase();
  t.after(one.close);
  const two = await createTestDatabase();
  t.after(two.close);
  await one.pool.query('ALTER TABLE shifts DROP COLUMN calendar_uid, DROP COLUMN calendar_updated_at; DELETE FROM crew_schema WHERE version=12');
  await seedShift(one.pool);
  const before = (await one.pool.query('SELECT * FROM shifts')).rows;
  await assert.rejects(writeTransaction(one.pool, async tx => {
    await ensureSchema(tx);
    throw new Error('Synthetischer Migrationsabbruch');
  }), /Synthetischer Migrationsabbruch/);
  assert.deepEqual((await one.pool.query('SELECT * FROM shifts')).rows, before);
  await Promise.all([migrate(one.pool), migrate(one.pool)]);
  const result = () => one.pool.query('SELECT * FROM shifts').then(query => query.rows);
  const [{ calendar_uid, calendar_updated_at, ...unchanged }] = await result();
  assert.ok(calendar_updated_at instanceof Date);
  assert.match(calendar_uid, /^[0-9a-f-]{36}$/);
  assert.deepEqual([unchanged], before);
  await migrate(one.pool);
  assert.equal((await result())[0].calendar_uid, calendar_uid);
  assert.deepEqual((await result())[0].calendar_updated_at, calendar_updated_at);
  await seedShift(two.pool);
  assert.notEqual((await two.pool.query('SELECT calendar_uid FROM shifts')).rows[0].calendar_uid, calendar_uid);
});

test('Zeilenumbrüche in einem Kalendereintrag bleiben Teil des Textfelds', () => {
  const raw = shiftCalendar({ calendar_uid: '0d08a983-7cea-40e3-bf31-b553bf244579', calendar_updated_at: new Date(starts), starts, ends,
    title: 'Aufbau\r\nATTENDEE:abc', location: 'Halle\rWest\nNord\u0007' });
  assert.match(raw, /SUMMARY:Aufbau\\nATTENDEE:abc\r\nLOCATION:Halle\\nWest\\nNord\r\n/);
  assert.doesNotMatch(raw, /\r\nATTENDEE:/);
});
