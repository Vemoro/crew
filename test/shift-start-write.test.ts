import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setSystemTime } from 'bun:test';
import { createPool, first, writeTransaction, type Query } from '../src/server/db';
import { assign, respond } from '../src/server/planning';
import { createCrewHandler } from '../src/server/request';
import { webConfig } from '../src/server/web-config';
import { createTestDatabase, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

const timezone = 'Europe/Berlin';
const started = /Die Schicht hat bereits begonnen/;
const password = 'synthetic-shift-start-password';

async function seedShifts(db: Query) {
  await db.query(`INSERT INTO events (id,title,location) VALUES (10,'Stadtfest West','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    SELECT id,10,format('Aufbau %s',id),format('2099-01-%sT11:00:00.000Z',id),format('2099-01-%sT13:00:00.000Z',id),2,8000,
      '[]','["Welche Aufgabe?"]',visibility FROM (VALUES (11,'pool'),(12,'invite'),(13,'pool'),(14,'invite'),(15,'pool'),(16,'pool')) AS fixture(id,visibility)`);
}

test('Startgrenze gilt noch im INSERT, bei erneuter Bewerbung und im UPDATE zur Einteilung', { timeout: 15_000 }, async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const mira = await seedPerson(pool, 'mira@example.test', 'Mira Nord', password);
  await seedShifts(pool);
  await pool.query(`INSERT INTO invitations (shift,person) VALUES (12,$1),(14,$1)`, [mira.id]);
  const invitation = (await pool.query<{ attempt: string }>('SELECT attempt FROM invitations WHERE shift=12')).rows[0].attempt;
  await pool.query(`INSERT INTO responses (shift,person,status,answers,revision,released_by_dispo) VALUES
    (12,$1,'withdrawn','["Frühere Antwort"]',3,1),(13,$1,'interested','["Offene Antwort"]',4,0),
    (14,$1,'interested','["Weitere Antwort"]',2,0)`, [mira.id]);
  const snapshot = async (id: number) => ({
    replies: (await pool.query('SELECT * FROM responses WHERE shift=$1 ORDER BY person', [id])).rows,
    decisions: (await pool.query('SELECT id FROM placement_decisions WHERE shift=$1', [id])).rows,
    shift: await first(pool, 'SELECT placement_revision,anonymous_assigned,slots FROM shifts WHERE id=$1', [id]),
  });
  const cases: { shift: number; write: string; submit: (db: Query) => Promise<void> }[] = [
    { shift: 11, write: 'INSERT INTO responses', submit: db => respond(db, 11, mira.id, 0, ['Neue Antwort'], timezone, null) },
    { shift: 12, write: 'INSERT INTO responses', submit: db => respond(db, 12, mira.id, 3, ['Erneute Antwort'], timezone, invitation) },
    { shift: 13, write: "UPDATE responses SET status='assigned'", submit: db => assign(db, 13, mira.id, 4, timezone, 1) },
    { shift: 14, write: "UPDATE responses SET status='assigned'", submit: db => assign(db, 14, mira.id, 2, timezone, 1) },
  ];
  for (const { shift, write, submit } of cases) {
    const before = await snapshot(shift);
    const start = new Date(Date.now() + 1500).toISOString();
    await pool.query('UPDATE shifts SET starts=$2 WHERE id=$1', [shift, start]);
    let reachedWrite = false;
    await assert.rejects(writeTransaction(pool, db => {
      const query = async (statement: string, values?: unknown[]) => {
        if (statement.includes(write)) {
          const time = await first<{ remaining: number }>(db,
            'SELECT extract(epoch from ($1::timestamptz-clock_timestamp()))::float AS remaining', [start]);
          assert.ok(time && time.remaining > 0);
          await db.query('SELECT pg_sleep($1)', [time.remaining + 0.05]);
          assert.equal((await first<{ started: boolean }>(db, 'SELECT clock_timestamp() >= $1::timestamptz AS started', [start]))?.started, true);
          reachedWrite = true;
        }
        return db.query(statement, values);
      };
      return submit({ query } as Query);
    }), started);
    assert.ok(reachedWrite);
    assert.deepEqual(await snapshot(shift), before);
  }
});

