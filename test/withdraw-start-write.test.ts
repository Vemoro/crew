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
  const fixtures: { shift: number; sql: string; submit: (db: Query) => Promise<void> }[] = [
    { shift:11, sql:'WITH decision AS', submit:db => cancelShift(db,11,1) },
    { shift:12, sql:"UPDATE responses SET status='withdrawn'", submit:db => releasePlace(db,12,mira.id,1) },
    { shift:13, sql:"UPDATE responses SET status='withdrawn'", submit:db => withdraw(db,13,mira.id,1,'assigned') },
    { shift:14, sql:"UPDATE responses SET status='withdrawn'", submit:db => withdraw(db,14,mira.id,1,'interested') },
  ];
  for (const {shift, sql, submit} of fixtures) {
    const start = new Date(Date.now() + 1500).toISOString();
    await pool.query('UPDATE shifts SET starts=$2 WHERE id=$1', [shift,start]);
    let reachedWrite = false;
    await assert.rejects(writeTransaction(pool, db => {
      const query = async (statement: string, values?: unknown[]) => {
        if (statement.startsWith(sql)) {
          const time = await first<{ remaining: number }>(db,
            'SELECT extract(epoch from ($1::timestamptz-clock_timestamp()))::float AS remaining', [start]);
          assert.ok(time && time.remaining > 0);
          await db.query('SELECT pg_sleep($1)', [time.remaining + 0.05]);
          assert.equal((await first<{ started: boolean }>(db, 'SELECT clock_timestamp() >= $1::timestamptz AS started', [start]))?.started,true);
          reachedWrite = true;
        }
        return db.query(statement,values);
      };
      return submit({query} as Query);
    }), /begonnen|nicht mehr offen/);
    assert.ok(reachedWrite);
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
  await pool.query('ALTER TABLE responses DROP COLUMN withdrawn_from; DELETE FROM crew_schema WHERE version=8;');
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
