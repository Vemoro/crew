import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeTransaction } from '../src/server/db';
import { correctEvent } from '../src/server/planning';
import { createTestDatabase } from './runtime';

test('Eine bis nach Schichtbeginn wartende Einsatzkorrektur erhält die bisher sichtbaren Angaben', async t => {
  const {pool,close}=await createTestDatabase();
  t.after(close);
  await pool.query("INSERT INTO events(id,title,location,instructions) VALUES (10,'Aufbau','Alte Halle','Altes Tor')");
  await pool.query(`INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    SELECT id,10,'Aufbau',to_char(at + offset_hours * interval '1 hour' + interval '2 seconds','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      to_char(at + (offset_hours+1) * interval '1 hour','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),2,8000,'[]','[]','pool'
    FROM (SELECT clock_timestamp() AT TIME ZONE 'UTC' AS at) clock CROSS JOIN (VALUES (11,0),(12,2)) AS shifts(id,offset_hours)`);
  const visible=async () => (await pool.query(`SELECT s.id,coalesce(s.locked_event_title,e.title) AS title,coalesce(s.locked_location,e.location) AS location,
    coalesce(s.locked_instructions,e.instructions) AS instructions FROM shifts s JOIN events e ON e.id=s.event ORDER BY s.id`)).rows;
  const blocker=await pool.connect();
  let corrected: Promise<void> | undefined;
  try {
    const {pid}=(await blocker.query<{pid:number}>('SELECT pg_backend_pid() AS pid')).rows[0];
    await blocker.query('BEGIN');
    await blocker.query('SELECT id FROM events WHERE id=10 FOR UPDATE');
    corrected=writeTransaction(pool, db=>correctEvent(db,10,1,{ title:'Stadtfest Nord', location:'Neue Halle', instructions:'Neues Tor' }));
    void corrected.catch(() => undefined);
    const deadline=Date.now()+1500;
    for (;;) {
      const probe=await pool.query<{ blocked: boolean; ahead: boolean }>(`SELECT
        EXISTS (SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND $1=ANY(pg_blocking_pids(pid))) AS blocked,
        (SELECT starts::timestamptz>clock_timestamp() FROM shifts WHERE id=11) AS ahead`,[pid]);
      assert.ok(probe.rows[0].ahead,'Die Korrektur muss vor dem Beginn an der Sperre warten.');
      if (probe.rows[0].blocked) break;
      assert.ok(Date.now()<deadline,'Der Korrekturvorgang muss die Einsatzzeile sperren.');
      await Bun.sleep(20);
    }
    await blocker.query(`SELECT pg_sleep(greatest(0,extract(epoch FROM starts::timestamptz-clock_timestamp()))+0.02)
      FROM shifts WHERE id=11`);
    assert.deepEqual(await visible(),[
      {id:11,title:'Aufbau',location:'Alte Halle',instructions:'Altes Tor'},
      {id:12,title:'Aufbau',location:'Alte Halle',instructions:'Altes Tor'},
    ]);
    await blocker.query('COMMIT');
    await corrected;
  } finally {
    await blocker.query('ROLLBACK');
    blocker.release();
    await corrected?.catch(() => undefined);
  }
  assert.deepEqual(await visible(),[
    {id:11,title:'Aufbau',location:'Alte Halle',instructions:'Altes Tor'},
    {id:12,title:'Stadtfest Nord',location:'Neue Halle',instructions:'Neues Tor'},
  ]);
});

test('Einsatzkorrekturen behalten bei versetzter App-Uhr den je Schicht geltenden Stand', async t => {
  const {pool,close}=await createTestDatabase();
  t.after(close);
  await pool.query("INSERT INTO events(id,title,location,instructions) VALUES (10,'Aufbau','Halle A','Tor A')");
  await pool.query(`INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at)
    SELECT id,10,'Aufbau',to_char(at + begins * interval '1 hour','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      to_char(at + (begins+3) * interval '1 hour','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),2,8000,'[]','[]','pool',cancelled_at
    FROM (SELECT clock_timestamp() AT TIME ZONE 'UTC' AS at) clock CROSS JOIN
      (VALUES (11,-1,NULL),(12,1,NULL),(13,1,'2020-01-03T11:00:00.000Z'),(14,3,NULL)) AS shifts(id,begins,cancelled_at)`);
  const original=Date;
  async function correct(skew: number,revision: number,location: string,instructions: string) {
    const now=original.now()+skew;
    globalThis.Date=class extends original {
      constructor(value?: any){ super(value===undefined ? now : value); }
      static now(){return now;}
    } as DateConstructor;
    try {
      await writeTransaction(pool, db=>correctEvent(db,10,revision,{ title:'Einsatz ' + location, location, instructions }));
    } finally { globalThis.Date=original; }
  }
  await correct(-7_200_000,1,'Halle B','Tor B');
  await pool.query("UPDATE shifts SET starts='2020-01-03T11:00:00.000Z' WHERE id=12");
  await correct(7_200_000,2,'Halle C','Tor C');
  const current=await pool.query(`SELECT s.id,coalesce(s.locked_location,e.location) AS location,
    coalesce(s.locked_instructions,e.instructions) AS instructions FROM shifts s JOIN events e ON e.id=s.event ORDER BY s.id`);
  assert.deepEqual(current.rows,[
    {id:11,location:'Halle A',instructions:'Tor A'},
    {id:12,location:'Halle B',instructions:'Tor B'},
    {id:13,location:'Halle A',instructions:'Tor A'},
    {id:14,location:'Halle C',instructions:'Tor C'},
  ]);
  await assert.rejects(correct(0,2,'Ueberholt','Ueberholt'),/Einsatz hat sich geändert/);
  assert.deepEqual((await pool.query('SELECT location,instructions,revision FROM events WHERE id=10')).rows,
    [{location:'Halle C',instructions:'Tor C',revision:3}]);
});

test('Beim exakten Beginn hält die Korrektur den bisherigen Einsatznamen fest', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  await pool.query(`INSERT INTO events(id,title,location) VALUES (10,'Stadtfest West','Halle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility) VALUES
      (11,10,'Einlass','2050-06-02T10:00:00.000000Z','2050-06-02T12:00:00Z',1,8000,'[]','[]','pool'),
      (12,10,'Ausgabe','2050-06-02T10:00:00.000001Z','2050-06-02T12:00:00Z',1,8000,'[]','[]','pool')`);
  await writeTransaction(pool, db => {
    const clock = {
      query: ((sql: string, values?: unknown[]) =>
        db.query(sql.replace('clock_timestamp()', "timestamptz '2050-06-02T10:00:00Z'"), values)) as typeof db.query,
    };
    return correctEvent(clock,10,1,{ title:'Stadtfest Nord', location:'Halle', instructions:'' });
  });
  assert.deepEqual((await pool.query('SELECT id,locked_event_title FROM shifts ORDER BY id')).rows,
    [{id:11,locked_event_title:'Stadtfest West'},{id:12,locked_event_title:null}]);
});