test('Wartende Wiederbewerbung und Einteilung prüfen den Beginn nach der Zeilensperre', { timeout: 15_000 }, async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const mira = await seedPerson(pool, 'mira@example.test', 'Mira Nord', password);
  await seedShifts(pool);
  await pool.query(`INSERT INTO responses (shift,person,status,answers,revision,withdrawn_from) VALUES
    (11,$1,'withdrawn','["Frühere Antwort"]',1,'interested'),(13,$1,'interested','["Offene Antwort"]',1,NULL)`, [mira.id]);

  const cases = [
    { shift: 11, submit: (db: Query) => respond(db, 11, mira.id, 1, ['Erneute Antwort'], timezone, null) },
    { shift: 13, submit: (db: Query) => assign(db, 13, mira.id, 1, timezone, 1) },
  ];
  for (const { shift, submit } of cases) {
    await pool.query(`UPDATE shifts SET starts=to_char((clock_timestamp()+interval '2 seconds') AT TIME ZONE 'UTC',
      'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') WHERE id=$1`, [shift]);
    const snapshot = () => pool.query(`SELECT r.*,s.placement_revision FROM responses r
      JOIN shifts s ON s.id=r.shift WHERE r.shift=$1`, [shift]);
    const before = (await snapshot()).rows;
    const locker = await pool.connect();
    try {
      await locker.query('BEGIN');
      await locker.query('SELECT shift FROM responses WHERE shift=$1 FOR UPDATE', [shift]);
      const completion = assert.rejects(writeTransaction(pool, submit), started);
      void completion.catch(() => {});
      try {
        const deadline = Date.now() + 1200;
        let waiting = false;
        while (!waiting && Date.now() < deadline) {
          const activity = await first<{ waiting: boolean }>(pool, `SELECT EXISTS (SELECT 1 FROM pg_stat_activity
            WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%responses%') AS waiting`);
          waiting = Boolean(activity?.waiting);
          if (!waiting) await Bun.sleep(20);
        }
        assert.ok(waiting, 'Die Schreibtransaktion wartet nachweisbar auf die Zeilensperre.');
        await pool.query(`SELECT pg_sleep(greatest(0,extract(epoch FROM (starts::timestamptz-clock_timestamp())))+0.05)
          FROM shifts WHERE id=$1`, [shift]);
      } finally { await locker.query('ROLLBACK'); }
      await completion;
      assert.deepEqual((await snapshot()).rows,before);
    } finally { locker.release(); }
  }
});

test('Eine wiederholte Bewerbung benötigt weiterhin die geprüfte Pflichtqualifikation', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const person = await seedPerson(pool, 'mira@example.test', 'Mira Nord', password);
  await seedShifts(pool);
  await pool.query(`UPDATE shifts SET requirements='[{"name":"funk","timing":"apply"}]' WHERE id=11`);
  await pool.query("INSERT INTO qualifications (id,person,name,verified) VALUES (1,$1,'funk',1)", [person.id]);
  const apply = () => writeTransaction(pool, db => respond(db, 11, person.id, 0, ['Synthetische Antwort'], timezone, null));
  await apply();
  const saved = (await pool.query('SELECT * FROM responses')).rows;
  await pool.query('UPDATE qualifications SET verified=0 WHERE id=1');
  await assert.rejects(apply, /fehlen geprüfte Qualifikationen/);
  await pool.query("UPDATE shifts SET starts='2020-01-01T10:00:00.000Z' WHERE id=11");
  await assert.rejects(apply, /fehlen geprüfte Qualifikationen/);
  await pool.query('UPDATE qualifications SET verified=1 WHERE id=1');
  await apply();
  assert.deepEqual((await pool.query('SELECT * FROM responses')).rows, saved);
});

