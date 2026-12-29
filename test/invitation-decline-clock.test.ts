import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { writeTransaction } from '../src/server/db';
import { declineInvitation } from '../src/server/planning';
import { createTestDatabase, seedPerson } from './runtime';

async function fixture(t: TestContext) {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const person = await seedPerson(pool, 'mira@example.test', 'Mira Muster', 'synthetic-invitation-decline-clock-password');
  await pool.query("INSERT INTO events(id,title,location) VALUES (10,'Aufbau','Halle')");
  const invitation = async (id: number, seconds: number) => {
    await pool.query(`WITH clock AS (SELECT clock_timestamp() AT TIME ZONE 'UTC' AS at)
      INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
      SELECT $1,10,'Aufbau',to_char(at + $2 * interval '1 second','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        to_char(at + interval '4 hours','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),2,8000,'[]','[]','invite' FROM clock`, [id, seconds]);
    return (await pool.query<{ attempt: string }>(
      'INSERT INTO invitations(shift,person) VALUES ($1,$2) RETURNING attempt', [id, person.id])).rows[0].attempt;
  };
  const decline = (id: number, attempt: string) => writeTransaction(pool, db => declineInvitation(db, id, person.id, attempt));
  const state = async () => (await pool.query(`SELECT s.id,s.placement_revision,i.attempt,i.declined_at,
    (SELECT count(*)::int FROM responses r WHERE r.shift=s.id) AS replies
    FROM shifts s JOIN invitations i ON i.shift=s.id ORDER BY s.id`)).rows;
  return { pool, invitation, decline, state, person: person.id };
}

test('Persönliche Ablehnung bewahrt die Versuchskennung und bestätigt nur zulässige Wiederholungen', async t => {
  const { pool, invitation, decline, state, person } = await fixture(t);
  const valid = await invitation(11, 3600);
  const started = await invitation(12, -60);
  const answered = await invitation(13, 3600);
  const outdated = await invitation(14, 3600);
  await pool.query("INSERT INTO responses (shift,person,status,answers) VALUES (13,$1,'interested','[]')", [person]);
  await pool.query('UPDATE invitations SET attempt=gen_random_uuid() WHERE shift=14');
  await decline(11, valid);
  const saved = await state();
  assert.equal(saved[0].attempt, valid);
  assert.equal(saved[0].placement_revision, 2);
  assert.ok(saved[0].declined_at);
  await decline(11, valid);
  await assert.rejects(decline(12, started));
  await assert.rejects(decline(13, answered), /bereits geantwortet/);
  await assert.rejects(decline(14, outdated));
  assert.deepEqual(await state(), saved);
});

for (const lock of ['shift', 'invitation'] as const) {
  test(`Eine bis zum Schichtbeginn an ${lock} wartende Ablehnung lässt die Einladung offen`, async t => {
    const { pool, invitation, decline, state, person } = await fixture(t);
    const blocker = await pool.connect();
    let pending: Promise<void> | undefined;
    let attempt: string | undefined;
    try {
      const { rows: [{ pid }] } = await blocker.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
      await blocker.query('BEGIN');
      attempt = await invitation(11, 3);
      if (lock === 'shift') await blocker.query('SELECT id FROM shifts WHERE id=11 FOR UPDATE');
      else await blocker.query('SELECT attempt FROM invitations WHERE shift=11 AND person=$1 FOR UPDATE', [person]);
      pending = decline(11, attempt);
      void pending.catch(() => undefined);
      const deadline = Date.now() + 2000;
      for (;;) {
        const { rows: [{ blocked, ahead }] } = await pool.query<{ blocked: boolean; ahead: boolean }>(`SELECT
          EXISTS (SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND $1=ANY(pg_blocking_pids(pid))) AS blocked,
          (SELECT starts::timestamptz>clock_timestamp() FROM shifts WHERE id=11) AS ahead`, [pid]);
        assert.ok(ahead, 'Die Ablehnung muss vor Beginn auf die Sperre warten.');
        if (blocked) break;
        assert.ok(Date.now() < deadline, 'Der Ablehnungsversuch muss auf die Zeilensperre warten.');
        await Bun.sleep(20);
      }
      await blocker.query(`SELECT pg_sleep(greatest(0,extract(epoch FROM starts::timestamptz-clock_timestamp()))+0.02)
        FROM shifts WHERE id=11`);
      await blocker.query('COMMIT');
      await assert.rejects(pending);
    } finally {
      await blocker.query('ROLLBACK');
      blocker.release();
      await pending?.catch(() => undefined);
    }
    assert.deepEqual(await state(), [{ id: 11, placement_revision: 1, attempt, declined_at: null, replies: 0 }]);
  });
}
