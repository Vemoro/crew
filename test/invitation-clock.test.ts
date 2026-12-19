import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { writeTransaction } from '../src/server/db';
import { inviteToShift } from '../src/server/planning';
import { createTestDatabase, seedPerson } from './runtime';

async function fixture(t: TestContext) {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const person = await seedPerson(pool, 'mira@example.test', 'Mira Muster', 'synthetic-invitation-test-password');
  await pool.query("INSERT INTO events(id,title,location) VALUES (10,'Aufbau','Halle')");
  const shift = (id: number, seconds: number) => pool.query(`WITH clock AS (SELECT clock_timestamp() AT TIME ZONE 'UTC' AS at)
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    SELECT $1,10,'Aufbau',to_char(at + $2 * interval '1 second','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      to_char(at + interval '4 hours','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),2,8000,'[]','[]','invite' FROM clock`, [id, seconds]);
  const invite = (id: number, revision = 1) => writeTransaction(pool, db => inviteToShift(db, id, person.id, revision));
  const state = async () => (await pool.query(`SELECT s.id,s.placement_revision,i.attempt
    FROM shifts s LEFT JOIN invitations i ON i.shift=s.id ORDER BY s.id`)).rows;
  return { pool, shift, invite, state, person: person.id };
}

test('Eine offene persönliche Einladung hängt nur von der PostgreSQL-Zeit ab', async t => {
  const { pool, shift, invite, state, person } = await fixture(t);
  await shift(11, 3600);
  await shift(12, 3600);
  await shift(13, -60);
  const RealDate = Date;
  const skew = (hours: number) => class extends RealDate {
    constructor(value?: string | number) { super(value ?? RealDate.now() + hours * 3_600_000); }
    static now() { return RealDate.now() + hours * 3_600_000; }
  };
  try {
    globalThis.Date = skew(2) as DateConstructor;
    await invite(11);
    const saved = await state();
    assert.ok(saved[0].attempt);
    await invite(11);
    assert.deepEqual(await state(), saved);
    globalThis.Date = skew(-2) as DateConstructor;
    await invite(12);
    const before = await state();
    await assert.rejects(invite(13), /offene Einladungsschicht/);
    await pool.query('UPDATE people SET access_suspended=1 WHERE id=$1', [person]);
    await assert.rejects(invite(12), /aktives Poolmitglied/);
    assert.deepEqual(await state(), before);
    assert.deepEqual(before.map(row => [row.placement_revision, Boolean(row.attempt)]),
      [[2, true], [2, true], [1, false]]);
  } finally { globalThis.Date = RealDate; }
});

for (const lock of ['shift', 'person'] as const) {
  test(`Eine bis nach Beginn auf ${lock} wartende Einladung bleibt wirkungslos`, async t => {
    const { pool, shift, invite, state, person } = await fixture(t);
    const blocker = await pool.connect();
    let pending: Promise<void> | undefined;
    try {
      const { rows: [{ pid }] } = await blocker.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
      await blocker.query('BEGIN');
      await shift(11, 3);
      if (lock === 'shift') await blocker.query('SELECT id FROM shifts WHERE id=11 FOR UPDATE');
      else await blocker.query('SELECT id FROM people WHERE id=$1 FOR UPDATE', [person]);
      pending = invite(11);
      void pending.catch(() => undefined);
      const deadline = Date.now() + 2000;
      for (;;) {
        const { rows: [{ blocked, ahead }] } = await pool.query<{ blocked: boolean; ahead: boolean }>(`SELECT
          EXISTS (SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND $1=ANY(pg_blocking_pids(pid))) AS blocked,
          (SELECT starts::timestamptz>clock_timestamp() FROM shifts WHERE id=11) AS ahead`, [pid]);
        assert.ok(ahead, 'Die Einladung muss vor Beginn auf die Sperre warten.');
        if (blocked) break;
        assert.ok(Date.now() < deadline, 'Der Einladungsversuch muss auf die Zeilensperre warten.');
        await Bun.sleep(20);
      }
      await blocker.query(`SELECT pg_sleep(greatest(0,extract(epoch FROM starts::timestamptz-clock_timestamp()))+0.02)
        FROM shifts WHERE id=11`);
      await blocker.query('COMMIT');
      await assert.rejects(pending, /offene Einladungsschicht|Einladungsschicht ist nicht mehr offen/);
    } finally {
      await blocker.query('ROLLBACK');
      blocker.release();
      await pending?.catch(() => undefined);
    }
    assert.deepEqual(await state(), [{ id: 11, placement_revision: 1, attempt: null }]);
  });
}
