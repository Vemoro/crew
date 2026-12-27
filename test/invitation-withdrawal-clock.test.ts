import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { writeTransaction } from '../src/server/db';
import { withdrawInvitation } from '../src/server/planning';
import { createTestDatabase, seedPerson } from './runtime';

async function fixture(t: TestContext) {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const person = await seedPerson(pool, 'mira@example.test', 'Mira Muster', 'synthetic-invitation-withdrawal-clock-password');
  await pool.query("INSERT INTO events(id,title,location) VALUES (10,'Aufbau','Halle')");
  const invitation = async (id: number, seconds: number) => {
    await pool.query(`WITH clock AS (SELECT clock_timestamp() AT TIME ZONE 'UTC' AS at)
      INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
      SELECT $1,10,'Aufbau',to_char(at + $2 * interval '1 second','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        to_char(at + interval '4 hours','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),2,8000,'[]','[]','invite' FROM clock`, [id, seconds]);
    return (await pool.query<{ attempt: string }>(
      'INSERT INTO invitations(shift,person) VALUES ($1,$2) RETURNING attempt', [id, person.id])).rows[0].attempt;
  };
  const withdraw = (id: number, attempt: string) => writeTransaction(pool, db => withdrawInvitation(db, id, person.id, attempt));
  const state = async () => (await pool.query(`SELECT s.id,s.placement_revision,i.attempt,
    (SELECT count(*)::int FROM responses r WHERE r.shift=s.id) AS replies
    FROM shifts s LEFT JOIN invitations i ON i.shift=s.id ORDER BY s.id`)).rows;
  return { pool, invitation, withdraw, state, person: person.id };
}

test('Einzelrücknahmen verwenden die Datenbankzeit und erhalten abgelehnte Schreibversuche', async t => {
  const { pool, invitation, withdraw, state, person } = await fixture(t);
  const first = await invitation(11, 3600);
  const second = await invitation(12, 3600);
  const started = await invitation(13, -60);
  const answered = await invitation(14, 3600);
  await pool.query("INSERT INTO responses (shift,person,status,answers) VALUES (14,$1,'interested','[]')", [person]);
  const RealDate = Date;
  const skew = (hours: number) => class extends RealDate {
    constructor(value?: string | number) { super(value ?? RealDate.now() + hours * 3_600_000); }
    static now() { return RealDate.now() + hours * 3_600_000; }
  };
  try {
    globalThis.Date = skew(2) as DateConstructor;
    await withdraw(11, first);
    await withdraw(11, first);
    globalThis.Date = skew(-2) as DateConstructor;
    await withdraw(12, second);
    const fresh = (await pool.query<{ attempt: string }>(
      'INSERT INTO invitations(shift,person) VALUES (12,$1) RETURNING attempt', [person])).rows[0].attempt;
    assert.notEqual(fresh, second);
    await assert.rejects(withdraw(12, second), /Einladung hat sich geändert/);
    await assert.rejects(withdraw(13, started), /nicht mehr offen|Einladung hat sich geändert/);
    await assert.rejects(withdraw(14, answered), /bereits beantwortet/);
    assert.deepEqual(await state(), [
      { id: 11, placement_revision: 2, attempt: null, replies: 0 },
      { id: 12, placement_revision: 2, attempt: fresh, replies: 0 },
      { id: 13, placement_revision: 1, attempt: started, replies: 0 },
      { id: 14, placement_revision: 1, attempt: answered, replies: 1 },
    ]);
  } finally { globalThis.Date = RealDate; }
});

test('Eine bis zum Schichtbeginn verzögerte Einzelrücknahme erhält die Einladung', async t => {
  const { pool, invitation, withdraw, state, person } = await fixture(t);
  const blocker = await pool.connect();
  let pending: Promise<void> | undefined;
  let attempt: string | undefined;
  try {
    const { rows: [{ pid }] } = await blocker.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
    await blocker.query('BEGIN');
    attempt = await invitation(11, 3);
    await blocker.query('SELECT attempt FROM invitations WHERE shift=11 AND person=$1 FOR UPDATE', [person]);
    pending = withdraw(11, attempt);
    void pending.catch(() => undefined);
    const deadline = Date.now() + 2000;
    for (;;) {
      const { rows: [{ blocked, ahead }] } = await pool.query<{ blocked: boolean; ahead: boolean }>(`SELECT
        EXISTS (SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND $1=ANY(pg_blocking_pids(pid))) AS blocked,
        (SELECT starts::timestamptz>clock_timestamp() FROM shifts WHERE id=11) AS ahead`, [pid]);
      assert.ok(ahead, 'Die Rücknahme muss vor Beginn auf die Sperre warten.');
      if (blocked) break;
      assert.ok(Date.now() < deadline, 'Die Rücknahme muss die Einladungszeile sperren.');
      await Bun.sleep(20);
    }
    await blocker.query(`SELECT pg_sleep(greatest(0,extract(epoch FROM starts::timestamptz-clock_timestamp()))+0.02)
      FROM shifts WHERE id=11`);
    await blocker.query('COMMIT');
    await assert.rejects(pending, /nicht mehr offen|Einladung hat sich geändert/);
  } finally {
    await blocker.query('ROLLBACK');
    blocker.release();
    await pending?.catch(() => undefined);
  }
  assert.deepEqual(await state(), [{ id: 11, placement_revision: 1, attempt, replies: 0 }]);
});
