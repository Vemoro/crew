import assert from 'node:assert/strict';
import { setSystemTime } from 'bun:test';
import { test } from 'node:test';
import type { Query } from '../src/server/db';
import { adminHome } from '../src/views/admin';
import { staffHome } from '../src/views/staff';
import { createTestDatabase, seedPerson } from './runtime';

test('Personal und Dispo behalten bei versetzter Anwendungsuhr die laufende Schicht', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const password = 'synthetic-planning-clock';
  const admin = await seedPerson(pool,'dispo@example.test','Dispo Beispiel',password,'admin');
  const mira = await seedPerson(pool,'mira@example.test','Mira Nord',password);
  const noa = await seedPerson(pool,'noa@example.test','Noa West',password);
  const clock = (await pool.query<{ at: Date }>('SELECT clock_timestamp() AS at')).rows[0].at;
  const begins = new Date(clock.getTime() - 60_000).toISOString();
  const ends = new Date(clock.getTime() + 60_000).toISOString();
  await pool.query(`INSERT INTO events (id,title,location,instructions)
    VALUES (10,'Stadtfest','Musterhalle','Treffpunkt Tor 4')`);
  await pool.query(`INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    VALUES (11,10,'Eigener Funkdienst',$1,$2,2,8000,'[]','[]','invite'),
    (12,10,'Fremde Einladung','2099-01-03T11:00:00.000Z','2099-01-03T13:00:00.000Z',2,8000,'[]','[]','invite')`, [begins,ends]);
  await pool.query('INSERT INTO invitations VALUES (11,$1),(12,$2)', [mira.id,noa.id]);
  await pool.query(`INSERT INTO responses (shift,person,status,answers) VALUES (11,$1,'assigned','[]')`, [mira.id]);

  const timezone = 'Europe/Berlin';
  const formContext = 'synthetic-clock-portal';
  const firstView = (person: typeof mira) => staffHome(pool,{...person,status:'active'},timezone,{formContext});
  for (const skew of [-120_000,120_000]) {
    try {
      setSystemTime(new Date(clock.getTime() + skew));
      const portal = await firstView(mira);
      const inside = portal.match(/<h2>Als Nächstes<\/h2>(.*?)<\/section>/s)?.[1];
      assert.match(portal,/Bevorstehende Schichten<\/span><strong>0<\/strong>/);
      assert.match(portal,/Erwartete Vergütung<\/span><strong>80,00\s€/);
      assert.match(inside ?? '',/Eigener Funkdienst.*Läuft/s);
      assert.doesNotMatch(portal,/Fremde Einladung|cancel-11/);
      const other = await firstView(noa);
      assert.doesNotMatch(other,/Eigener Funkdienst|Treffpunkt Tor 4/);
      const dispo = await adminHome(pool,admin,timezone,formContext,'synthetic-clock-secret');
      assert.match(dispo,/id="shift-11"/);
      assert.doesNotMatch(dispo,/id="cancel-dispo-11"|data-shift-history="true"/);
      assert.match(dispo,/id="cancel-dispo-12"/);
    } finally {
      setSystemTime();
    }
  }
  assert.deepEqual((await pool.query('SELECT starts,ends FROM shifts WHERE id=11')).rows,[{starts:begins,ends}]);
});

