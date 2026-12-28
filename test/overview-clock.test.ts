import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import type { Query } from '../src/server/db';
import { adminHome, adminShiftPage } from '../src/views/admin';
import { staffHome } from '../src/views/staff';
import { personalHistoryForSession } from '../src/server/staff-shifts';
import { personalHistoryView } from '../src/views/staff-responses';
import { createTestDatabase, seedPerson, seedTestSession } from './runtime';

const start = '2099-01-02T23:00:00.000Z';
const end = '2099-01-02T23:01:00.000Z';
const before = '2099-01-02T22:59:59.999999Z';
const beforeEnd = '2099-01-02T23:00:59.999999Z';
const timezone = 'Europe/Berlin';
const context = 'synthetic-overview-context';

function controlledClock(pool: Pool, initial: string) {
  let time = initial;
  let reads = 0;
  let onPlanning: (() => Promise<void>) | undefined;
  const query = ((sql: string, values?: unknown[]) => {
    if (sql.includes('to_char(statement_timestamp()')) {
      reads++;
      return pool.query('SELECT $1::text AS time', [time]);
    }
    if (onPlanning && sql.includes('WITH selected_shifts AS')) {
      return onPlanning().then(() => pool.query(sql, values));
    }
    return pool.query(sql, values);
  }) as Query['query'];
  return { db: { query }, time: (value: string) => { time = value; }, reads: () => reads,
    duringPlanning: (callback?: () => Promise<void>) => { onPlanning = callback; } };
}

async function fixture(t: TestContext) {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const admin = await seedPerson(pool, 'dispo@example.test', 'Dispo Beispiel', 'synthetic-overview-password', 'admin');
  const staff = await seedPerson(pool, 'mira@example.test', 'Mira Beispiel', 'synthetic-overview-password');
  const other = await seedPerson(pool, 'kim@example.test', 'Kim Beispiel', 'synthetic-overview-password');
  await pool.query("INSERT INTO events(id,title,location) VALUES (10,'Stadtfest','Musterhalle')");
  await pool.query(`INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at) VALUES
    (11,10,'Eigene Einteilung','2099-01-03T00:00:00+01:00','2099-01-03T00:01:00+01:00',1,8000,'[]','[]','pool',NULL),
    (12,10,'Zurückgenommen',$1,$2,1,4000,'[]','[]','pool',$3),
    (13,10,'Eigene Einladung','2099-01-03T10:00:00.000Z','2099-01-03T11:00:00.000Z',1,5000,'[]','[]','invite',NULL),
    (14,10,'Andere Einladung','2099-01-03T10:00:00.000Z','2099-01-03T11:00:00.000Z',1,5000,'[]','[]','invite',NULL),
    (15,10,'Entwurf','2099-01-02T23:00:00Z','2099-01-02T23:01:00Z',1,5000,'[]','[]','draft',NULL)`, [start,end,before]);
  await pool.query("INSERT INTO responses(shift,person,status,answers) VALUES (11,$1,'assigned','[]'),(12,$1,'assigned','[]')", [staff.id]);
  await pool.query('INSERT INTO invitations(shift,person) VALUES (13,$1),(14,$2)', [staff.id,other.id]);
  await pool.query("INSERT INTO qualifications(id,person,name,valid_until,verified) VALUES (10,$1,'funk','2099-01-02',1)", [staff.id]);
  return { pool, admin, staff, other };
}

function ownView(db: Query, user: Awaited<ReturnType<typeof seedPerson>>) {
  return staffHome(db, { ...user, status: 'active' }, timezone, { formContext: context });
}

