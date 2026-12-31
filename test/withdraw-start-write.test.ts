import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPool, first, writeTransaction, type Query } from '../src/server/db';
import { cancelShift, releasePlace, withdraw } from '../src/server/planning';
import { createCrewHandler } from '../src/server/request';
import { migrate } from '../src/server/schema';
import { webConfig } from '../src/server/web-config';
import { createTestDatabase, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

const password = 'synthetic-withdraw-boundary';

async function seed(db: Query) {
  const mira = await seedPerson(db, 'mira@example.test', 'Mira Nord', password);
  await seedPerson(db, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
  await db.query(`INSERT INTO events (id,title,location) VALUES (10,'Stadtfest West','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    SELECT id,10,format('Aufbau %s',id),format('2099-01-%sT11:00:00.000Z',id),format('2099-01-%sT13:00:00.000Z',id),
      2,8000,'[]','[]',visibility FROM (VALUES (11,'pool'),(12,'invite'),(13,'pool'),(14,'invite'),(15,'pool')) AS fixtures(id,visibility)`);
  await db.query('INSERT INTO invitations (shift,person) VALUES (12,$1),(14,$1)', [mira.id]);
  await db.query(`INSERT INTO responses (shift,person,status,answers) VALUES
    (11,$1,'assigned','[]'),(12,$1,'assigned','[]'),(13,$1,'assigned','[]'),(14,$1,'interested','[]'),(15,$1,'withdrawn','[]')`, [mira.id]);
  return mira;
}

async function state(db: Query) {
  return (await db.query(`SELECT s.id,s.cancelled_at,s.placement_revision,e.revision AS event_revision,r.status,r.revision,r.withdrawn_from,r.released_by_dispo
    FROM shifts s JOIN events e ON e.id=s.event JOIN responses r ON r.shift=s.id ORDER BY s.id`)).rows;
}

test('Rücknahmen und Absagen warten bis über den Beginn und lassen Bestand und Revisionen unverändert', { timeout: 20_000 }, async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const mira = await seed(pool);
  const before = await state(pool);
  const fixtures: { shift: number; lock: string; submit: (db: Query) => Promise<void> }[] = [
    { shift:11, lock:'SELECT id FROM shifts WHERE id=$1 FOR UPDATE', submit:db => cancelShift(db,11,1) },
    { shift:12, lock:'SELECT shift FROM responses WHERE shift=$1 FOR UPDATE', submit:db => releasePlace(db,12,mira.id,1) },
    { shift:13, lock:'SELECT shift FROM responses WHERE shift=$1 FOR UPDATE', submit:db => withdraw(db,13,mira.id,1,'assigned') },
    { shift:14, lock:'SELECT id FROM shifts WHERE id=$1 FOR UPDATE', submit:db => withdraw(db,14,mira.id,1,'interested') },
  ];
  for (const {shift, lock, submit} of fixtures) {
    const locker = await pool.connect();
    try {
      await pool.query(`UPDATE shifts SET starts=to_char((clock_timestamp()+interval '2 seconds') AT TIME ZONE 'UTC',
        'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') WHERE id=$1`, [shift]);
      await locker.query('BEGIN');
      await locker.query(lock, [shift]);
      const saved = assert.rejects(writeTransaction(pool, submit), /begonnen|nicht mehr offen/);
      void saved.catch(() => {});
      const deadline = Date.now() + 1500;
      while (!(await first<{ blocked: boolean }>(locker, `SELECT EXISTS (SELECT 1 FROM pg_stat_activity
        WHERE wait_event_type='Lock' AND pg_backend_pid()=ANY(pg_blocking_pids(pid))) AS blocked`))?.blocked) {
        assert.ok(Date.now() < deadline, 'Der Schreibvorgang muss vor Schichtbeginn an der Zeilensperre warten.');
        await Bun.sleep(20);
      }
      const time = await first<{ remaining: number }>(locker,
        'SELECT extract(epoch from (starts::timestamptz-clock_timestamp()))::float AS remaining FROM shifts WHERE id=$1', [shift]);
      assert.ok(time && time.remaining > 0);
      await locker.query('SELECT pg_sleep($1)', [time.remaining + 0.05]);
      assert.equal((await first<{ started: boolean }>(locker,
        'SELECT clock_timestamp()>=starts::timestamptz AS started FROM shifts WHERE id=$1', [shift]))?.started,true);
      await locker.query('COMMIT');
      await saved;
    } finally {
      await locker.query('ROLLBACK');
      locker.release();
    }
    assert.deepEqual(await state(pool),before);
  }
});

test('Nur belegte gleichartige Wiederholungen bestätigen eine eigene Absage oder einen Rückzug', async t => {
  const { pool, url, close } = await createTestDatabase();
  const authDb = createPool(url);
  const secret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = 'synthetic-withdraw-start-signing-secret';
  t.after(async () => {
    if (secret === undefined) delete process.env.CREW_AUTH_SECRET;
    else process.env.CREW_AUTH_SECRET = secret;
    await authDb.end();
    await close();
  });
  await pool.query(`DROP TABLE event_desk_projects;
    ALTER TABLE responses DROP COLUMN withdrawn_from;
    ALTER TABLE shifts DROP COLUMN predecessor;
    DROP TABLE placement_decisions;
    DROP TABLE IF EXISTS actual_shift_times; ALTER TABLE shifts DROP COLUMN IF EXISTS locked_event_title; ALTER TABLE qualification_requests DROP COLUMN IF EXISTS pdf_required; DROP TABLE IF EXISTS unavailable_days; ALTER TABLE people DROP COLUMN IF EXISTS unavailable_revision; DROP TABLE public_advertisements; DROP TABLE advertisement_portals; DROP TABLE advertisement_approvals; DROP TABLE advertisement_drafts; ALTER TABLE shifts DROP COLUMN IF EXISTS calendar_uid, DROP COLUMN IF EXISTS calendar_updated_at; DELETE FROM crew_schema WHERE version>=8`);
  const mira = await seed(pool);
  await migrate(pool);
  const origin = 'http://127.0.0.1:8080';
  const handle = createCrewHandler(pool,authDb,webConfig({CREW_ORIGIN:origin}));
  function visit(path: string, cookie = '', data?: FormFields) {
    return handle(new Request(origin + path,{method:data ? 'POST' : 'GET',body:data && encodeForm(data),headers:{Origin:origin,Cookie:cookie}}));
  }
  async function login(email: string, path: string) {
    const login = await visit('/anmelden','',{email,password});
    assert.equal(login.status,303);
    const cookie = login.headers.getSetCookie()[0]?.split(';')[0];
    assert.ok(cookie);
    return {cookie,formContext:profileFormContext(await (await visit(path,cookie)).text())};
  }
  const staff = await login(mira.email,'/');
  const admin = await login('dispo@example.test','/dispo');
  const assigned = {shift:13,status:'assigned',revision:1,formContext:staff.formContext};
  const interested = {...assigned,shift:14,status:'interested'};
  const removeShift = {shift:11,revision:1,formContext:admin.formContext};
  const release = {shift:12,person:mira.id,revision:1,formContext:admin.formContext};
  assert.equal((await visit('/absagen',staff.cookie,assigned)).status,303);
  assert.equal((await visit('/absagen',staff.cookie,interested)).status,303);
  assert.equal((await visit('/dispo/schicht-zuruecknehmen',admin.cookie,removeShift)).status,303);
  assert.equal((await visit('/dispo/platz-freigeben',admin.cookie,release)).status,303);
  const saved = await state(pool);
  assert.equal(saved.find(row => row.id===15)?.withdrawn_from,null);
  await pool.query("UPDATE shifts SET starts='2020-01-03T11:00:00.000Z'");
  assert.equal((await visit('/absagen',staff.cookie,assigned)).status,303);
  assert.equal((await visit('/absagen',staff.cookie,interested)).status,303);
  assert.equal((await visit('/dispo/schicht-zuruecknehmen',admin.cookie,removeShift)).status,303);
  assert.equal((await visit('/dispo/platz-freigeben',admin.cookie,release)).status,303);
  for (const data of [{...assigned,status:'interested'},{...interested,status:'assigned'},{...interested,shift:15}]) {
    const response = await visit('/absagen',staff.cookie,data);
    assert.equal(response.status,422);
    assert.match(await response.text(),/Zu meinen Rückmeldungen/);
  }
  const newSession = await login(mira.email,'/');
  assert.equal((await visit('/absagen',newSession.cookie,assigned)).status,422);
  assert.deepEqual(await state(pool),saved);
});