test('Portale bestätigen nach Schichtbeginn ausschließlich gültige bereits gespeicherte Aktionen', async t => {
  const database = await createTestDatabase();
  const db = database.pool;
  const authDb = createPool(database.url);
  const secret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = 'synthetic-shift-start-test-signing-secret';
  t.after(async () => {
    if (secret === undefined) delete process.env.CREW_AUTH_SECRET;
    else process.env.CREW_AUTH_SECRET = secret;
    await authDb.end();
    await database.close();
  });
  const origin = 'http://127.0.0.1:8080';
  const handle = createCrewHandler(db, authDb, webConfig({ CREW_ORIGIN: origin }));
  const mira = await seedPerson(db, 'mira@example.test', 'Mira Nord', password);
  const leni = await seedPerson(db, 'leni@example.test', 'Leni Süd', password);
  await seedPerson(db, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
  await seedShifts(db);
  await db.query('INSERT INTO invitations (shift,person) VALUES (12,$1),(14,$2)', [mira.id, leni.id]);
  async function visit(path: string, cookie = '', data?: FormFields) {
    const response = await handle(new Request(origin + path, { method: data ? 'POST' : 'GET', body: data && encodeForm(data),
      headers: { Origin: origin, Cookie: cookie } }));
    return { status: response.status, html: await response.text(), cookie: response.headers.getSetCookie()[0]?.split(';')[0],
      location: response.headers.get('location') };
  }
  async function login(email: string) {
    const response = await visit('/anmelden', '', { email, password });
    assert.equal(response.status, 303);
    assert.ok(response.cookie);
    return response.cookie;
  }
  async function interest(shift: number, cookie: string) {
    const detail = await visit(`/schichten/${shift}`, cookie);
    assert.equal(detail.status, 200);
    const form: FormFields = { shift, formContext: profileFormContext(detail.html), replyRevision: 0, answer: 'Synthetische Antwort' };
    const invitation = /name="invitation" value="([a-f0-9-]+)"/.exec(detail.html)?.[1];
    if (invitation) form.invitation = invitation;
    return form;
  }
  const staff = await login(mira.email);
  const other = await login(leni.email);
  const dispo = await login('dispo@example.test');
  const poolForm = await interest(11, staff);
  const assignmentForm = await interest(12, staff);
  const withdrawnForm = await interest(13, staff);
  const lateForm = await interest(14, other);
  for (const data of [poolForm, assignmentForm, withdrawnForm]) assert.equal((await visit('/interesse', staff, data)).status, 303);
  const adminContext = profileFormContext((await visit('/dispo', dispo)).html);
  const placement = { shift: 12, person: mira.id, revision: 1, placementRevision: 1, formContext: adminContext };
  assert.equal((await visit('/dispo/einteilen', dispo, placement)).status, 303);
  assert.equal((await visit('/absagen', staff, { shift: 13, formContext: withdrawnForm.formContext, status: 'interested', revision: 1 })).status, 303);
  const reopenForm = { ...await interest(13, staff), replyRevision: 1 };
  const before = await db.query('SELECT * FROM responses ORDER BY shift,person');
  const revisions = await db.query('SELECT id,placement_revision FROM shifts ORDER BY id');
  await db.query(`UPDATE shifts SET starts='2020-01-01T10:00:00.000Z' WHERE id IN (11,12,13,14)`);

  assert.equal((await visit('/interesse', staff, poolForm)).location, '/#bewerbungen');
  assert.equal((await visit('/dispo/einteilen', dispo, placement)).location, '/dispo#shift-12');
  for (const [cookie, data] of [[staff, { ...poolForm, answer: 'Abweichend' }], [staff, withdrawnForm], [staff, reopenForm], [other, lateForm]] as const) {
    const failure = await visit('/interesse', cookie, data);
    assert.equal(failure.status, 422);
    assert.match(failure.html, started);
    assert.match(failure.html, /href="\/#bewerbungen">Zu meinen Rückmeldungen/);
    assert.doesNotMatch(failure.html, /action="\/interesse"/);
  }
  assert.equal((await visit('/interesse', await login(mira.email), poolForm)).status, 422);
  assert.equal((await visit('/dispo/einteilen', await login('dispo@example.test'), placement)).status, 422);
  assert.equal((await visit('/schichten/12', other)).status, 404);
  assert.deepEqual((await db.query('SELECT * FROM responses ORDER BY shift,person')).rows, before.rows);
  assert.deepEqual((await db.query('SELECT id,placement_revision FROM shifts ORDER BY id')).rows, revisions.rows);

  const openForm = await interest(15, other);
  assert.equal((await visit('/interesse', staff, await interest(16, staff))).status, 303);
  const openAtDatabase = new Date(Date.now() + 60_000).toISOString();
  const begunAtDatabase = new Date(Date.now() - 60_000).toISOString();
  await db.query('UPDATE shifts SET starts=$1 WHERE id=15', [openAtDatabase]);
  await db.query('UPDATE shifts SET starts=$1 WHERE id IN (14,16)', [begunAtDatabase]);
  try {
    setSystemTime(new Date(Date.now() + 120_000));
    assert.equal((await visit('/interesse', other, openForm)).status, 303);
    assert.equal((await visit('/dispo/einteilen', dispo, { ...placement, shift: 15, person: leni.id })).status, 303);
    setSystemTime();
    setSystemTime(new Date(Date.now() - 120_000));
    assert.equal((await visit('/schichten/14', other)).status, 404);
    const lateInterest = await visit('/interesse', other, lateForm);
    assert.equal(lateInterest.status, 422);
    assert.match(lateInterest.html, /Die Schicht hat bereits begonnen[^]*Zu meinen Rückmeldungen/);
    assert.doesNotMatch(lateInterest.html, /action="\/interesse"/);
    const latePlacement = await visit('/dispo/einteilen', dispo, { ...placement, shift: 16 });
    assert.equal(latePlacement.status, 422);
    assert.match(latePlacement.html, /href="#shift-16">Zur Schicht mit der Fehlermeldung/);
    assert.doesNotMatch(latePlacement.html, /action="\/dispo\/einteilen"/);
    assert.equal((await first<{ status: string }>(db, 'SELECT status FROM responses WHERE shift=16'))?.status, 'interested');
  } finally {
    setSystemTime();
  }
});
