import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeTransaction } from '../src/server/db';
import { cancelShift } from '../src/server/planning';
import { adminHome } from '../src/views/admin';
import { cancelledShiftView } from '../src/views/cancelled-shift';
import { staffHome } from '../src/views/staff';
import { createTestDatabase, seedPerson } from './runtime';

test('Frühere und zurückgenommene Schichten liegen am zugehörigen Einsatz im Verlauf', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const admin = await seedPerson(pool, 'dispo@example.test', 'Dispo', 'synthetic-shift-history', 'admin');
  const staff = await seedPerson(pool, 'mira@example.test', 'Mira Nord', 'synthetic-shift-history');
  await pool.query(`INSERT INTO events (id,title,location) VALUES (10,'Stadtfest','Musterhalle'),(20,'Markt','Marktplatz');
    INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at) VALUES
    (11,10,'Vorbereitung','2030-01-03T09:00:00.000Z','2030-01-03T11:00:00.000Z',2,8000,'[]','["Tor?"]','pool',NULL),
    (12,10,'Einlass','2030-01-03T10:00:00.000Z','2030-01-03T12:00:00.000Z',2,6000,'[]','[]','pool',NULL),
    (13,10,'Abbau','2030-01-03T12:00:00.000Z','2030-01-03T13:00:00.000Z',2,4000,'[]','[]','pool',NULL),
    (14,10,'Zurückgenommen','2030-01-04T11:00:00.000Z','2030-01-04T13:00:00.000Z',2,8000,'[]','[]','invite','2029-01-03T11:00:00.000Z'),
    (21,20,'Alte Ausgabe','2030-01-03T09:00:00.000Z','2030-01-03T11:00:00.000Z',2,2500,'[]','[]','pool',NULL)`);
  await pool.query(`INSERT INTO responses (shift,person,status,answers) VALUES (11,$1,'assigned','["Tor 4"]')`, [staff.id]);
  const time = new Date('2030-01-03T11:00:00.000Z');
  const render = (failure?: { shift: number; message: string }) => adminHome(pool, admin, 'Europe/Berlin',
    'synthetic-context', 'synthetic-secret', failure, undefined, undefined, undefined, time);
  const view = await render();
  const archive = /<details data-shift-history="true"><summary>Frühere und zurückgenommene Schichten<\/summary>(.*?)<\/details>/gs;
  const contents = [...view.matchAll(archive)].map(match => match[1]);
  assert.equal(contents.length, 2);
  assert.match(contents[1], /id="shift-11".*80,00\s€.*Mira Nord.*Tor 4.*id="shift-14"/s);
  assert.doesNotMatch(contents[1], /id="shift-1[23]"|id="shift-21"/);
  assert.match(contents[0], /id="shift-21"/);
  const failed = await render({ shift: 14, message: 'Aktueller Stand' });
  assert.match(failed, /href="#shift-14">Zur Schicht mit der Fehlermeldung/);
  assert.match(failed, /<details data-shift-history="true" open=""><summary>Frühere und zurückgenommene Schichten<\/summary>.*id="shift-14".*role="alert">Aktueller Stand/s);
});

