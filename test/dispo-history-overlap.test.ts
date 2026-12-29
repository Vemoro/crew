import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planningEvents } from '../src/server/dispo-read';
import { createTestDatabase, seedPerson } from './runtime';

type PlanNode = { Alias?: string; 'Actual Loops': number; Plans?: PlanNode[] };

function readsFor(node: PlanNode, alias: string): number[] {
  return [...(node.Alias === alias ? [node['Actual Loops']] : []),
    ...(node.Plans ?? []).flatMap(child => readsFor(child, alias))];
}

test('Die Überschneidungsanzeige liest keine Antworten aus dem Altbestand', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const mira = await seedPerson(pool,'mira@example.test','Mira Nord','synthetic-overlap-password');
  await pool.query(`
    INSERT INTO events(id,title,location) VALUES (10,'Stadtfest','Musterhalle'),(20,'Markt','Musterplatz');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
      SELECT id,CASE WHEN id%2=0 THEN 10 ELSE 20 END,'Alte Schicht','2020-01-03T08:00:00Z',
        '2020-01-03T10:00:00Z',2,8500,'[]','[]','pool' FROM generate_series(1,4096) id;
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility) VALUES
      (4100,10,'Aktuelle Schicht','2099-01-06T08:00:00Z','2099-01-06T12:00:00Z',2,8500,'[]','[]','pool');`);
  await pool.query(`INSERT INTO responses(shift,person,status,answers)
    SELECT id,$1,CASE WHEN id=4100 THEN 'interested' ELSE 'assigned' END,'[]' FROM shifts`,[mira.id]);
  await pool.query('ANALYZE');
  const snapshot = '2029-01-01T10:00:00Z';
  let plan: PlanNode | undefined;
  const observed = { query:(async (sql: string, args: unknown[]) => {
    const explained = await pool.query('EXPLAIN (ANALYZE, FORMAT JSON) ' + sql,args);
    plan = explained.rows[0]['QUERY PLAN'][0].Plan;
    return pool.query(sql,args);
  }) as typeof pool.query };
  const clean = (await planningEvents(observed,snapshot,'Europe/Berlin')).flatMap(event => event.shifts);
  assert.deepEqual(clean.map(shift => shift.id),[4100]);
  assert.equal(clean[0].replies[0].conflicting_shift,null);
  assert.ok(plan);
  assert.deepEqual(readsFor(plan,'booked'),[0],'Alte Zeitfenster lösen keinen Zugriff auf Einteilungen aus.');

  await pool.query(`INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility) VALUES
      (4101,20,'Zeitgleiche Schicht','2099-01-06T09:00:00Z','2099-01-06T11:00:00Z',1,8500,'[]','[]','pool')`);
  await pool.query("INSERT INTO responses(shift,person,status,answers) VALUES(4101,$1,'assigned','[]')",[mira.id]);
  const [detail] = await planningEvents(observed,snapshot,'Europe/Berlin', { shift:4100 });
  assert.equal(detail.shifts[0].replies[0].conflicting_shift,4101);
  assert.ok(plan);
  assert.deepEqual(readsFor(plan,'booked'),[1]);
});
