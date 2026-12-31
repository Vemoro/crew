import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeTransaction, type Query } from '../src/server/db';
import { cancelShift } from '../src/server/planning';
import { adminHome, adminShiftPage } from '../src/views/admin';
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
    (21,20,'Alte Ausgabe','2030-01-03T09:00:00.000Z','2030-01-03T11:00:00.000Z',2,2500,'[]','[]','pool',NULL),
    (22,20,'Aktuelle Ausgabe','2030-01-03T12:00:00.000Z','2030-01-03T13:00:00.000Z',2,2500,'[]','[]','pool',NULL)`);
  await pool.query(`INSERT INTO responses (shift,person,status,answers) VALUES
    (11,$1,'assigned','["Tor 4"]'), (12,$1,'interested','[]'), (14,$1,'interested','[]')`, [staff.id]);
  await pool.query('INSERT INTO invitations(shift,person) VALUES(14,$1)', [staff.id]);
  await pool.query("INSERT INTO placement_decisions(shift,person,decision) VALUES(11,$1,'assigned')", [staff.id]);
  const time = new Date('2030-01-03T11:00:00.000Z');
  const queried: { sql: string; args: unknown[] }[] = [];
  const db = { query: ((sql: string, args: unknown[] = []) => {
    queried.push({ sql, args });
    return pool.query(sql, args);
  }) as Query['query'] };
  const view = await adminHome(db, admin, 'Europe/Berlin', 'synthetic-context', 'synthetic-secret',
    undefined, undefined, undefined, undefined, time);
  assert.match(view, /href="\/dispo\/verlauf\/10">Frühere und zurückgenommene Schichten/);
  assert.match(view, /href="\/dispo\/verlauf\/20">Frühere und zurückgenommene Schichten/);
  assert.match(view, /id="shift-12"[^]*id="shift-13"/);
  assert.match(view, /id="shift-22"/);
  assert.doesNotMatch(view, /id="shift-(11|14|21)"|Tor 4|Einteilung bestätigt/);
  assert.equal(queried.filter(({ sql }) => sql.includes('WHERE person=$1 AND verified=1')).length, 1);
  assert.ok(queried.some(({ sql }) => sql.includes('qualification_requests')), 'Personalprofil weiterhin geladen');

  async function selectedRows(expected: number[]) {
    const planning = queried.filter(({ sql }) => sql.includes('WITH selected_shifts AS MATERIALIZED'));
    assert.equal(planning.length, 1);
    const { sql, args } = planning[0];
    assert.match(sql, /FROM selected_shifts s JOIN events/);
    const prefix = sql.slice(0, sql.indexOf('), planned AS') + 1);
    assert.deepEqual((await pool.query(prefix + ' SELECT id FROM selected_shifts ORDER BY id', args.slice(0, 4))).rows,
      expected.map(id => ({ id })));
    assert.equal(queried.filter(({ sql }) => /FROM responses|FROM invitations|FROM placement_decisions/.test(sql)).length, 1);
    queried.length = 0;
  }
  await selectedRows([12,13,22]);
  const first = await adminShiftPage(db, admin, 'Europe/Berlin', 'synthetic-context', { event:10, history:true }, undefined, time) ?? '';
  assert.match(first, /id="shift-11".*80,00\s€.*Mira Nord.*Tor 4.*Einteilung bestätigt.*id="shift-14".*aria-labelledby="invitation-statuses-14"[^>]*><li>Mira Nord (?:<[^>]+>)*Interesse gemeldet<\/span><\/li>/s);
  assert.doesNotMatch(first, /id="shift-1[23]"|id="shift-2[12]"/);
  await selectedRows([11,14]);

  const second = await adminShiftPage(db, admin, 'Europe/Berlin', 'synthetic-context', { event:20, history:true }, undefined, time) ?? '';
  assert.match(second, /id="shift-21"/);
  assert.doesNotMatch(second, /id="shift-1[1-4]"|id="shift-22"/);
  await selectedRows([21]);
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
  const archive = () => adminShiftPage(pool, admin, 'Europe/Berlin', 'synthetic-context', { event:10, history:true });
  const overview = await home();
  assert.match(overview, /href="\/dispo\/verlauf\/10">Frühere und zurückgenommene Schichten/);
  assert.doesNotMatch(overview, /id="shift-11"/);
  const before = await archive() ?? '';
  assert.match(card(before, 11), /Frühere Belegung<\/strong> · 2 von 4 Plätzen/);
  assert.match(card(before, 11), /Mira Nord.*Miras Tor/s);
  assert.doesNotMatch(card(before, 11), /pro Schicht|\/dispo\/(?:einteilen|platz-freigeben|schicht-zuruecknehmen)/);
  assert.match(card(before, 12), /Frühere Belegung<\/strong> · 0 von 4 Plätzen/);
  assert.match(card(overview, 13), /pro Schicht · 0 von 4 Plätzen besetzt/);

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
  const after = await archive() ?? '';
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