test('Zurückgenommene Schichten zeigen frühere Plätze nur in der Dispo und erhalten anonymisierte Plätze', async t => {
  const { pool, url, close } = await createTestDatabase();
  t.after(close);
  const admin = await seedPerson(pool, 'dispo@example.test', 'Dispo', 'synthetic-shift-history', 'admin');
  const mira = await seedPerson(pool, 'mira@example.test', 'Mira Nord', 'synthetic-shift-history');
  const leni = await seedPerson(pool, 'leni@example.test', 'Leni West', 'synthetic-shift-history');
  const noa = await seedPerson(pool, 'noa@example.test', 'Noa Ost', 'synthetic-shift-history');
  await pool.query(`INSERT INTO events (id,title,location) VALUES (10,'Stadtfest','Musterhalle');
    INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at) VALUES
    (11,10,'Aufbau','2099-01-03T08:00:00.000Z','2099-01-03T12:00:00.000Z',4,8000,'[]','["Tor?"]','pool',NULL),
    (12,10,'Einlass','2099-01-03T10:00:00.000Z','2099-01-03T12:00:00.000Z',4,6000,'[]','[]','pool',NULL),
    (13,10,'Abbau','2099-01-03T12:00:00.000Z','2099-01-03T13:00:00.000Z',4,4000,'[]','[]','pool',NULL)`);
  await pool.query(`INSERT INTO responses (shift,person,status,answers) VALUES
    (11,$1,'assigned','["Miras Tor"]'),(11,$2,'assigned','["Lenis Tor"]'),(11,$3,'interested','["Noas Tor"]')`,
  [mira.id, leni.id, noa.id]);
  const home = () => adminHome(pool, admin, 'Europe/Berlin', 'synthetic-context', 'synthetic-secret');
  const card = (view: string, id: number) => view.split(`id="shift-${id}"`)[1]?.split('id="shift-')[0] ?? '';
  assert.match(card(await home(), 11), /pro Schicht · 2 von 4 Plätzen besetzt/);
  await writeTransaction(pool, async db => {
    await cancelShift(db, 11, 1);
    await cancelShift(db, 12, 1);
  });
  const before = await home();
  assert.match(before, /<summary>Frühere und zurückgenommene Schichten<\/summary>[\s\S]+id="shift-11"/);
  assert.match(card(before, 11), /Frühere Belegung<\/strong> · 2 von 4 Plätzen/);
  assert.match(card(before, 11), /Mira Nord.*Miras Tor/s);
  assert.doesNotMatch(card(before, 11), /pro Schicht|\/dispo\/(?:einteilen|platz-freigeben|schicht-zuruecknehmen)/);
  assert.match(card(before, 12), /Frühere Belegung<\/strong> · 0 von 4 Plätzen/);
  assert.match(card(before, 13), /pro Schicht · 0 von 4 Plätzen besetzt/);

  await pool.query('UPDATE people SET access_suspended=1 WHERE id=$1', [mira.id]);
  const people = (...args: string[]) => Bun.spawnSync([process.execPath, 'src/cli/people.ts', ...args],
    { env: { ...process.env, DATABASE_URL: url } });
  const inspected = people('inspect', mira.email);
  assert.equal(inspected.exitCode, 0, inspected.stderr.toString());
  const inspectedId = /^Profil-ID: (\d+)/m.exec(inspected.stdout.toString())?.[1];
  assert.ok(inspectedId, 'Profil-ID der CLI');
  assert.equal(inspectedId, String(mira.id));
  const erased = people('erase', mira.email, inspectedId);
  assert.equal(erased.exitCode, 0, erased.stderr.toString());
  const state = async () => ({
    shifts: (await pool.query('SELECT id,placement_revision,anonymous_assigned,cancelled_at FROM shifts ORDER BY id')).rows,
    replies: (await pool.query('SELECT shift,person,status,revision FROM responses ORDER BY shift,person')).rows,
  });
  const afterErase = await state();
  assert.equal(afterErase.shifts.find(row => row.id === 11)?.anonymous_assigned, 1);
  const after = await home();
  assert.match(card(after, 11), /Frühere Belegung<\/strong> · 2 von 4 Plätzen/);
  assert.doesNotMatch(after, /Mira Nord|Miras Tor/);
  assert.match(card(after, 11), /Leni West.*Noa Ost/s);
  const portal = await staffHome(pool, { ...leni, status: 'active' }, 'Europe/Berlin', { formContext: 'synthetic-context' });
  assert.match(portal, /Erwartete Vergütung<\/span><strong>0,00\s€/);
  assert.match(portal, /Schicht zurückgenommen/);
  assert.doesNotMatch(portal, /Frühere Belegung|Noas Tor|Noa Ost/);
  const detail = await cancelledShiftView(pool, { ...leni, status: 'active' }, 11, 'Europe/Berlin', 'synthetic-context');
  assert.match(detail ?? '', /Aufbau[\s\S]+Schicht zurückgenommen/);
  assert.doesNotMatch(detail ?? '', /Frühere Belegung|Noas Tor|Noa Ost/);
  assert.deepEqual(await state(), afterErase);
});
