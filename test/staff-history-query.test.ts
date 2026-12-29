import assert from 'node:assert/strict';
import { test } from 'node:test';
import { portalShifts } from '../src/server/staff-shifts';
import { createTestDatabase, seedPerson } from './runtime';

type PlanNode = { 'Relation Name'?: string; 'Actual Rows': number; 'Actual Loops': number; Plans?: PlanNode[] };

function readsFor(node: PlanNode, relation: string): number[] {
  return [...(node['Relation Name'] === relation ? [node['Actual Rows']*node['Actual Loops']] : []),
    ...(node.Plans ?? []).flatMap(child => readsFor(child, relation))];
}

test('Der Portalabfrageplan liest bei großem Altbestand nur aktuelle Antwortdetails', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const mira = await seedPerson(pool,'mira@example.test','Mira Nord','synthetic-personal-query-plan');
  await pool.query(`
    INSERT INTO events(id,title,location) VALUES(10,'Stadtfest','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
      SELECT id,10,'Archiv','2020-01-03T08:00:00Z','2020-01-03T12:00:00Z',1,8000,'[]','[]','invite'
      FROM generate_series(1,4096) id;
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
      VALUES(4100,10,'Aktuell','2099-01-03T08:00:00Z','2099-01-03T12:00:00Z',1,8000,'[]','[]','invite');`);
  await pool.query(`INSERT INTO responses(shift,person,status,answers)
    SELECT id,$1,CASE WHEN id=4100 THEN 'assigned' ELSE 'interested' END,'[]' FROM shifts`,[mira.id]);
  await pool.query('INSERT INTO invitations(shift,person) SELECT id,$1 FROM shifts',[mira.id]);
  await pool.query('ANALYZE');
  let plan: PlanNode | undefined;
  const observed = { query:(async (sql: string, args: unknown[]) => {
    const explained = await pool.query('EXPLAIN (ANALYZE,FORMAT JSON) '+sql,args);
    plan = explained.rows[0]['QUERY PLAN'][0].Plan;
    return pool.query(sql,args);
  }) as typeof pool.query };
  const visible = await portalShifts(observed,mira.id,'2029-01-01T10:00:00Z');
  assert.deepEqual(visible.map(shift => [shift.id,shift.reply_status,shift.filled]),[[4100,'assigned',1]]);
  assert.ok(plan);
  assert.deepEqual(readsFor(plan,'responses'),[1,1]);
  assert.deepEqual(readsFor(plan,'invitations'),[1]);
});
