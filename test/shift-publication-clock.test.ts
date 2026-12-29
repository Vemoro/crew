import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createCrewHandler } from '../src/server/request';
import { webConfig } from '../src/server/web-config';
import { createTestDatabase, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

async function publicationFixture(t: TestContext) {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const origin = 'http://127.0.0.1:8080';
  const password = 'synthetic-crew-publication-password';
  const secret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = 'synthetic-crew-publication-clock-secret';
  const handle = createCrewHandler(pool, pool, webConfig({ CREW_ORIGIN: origin }), 'UTC');
  if (secret === undefined) delete process.env.CREW_AUTH_SECRET;
  else process.env.CREW_AUTH_SECRET = secret;
  await seedPerson(pool, 'dispo@example.test', 'Dispo Muster', password, 'admin');
  await pool.query("INSERT INTO events(id,title,location) VALUES (10,'Aufbau','Halle')");
  const post = (path: string, data: FormFields, cookie?: string) => handle(new Request(origin + path, {
    method: 'POST', headers: { Origin: origin, ...(cookie ? { Cookie: cookie } : {}) }, body: encodeForm(data),
  }));
  const login = await post('/anmelden', { email: 'dispo@example.test', password });
  assert.equal(login.status, 303);
  const cookie = login.headers.getSetCookie()[0].split(';')[0];
  const home = await handle(new Request(origin + '/dispo', { headers: { Cookie: cookie } }));
  const formContext = profileFormContext(await home.text());
  const publish = (data: FormFields) => post('/dispo/sichtbarkeit', { revision: 1, formContext, ...data }, cookie);
  const shift = (id: number, seconds: number) => pool.query(`WITH clock AS (SELECT clock_timestamp() AT TIME ZONE 'UTC' AS at)
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    SELECT $1,10,'Aufbau',to_char(at + $2 * interval '1 second','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      to_char(at + interval '4 hours','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),2,8000,'[]','[]','draft' FROM clock`, [id, seconds]);
  const state = async () => (await pool.query('SELECT id,visibility,placement_revision FROM shifts ORDER BY id')).rows;
  const edit = (data: FormFields) => post('/dispo/schicht-bearbeiten', { revision: 1, formContext, ...data }, cookie);
  return { pool, publish, edit, shift, state };
}

test('Schichtveröffentlichung verwendet bei Vorschau und Bestätigung die PostgreSQL-Zeit', async t => {
  const { pool, publish, shift, state } = await publicationFixture(t);
  await shift(11, 3600);
  await shift(12, 3600);
  await shift(13, 3600);
  await shift(14, 3600);
  const RealDate = Date;
  const skew = (hours: number) => class extends RealDate {
    constructor(value?: string | number) { super(value ?? RealDate.now() + hours * 3_600_000); }
    static now() { return RealDate.now() + hours * 3_600_000; }
  };
  try {
    for (const [future, past, audience] of [[11, 13, 'pool'], [12, 14, 'invite']] as const) {
      globalThis.Date = skew(2) as DateConstructor;
      const current = await publish({ shift: future, audience });
      assert.equal(current.status, 200);
      assert.equal((await publish({ shift: future, publishAudience: audience, formContext: profileFormContext(await current.text()) })).status, 303);
      globalThis.Date = RealDate;
      const old = await publish({ shift: past, audience });
      assert.equal(old.status, 200);
      const formContext = profileFormContext(await old.text());
      await pool.query(`UPDATE shifts SET starts=to_char((clock_timestamp()-interval '1 minute') AT TIME ZONE 'UTC',
        'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') WHERE id=$1`, [past]);
      globalThis.Date = skew(-2) as DateConstructor;
      const outdated = await publish({ shift: past, audience });
      assert.equal(outdated.status, 422);
      assert.match(await outdated.text(), /bereits veröffentlicht oder hat begonnen/);
      const confirmation = await publish({ shift: past, publishAudience: audience, formContext });
      assert.equal(confirmation.status, 422);
      assert.match(await confirmation.text(), /bereits veröffentlicht oder hat begonnen/);
    }
  } finally { globalThis.Date = RealDate; }
  assert.deepEqual(await state(), [
    { id: 11, visibility: 'pool', placement_revision: 2 },
    { id: 12, visibility: 'invite', placement_revision: 2 },
    { id: 13, visibility: 'draft', placement_revision: 1 },
    { id: 14, visibility: 'draft', placement_revision: 1 },
  ]);
});

test('Veröffentlichung nach Sperrwartezeit lässt den Entwurf unverändert', async t => {
  const { pool, publish, shift, state } = await publicationFixture(t);
  await shift(11, 3);
  const preview = await publish({ shift: 11, audience: 'pool' });
  assert.equal(preview.status, 200);
  const formContext = profileFormContext(await preview.text());
  const blocker = await pool.connect();
  let publication: Promise<Response> | undefined;
  try {
    const { rows: [{ pid }] } = await blocker.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
    await blocker.query('BEGIN');
    await blocker.query('SELECT id FROM shifts WHERE id=11 FOR UPDATE');
    publication = publish({ shift: 11, publishAudience: 'pool', formContext });
    void publication.catch(() => undefined);
    const deadline = Date.now() + 2000;
    for (;;) {
      const { rows: [{ blocked, ahead }] } = await pool.query<{ blocked: boolean; ahead: boolean }>(`SELECT
        EXISTS (SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND $1=ANY(pg_blocking_pids(pid))) AS blocked,
        (SELECT starts::timestamptz>clock_timestamp() FROM shifts WHERE id=11) AS ahead`, [pid]);
      assert.ok(ahead, 'Die Veröffentlichung muss vor Beginn auf die Sperre warten.');
      if (blocked) break;
      assert.ok(Date.now() < deadline, 'Die Veröffentlichung muss die Schichtzeile sperren.');
      await Bun.sleep(20);
    }
    await blocker.query(`SELECT pg_sleep(greatest(0,extract(epoch FROM starts::timestamptz-clock_timestamp()))+0.02)
      FROM shifts WHERE id=11`);
    await blocker.query('COMMIT');
    const response = await publication;
    assert.equal(response.status, 422);
    assert.match(await response.text(), /bereits veröffentlicht oder hat begonnen/);
  } finally {
    await blocker.query('ROLLBACK');
    blocker.release();
    await publication?.catch(() => undefined);
  }
  assert.deepEqual(await state(), [{ id: 11, visibility: 'draft', placement_revision: 1 }]);
});

test('Entwurfsänderung prüft die alte und die vorgeschlagene Startzeit in PostgreSQL', async t => {
  const { pool, edit, shift, state } = await publicationFixture(t);
  await shift(11, 3600);
  await shift(12, -60);
  const fields = { title: 'Neuer Aufbau', starts: '2099-01-03T11:00', ends: '2099-01-03T13:00', slots: 2, pay: '80' };
  const old = await edit({ ...fields, shift: 12 });
  assert.equal(old.status, 422);
  assert.match(await old.text(), /Schichtentwurf hat sich geändert/);
  const past = await edit({ ...fields, shift: 11, starts: '2020-01-03T11:00', ends: '2020-01-03T13:00' });
  assert.equal(past.status, 422);
  assert.match(await past.text(), /Der Beginn muss in der Zukunft liegen/);
  assert.equal((await pool.query('SELECT revision FROM events WHERE id=10')).rows[0].revision, 1);

  const RealDate = Date;
  class SkewedDate extends RealDate {
    constructor(value?: string | number) { super(value ?? RealDate.now() + 2 * 3_600_000); }
    static now() { return RealDate.now() + 2 * 3_600_000; }
  }
  const { rows: [{ minute }] } = await pool.query<{ minute: string }>(
    `SELECT to_char((clock_timestamp()+interval '30 minutes') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI') AS minute`);
  try {
    globalThis.Date = SkewedDate as DateConstructor;
    const invalid = await edit({ ...fields, shift: 11, pay: 'ungültig' });
    assert.equal(invalid.status, 422);
    const invalidForm = await invalid.text();
    assert.match(invalidForm, /Gib die Vergütung in Euro mit höchstens zwei Nachkommastellen ein/);
    assert.match(invalidForm, /name="pay"[^>]*value="ungültig"/);
    assert.equal((await edit({ ...fields, shift: 11, starts: minute })).status, 303);
  } finally { globalThis.Date = RealDate; }
  assert.deepEqual(await state(), [
    { id: 11, visibility: 'draft', placement_revision: 2 },
    { id: 12, visibility: 'draft', placement_revision: 1 },
  ]);
  assert.equal((await pool.query('SELECT revision FROM events WHERE id=10')).rows[0].revision, 2);
});

test('Entwurfsänderung nach Sperrwartezeit lässt Schicht und Einsatz unverändert', async t => {
  const { pool, edit, shift, state } = await publicationFixture(t);
  await shift(11, 3);
  const blocker = await pool.connect();
  let editing: Promise<Response> | undefined;
  try {
    const { rows: [{ pid }] } = await blocker.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
    await blocker.query('BEGIN');
    await blocker.query('SELECT id FROM shifts WHERE id=11 FOR UPDATE');
    editing = edit({ shift: 11, title: 'Neuer Aufbau', starts: '2099-01-03T11:00', ends: '2099-01-03T13:00', slots: 2, pay: '80' });
    void editing.catch(() => undefined);
    const deadline = Date.now() + 2000;
    for (;;) {
      const { rows: [{ blocked, ahead }] } = await pool.query<{ blocked: boolean; ahead: boolean }>(`SELECT
        EXISTS (SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND $1=ANY(pg_blocking_pids(pid))) AS blocked,
        (SELECT starts::timestamptz>clock_timestamp() FROM shifts WHERE id=11) AS ahead`, [pid]);
      assert.ok(ahead, 'Die Bearbeitung muss vor Beginn auf die Sperre warten.');
      if (blocked) break;
      assert.ok(Date.now() < deadline, 'Die Bearbeitung muss die Schichtzeile sperren.');
      await Bun.sleep(20);
    }
    await blocker.query(`SELECT pg_sleep(greatest(0,extract(epoch FROM starts::timestamptz-clock_timestamp()))+0.02)
      FROM shifts WHERE id=11`);
    await blocker.query('COMMIT');
    const result = await editing;
    assert.equal(result.status, 422);
    assert.match(await result.text(), /Schichtentwurf hat sich geändert/);
  } finally {
    await blocker.query('ROLLBACK');
    blocker.release();
    await editing?.catch(() => undefined);
  }
  assert.deepEqual(await state(), [{ id: 11, visibility: 'draft', placement_revision: 1 }]);
  assert.equal((await pool.query('SELECT revision FROM events WHERE id=10')).rows[0].revision, 1);
});
