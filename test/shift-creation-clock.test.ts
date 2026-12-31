import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { planningShiftPath } from '../src/planning-links';
import { submitPlanning } from '../src/server/actions';
import { writeTransaction } from '../src/server/db';
import { newShiftAttempt } from '../src/server/shift-attempt';
import { createTestDatabase } from './runtime';

const creator = 'synthetic-dispo-a';
const secret = 'synthetic-shift-creation-clock-secret';
const context = 'synthetic-session-a';

function draft(starts: string, ends: string) {
  const form = new FormData();
  for (const [field, value] of Object.entries({
    event: '10', title: 'Aufbau', starts, ends, slots: '2', pay: '14,00',
    shiftAttempt: newShiftAttempt(secret, 10, creator), formContext: context,
  })) form.set(field, value);
  return form;
}

test('Entwurfsanlage verlangt nach dem Update ein neues Formular und erhält alte Quittungen', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  await pool.query("INSERT INTO events(id,title,location) VALUES (10,'Aufbau','Halle')");
  const request = randomUUID();
  const proof = createHmac('sha256', secret).update(`crew:shift:${request}:10:${creator}`).digest('hex');
  const fields = draft('2099-01-03T11:00', '2099-01-03T13:00');
  fields.set('shiftAttempt', `${request}.${proof}`);
  fields.set('apply', 'j\u030c');
  const submit = () => writeTransaction(pool, db =>
    submitPlanning(db, '/dispo/schicht', fields, 'UTC', creator, secret, context));
  await assert.rejects(submit(), /Wähle die Vorlage erneut/);
  assert.equal((await pool.query('SELECT id FROM shifts')).rowCount, 0);
  const { rows: [saved] } = await pool.query(`INSERT INTO shifts(event,title,starts,ends,slots,cents,requirements,questions,visibility,draft_request)
    VALUES (10,'Aufbau','2099-01-03T11:00:00Z','2099-01-03T13:00:00Z',2,1400,'[]','[]','draft',$1)
    RETURNING id`, [request]);
  assert.equal(await submit(), `/dispo#shift-${saved.id}`);
  assert.equal((await pool.query('SELECT id FROM shifts')).rowCount, 1);
});

test('Entwurfsanlage verwendet PostgreSQL-Zeit und erhält gespeicherte Wiederholungen', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  await pool.query("INSERT INTO events(id,title,location) VALUES (10,'Aufbau','Halle')");
  const { rows: [clock] } = await pool.query<{ at: Date }>('SELECT clock_timestamp() AS at');
  const minute = (offset: number) => new Date(clock.at.getTime() + offset * 60_000).toISOString().slice(0, 16);
  const first = draft(minute(10), minute(20));
  const second = draft(minute(15), minute(20));
  const past = draft(minute(-10), minute(20));
  const now = draft(minute(0), minute(20));
  const submit = (form: FormData, person = creator, session = context) =>
    writeTransaction(pool, db => submitPlanning(db, '/dispo/schicht', form, 'UTC', person, secret, session));
  const RealDate = Date;
  const skew = (minutes: number) => class extends RealDate {
    constructor(value?: string | number) { super(value ?? clock.at.getTime() + minutes * 60_000); }
    static now() { return clock.at.getTime() + minutes * 60_000; }
  };
  try {
    globalThis.Date = skew(60) as DateConstructor;
    const saved = await submit(first);
    assert.ok(saved);
    assert.match(saved, /^\/dispo#shift-\d+$/);
    globalThis.Date = skew(-60) as DateConstructor;
    assert.match(await submit(second) ?? '', /^\/dispo#shift-\d+$/);
    await assert.rejects(submit(past), /Zukunft starten/);
    await assert.rejects(submit(now), /Zukunft starten/);
    const shift = saved.split('-').at(-1)!;
    await pool.query("UPDATE shifts SET starts='2020-01-03T11:00:00.000Z' WHERE id=$1", [shift]);
    assert.equal(await submit(first, creator, 'synthetic-new-session'), planningShiftPath(shift));
    await assert.rejects(submit(first, 'synthetic-dispo-b'), /Schichtformular ist nicht mehr aktuell/);
    await assert.rejects(submit(draft(minute(30), minute(40)), creator, 'synthetic-new-session'), /früheren Sitzung/);
  } finally { globalThis.Date = RealDate; }
  assert.equal((await pool.query('SELECT id FROM shifts')).rowCount, 2);
  assert.equal((await pool.query('SELECT revision FROM events WHERE id=10')).rows[0].revision, 3);
});

test('Eine bis zum Schichtbeginn gesperrte Erstanlage speichert keinen Entwurf', { timeout: 75_000 }, async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  await pool.query("INSERT INTO events(id,title,location) VALUES (10,'Aufbau','Halle')");
  const { rows: [clock] } = await pool.query<{ starts: Date; ends: Date }>(`WITH minute AS (
    SELECT date_trunc('minute',clock_timestamp()+interval '3 seconds') AS at
  ) SELECT at+interval '1 minute' AS starts,at+interval '11 minutes' AS ends FROM minute`);
  const fields = draft(clock.starts.toISOString().slice(0, 16), clock.ends.toISOString().slice(0, 16));
  const submit = () => writeTransaction(pool, db =>
    submitPlanning(db, '/dispo/schicht', fields, 'UTC', creator, secret, context));
  const blocker = await pool.connect();
  let recorded: Promise<string | null> | undefined;
  try {
    const { rows: [{ pid }] } = await blocker.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
    await blocker.query('BEGIN');
    await blocker.query('SELECT id FROM events WHERE id=10 FOR UPDATE');
    recorded = submit();
    void recorded.catch(() => undefined);
    const deadline = Date.now() + 2500;
    for (;;) {
      const { rows: [{ blocked, ahead }] } = await pool.query<{ blocked: boolean; ahead: boolean }>(`SELECT
        EXISTS (SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND $1=ANY(pg_blocking_pids(pid))) AS blocked,
        $2::timestamptz>clock_timestamp() AS ahead`, [pid, clock.starts]);
      assert.ok(ahead, 'Die Anlage muss vor Beginn auf die Sperre warten.');
      if (blocked) break;
      assert.ok(Date.now() < deadline, 'Die Anlage muss die Einsatzzeile sperren.');
      await Bun.sleep(20);
    }
    await blocker.query('SELECT pg_sleep(greatest(0,extract(epoch FROM $1::timestamptz-clock_timestamp()))+0.02)', [clock.starts]);
    await blocker.query('COMMIT');
    await assert.rejects(recorded, /Zukunft starten/);
  } finally {
    await blocker.query('ROLLBACK');
    blocker.release();
    await recorded?.catch(() => undefined);
  }
  assert.equal((await pool.query('SELECT id FROM shifts')).rowCount, 0);
  assert.equal((await pool.query('SELECT revision FROM events WHERE id=10')).rows[0].revision, 1);
  fields.set('starts', new Date(clock.starts.getTime() + 300_000).toISOString().slice(0, 16));
  assert.match(await submit() ?? '', /^\/dispo#shift-\d+$/);
});