test('Personal verwendet die Datenbankzeit für Schichten, Vergütung, Einladungen und den Gültigkeitstag', async t => {
  const { pool, staff, other } = await fixture(t);
  const session = await seedTestSession(pool,staff.auth_id);
  const clock = controlledClock(pool, before);
  const OriginalDate = Date;
  const snapshot = () => pool.query('SELECT * FROM shifts ORDER BY id').then(result => result.rows);
  const originalShifts = await snapshot();
  try {
    for (const skew of [-120_000,120_000]) {
      const appTime = OriginalDate.parse(start) + skew;
      globalThis.Date = class extends OriginalDate {
        constructor(value?: string | number) { super(value ?? appTime); }
        static now() { return appTime; }
      } as DateConstructor;
      clock.time(before);
      const upcoming = await ownView(clock.db, staff);
      assert.match(upcoming, /Bevorstehende Schichten<\/span><strong>1/);
      assert.match(upcoming, /Erwartete Vergütung<\/span><strong>80,00/);
      assert.match(upcoming, /Einsatz absagen/);
      assert.doesNotMatch(upcoming, />Läuft<|>Abgelaufen<|Andere Einladung/);
      assert.match(upcoming, /Eigene Einladung/);
      clock.time(start);
      const running = await ownView(clock.db, staff);
      assert.match(running, /Bevorstehende Schichten<\/span><strong>0/);
      assert.match(running, /Eigene Einteilung[^]*Läuft/);
      assert.match(running, /Erwartete Vergütung<\/span><strong>80,00/);
      assert.match(running, />Abgelaufen</);
      assert.doesNotMatch(running, /Einsatz absagen/);
      assert.match(running.split('Vergangene Rückmeldungen')[0], /Zurückgenommen/);
      clock.time(beforeEnd);
      const lastInstant = await ownView(clock.db, staff);
      assert.match(lastInstant, /Eigene Einteilung[^]*Läuft/);
      assert.match(lastInstant, /Erwartete Vergütung<\/span><strong>80,00/);
      clock.time(end);
      const finished = await ownView(clock.db, staff);
      assert.match(finished, /Erwartete Vergütung<\/span><strong>0,00/);
      assert.match(finished,/href="\/rueckmeldungen\/verlauf">Vergangene Rückmeldungen/);
      assert.doesNotMatch(finished,/Eigene Einteilung|Zurückgenommen/);
      const history = personalHistoryView(staff,timezone,context,(await personalHistoryForSession(clock.db,staff.id,session,end)) ?? []);
      assert.match(history, /Eigene Einteilung/);
      assert.match(history, /Zurückgenommen/);
      assert.doesNotMatch(finished, />Läuft</);
    }
  } finally { globalThis.Date = OriginalDate; }
  const otherView = await ownView(clock.db, other);
  assert.match(otherView, /Andere Einladung/);
  assert.doesNotMatch(otherView, /Eigene Einladung|Eigene Einteilung/);
  assert.equal(clock.reads(), 9);
  assert.deepEqual(await snapshot(), originalShifts);
});

test('Eine begonnene Dispo-Ansicht bleibt bis zu ihrer Antwort beim gelesenen Datenbankzeitpunkt', async t => {
  const { pool, admin } = await fixture(t);
  const clock = controlledClock(pool, before);
  const render = () => adminHome(clock.db, admin, timezone, context, context);
  const card = (html: string, id: number) => html.split(`id="shift-${id}"`)[1]?.split('<div class="shift"')[0] ?? '';
  const editDraft = /action="\/dispo\/schicht-bearbeiten"/;

  const reachedPlanning = Promise.withResolvers<void>();
  const resumePlanning = Promise.withResolvers<void>();
  clock.duringPlanning(() => {
    reachedPlanning.resolve();
    return resumePlanning.promise;
  });
  const pending = render();
  await reachedPlanning.promise;
  clock.time(start);
  resumePlanning.resolve();
  const consistent = await pending;
  assert.equal(clock.reads(), 1);
  assert.match(card(consistent, 11), /Schicht zurücknehmen/);
  assert.doesNotMatch(card(consistent, 11), />Läuft</);
  assert.match(card(consistent, 15), editDraft);
  assert.match(consistent, /Frühere und zurückgenommene Schichten/);
  assert.doesNotMatch(consistent, /id="shift-12"/);
  clock.duringPlanning();
  const running = await render();
  assert.equal(clock.reads(), 2);
  assert.match(card(running, 11), />Läuft</);
  assert.doesNotMatch(card(running, 11), /Schicht zurücknehmen/);
  assert.match(card(running, 15), /Entwurf/);
  assert.doesNotMatch(card(running, 15), editDraft);
  clock.time(beforeEnd);
  const lastInstant = await render();
  assert.match(card(lastInstant, 11), />Läuft</);
  assert.doesNotMatch(card(lastInstant, 11), /Schicht zurücknehmen/);
  clock.time(end);
  const finished = await render();
  assert.equal(clock.reads(), 4);
  assert.match(finished, /Frühere und zurückgenommene Schichten/);
  assert.doesNotMatch(finished, /id="shift-11"/);
  const history = await adminShiftPage(clock.db, admin, timezone, context, { shift:11, history:true });
  assert.match(history ?? '', /id="shift-11"/);
  assert.doesNotMatch(finished, />Läuft</);
});