test('Die Übersichten werten Beginn, Ende, Rücknahme und Mitternacht am selben Datenbankzeitpunkt aus', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const admin = await seedPerson(pool,'dispo@example.test','Dispo Beispiel','synthetic-clock-boundary','admin');
  const mira = await seedPerson(pool,'mira@example.test','Mira Nord','synthetic-clock-boundary');
  const starts = '2030-01-03T22:00:00.000Z';
  const ends = '2030-01-04T00:00:00.000Z';
  await pool.query("INSERT INTO events (id,title,location) VALUES (10,'Stadtfest','Musterhalle'),(20,'Markt','Marktplatz')");
  await pool.query(`INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at) VALUES
    (11,10,'Funkdienst',$1,$2,2,8000,'[]','[]','pool',NULL),
    (12,20,'Zurückgenommener Aufbau',$1,$2,2,9000,'[]','[]','pool','2030-01-03T18:00:00.000Z')`, [starts,ends]);
  await pool.query("INSERT INTO responses (shift,person,status,answers) VALUES (11,$1,'assigned','[]'),(12,$1,'assigned','[]')", [mira.id]);
  await pool.query("INSERT INTO qualifications (id,person,name,verified,valid_until) VALUES (1,$1,'Funk',1,'2030-01-03')", [mira.id]);
  const formContext = 'synthetic-clock-boundary';
  function at(timestamp: string) {
    let reads = 0;
    const query = ((sql: string, args?: unknown[]) => {
      if (sql !== 'SELECT clock_timestamp() AS time') return pool.query(sql,args);
      reads++;
      return pool.query('SELECT $1::timestamptz AS time', [timestamp]);
    }) as Query['query'];
    return { query, reads: () => reads };
  }
  const staff = (db: Query) => staffHome(db,{...mira,status:'active'},'Europe/Berlin',{formContext});
  const dispo = (db: Query) => adminHome(db,admin,'Europe/Berlin',formContext,'synthetic-clock-secret');
  const before = at('2030-01-03T21:59:59.999Z');
  const beforeDispo = await dispo(before);
  assert.equal(before.reads(),1);
  assert.match(beforeDispo,/id="cancel-dispo-11"/);
  assert.match(beforeDispo,/Frühere und zurückgenommene Schichten<\/summary>.*id="shift-12"/s);
  const beforePersonal = await staff(at('2030-01-03T21:59:59.999Z'));
  assert.match(beforePersonal,/Bevorstehende Schichten<\/span><strong>1<\/strong>/);
  assert.match(beforePersonal,/Meine Rückmeldungen.*Zurückgenommener Aufbau/s);
  assert.doesNotMatch(beforePersonal,/Vergangene Rückmeldungen|Abgelaufen/);

  const started = await staff(at(starts));
  assert.match(started,/Funkdienst.*Läuft/s);
  assert.match(started,/Erwartete Vergütung<\/span><strong>80,00\s€/);
  assert.doesNotMatch(await dispo(at(starts)),/id="cancel-dispo-11"/);
  const atMidnight = '2030-01-03T23:00:00.000Z';
  assert.match(await staff(at(atMidnight)),/Abgelaufen/);
  assert.match(await dispo(at(atMidnight)),/Abgelaufen/);

  const ended = await staff(at(ends));
  assert.match(ended,/Erwartete Vergütung<\/span><strong>0,00\s€/);
  assert.match(ended,/Vergangene Rückmeldungen.*Funkdienst/s);
  assert.match(ended,/Vergangene Rückmeldungen.*Zurückgenommener Aufbau/s);
  assert.match(await dispo(at(ends)),/Frühere und zurückgenommene Schichten<\/summary>.*id="shift-11"/s);
});

test('Eine verzögerte Dispo-Schichtdarstellung übernimmt den Zeitpunkt vom Abrufbeginn', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const admin = await seedPerson(pool,'dispo@example.test','Dispo Beispiel','synthetic-delayed-planning','admin');
  await pool.query("INSERT INTO events (id,title,location) VALUES (10,'Stadtfest','Musterhalle')");
  await pool.query(`INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    SELECT 11,10,'Funkdienst',to_char(at+interval '2 seconds','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      to_char(at+interval '1 hour','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),2,8000,'[]','[]','pool'
    FROM (SELECT clock_timestamp() AT TIME ZONE 'UTC' AS at) clock`);
  let waited = false;
  const query = (async (sql: string, args?: unknown[]) => {
    if (sql.startsWith('SELECT r.*,p.name,p.email,p.access_suspended')) {
      const { rows } = await pool.query<{ seconds: number }>(`SELECT
        extract(epoch FROM starts::timestamptz-clock_timestamp())::float AS seconds FROM shifts WHERE id=11`);
      assert.ok(rows[0].seconds > 0);
      await pool.query('SELECT pg_sleep($1)',[rows[0].seconds + 0.05]);
      waited = true;
    }
    return pool.query(sql,args);
  }) as Query['query'];
  const firstView = await adminHome({query},admin,'Europe/Berlin','synthetic-clock-boundary','synthetic-clock-secret');
  assert.ok(waited);
  assert.match(firstView,/id="cancel-dispo-11"/);
  const secondView = await adminHome(pool,admin,'Europe/Berlin','synthetic-clock-boundary','synthetic-clock-secret');
  assert.match(secondView,/id="shift-11"/);
  assert.doesNotMatch(secondView,/id="cancel-dispo-11"/);
});
