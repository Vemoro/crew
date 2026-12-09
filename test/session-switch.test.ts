import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Pool } from 'pg';
import { createCrewHandler } from '../src/server/request';
import { webConfig } from '../src/server/web-config';
import { createTestDatabase, encodeForm, seedPerson, waitForTestPoolClosure, type FormFields } from './runtime';

test('Kontowechsel legt die neue Sitzung und den Widerruf gemeinsam fest', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const origin = 'http://127.0.0.1:8080';
  const secret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = 'synthetic-crew-session-switch-secret';
  const handle = createCrewHandler(pool, pool, webConfig({ CREW_ORIGIN: origin }));
  if (secret === undefined) delete process.env.CREW_AUTH_SECRET;
  else process.env.CREW_AUTH_SECRET = secret;
  const password = 'synthetic-crew-switch-password';
  await seedPerson(pool, 'mira@example.test', 'Mira Nord', password);
  await seedPerson(pool, 'leni@example.test', 'Leni Süd', password);
  await seedPerson(pool, 'andi@example.test', 'Andi West', password);
  await seedPerson(pool, 'dispo@example.test', 'Muster Dispo', password, 'admin');

  const visit = (path: string, cookie = '', data?: FormFields) => handle(new Request(origin + path, {
    method: data ? 'POST' : 'GET', headers: { Origin: origin, ...(cookie ? { Cookie: cookie } : {}) },
    body: data && encodeForm(data),
  }));
  const signIn = (email: string, cookie?: string) => visit('/anmelden', cookie, { email, password });
  const cookie = (response: Response) => response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
  const sessions = async () => (await pool.query('SELECT id,"userId","expiresAt" FROM auth_sessions ORDER BY id')).rows;
  const previous = cookie(await signIn('mira@example.test'));
  const unrelated = cookie(await signIn('dispo@example.test'));
  assert.ok(previous && unrelated);
  const before = await sessions();
  const { rows: [old] } = await pool.query<{ id: string }>(`SELECT s.id FROM auth_sessions s
    JOIN people p ON p.auth_id=s."userId" WHERE p.email='mira@example.test'`);
  await pool.query(`CREATE FUNCTION refuse_old_session_delete() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF EXISTS (SELECT 1 FROM people WHERE auth_id=OLD."userId" AND email='mira@example.test') THEN
        RAISE EXCEPTION 'Synthetischer Fehler beim Widerruf';
      END IF;
      RETURN OLD;
    END $$;
    CREATE TRIGGER refuse_old_session_delete BEFORE DELETE ON auth_sessions
    FOR EACH ROW EXECUTE FUNCTION refuse_old_session_delete();`);
  const failed = await signIn('leni@example.test', previous);
  assert.equal(failed.status, 500);
  assert.equal(cookie(failed), '');
  assert.deepEqual(await sessions(), before);
  assert.match(await (await visit('/', previous)).text(), /Mira Nord/);

  const application = await visit('/registrieren', previous,
    { email: 'neu@example.test', name: 'Neue Bewerbung', password });
  assert.equal(application.status, 200);
  assert.equal(cookie(application), '');
  assert.match(await application.text(), /Deine Bewerbung wurde gespeichert/);
  assert.deepEqual(await sessions(), before);
  assert.equal((await pool.query("SELECT count(*)::int AS count FROM people WHERE email='neu@example.test'")).rows[0].count, 1);
  await pool.query('DROP TRIGGER refuse_old_session_delete ON auth_sessions; DROP FUNCTION refuse_old_session_delete();');

  const wait = await pool.connect();
  await wait.query('BEGIN');
  await wait.query('SELECT pg_advisory_xact_lock(73676607)');
  const switches = ['leni@example.test','andi@example.test'].map(email => signIn(email, previous));
  let arrived = false;
  try {
    for (let attempt = 0; attempt < 100; attempt++) {
      const { rows } = await pool.query(`SELECT count(*)::int AS count FROM pg_stat_activity
        WHERE datname=current_database() AND wait_event='advisory' AND query='SELECT pg_advisory_xact_lock(73676607)'`);
      if (rows[0].count === 2) { arrived = true; break; }
      await Bun.sleep(20);
    }
  } finally {
    await wait.query('ROLLBACK');
    wait.release();
  }
  const [first, second] = await Promise.all(switches);
  assert.ok(arrived, 'Beide Anfragen müssen mit derselben alten Sitzung auf die Schreibsperre warten.');
  assert.deepEqual([first.status, second.status].sort(), [303, 422]);
  const winner = first.status === 303 ? first : second;
  const loser = first.status === 422 ? first : second;
  assert.ok(cookie(winner));
  assert.equal(cookie(loser), '');
  assert.match(await loser.text(), /Öffne Crew erneut/);
  assert.match(await (await visit('/', previous)).text(), /Bei Crew anmelden/);
  for (const order of [[first, second], [second, first]]) {
    const active = order.map(cookie).filter(Boolean).at(-1);
    assert.match(await (await visit('/', active)).text(), first.status === 303 ? /Leni Süd/ : /Andi West/);
  }
  const after = await sessions();
  assert.equal(after.length, before.length);
  assert.deepEqual(after.filter(row => before.some(prior => prior.id === row.id)), before.filter(prior => prior.id !== old.id));
  assert.match(await (await visit('/dispo', unrelated)).text(), /Personal und Einsätze/);
  const independent = await Promise.all([signIn('leni@example.test'), signIn('andi@example.test')]);
  assert.deepEqual(independent.map(response => response.status), [303, 303]);
  assert.equal(new Set(independent.map(cookie)).size, 2);
  await pool.query("UPDATE people SET access_suspended=1 WHERE email='neu@example.test'");
  const suspended = await signIn('neu@example.test');
  assert.equal(suspended.status, 422);
  assert.equal(cookie(suspended), '');
});

test('Ein in der datenbankseitigen Sitzungsabfrage wartender Wechsel überschreibt keine neue Sitzung', async t => {
  const { pool, url, close } = await createTestDatabase();
  const delayedPool = new Pool({ connectionString: url, max: 1, allowExitOnIdle: true });
  const endDelayedPool = waitForTestPoolClosure(delayedPool);
  t.after(async () => {
    try { await endDelayedPool(); } finally { await close(); }
  });
  const origin = 'http://127.0.0.1:8080';
  const config = webConfig({ CREW_ORIGIN: origin });
  const secret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = 'synthetic-crew-session-switch-secret';
  const handle = createCrewHandler(pool, pool, config);
  const delayed = createCrewHandler(pool, delayedPool, config);
  if (secret === undefined) delete process.env.CREW_AUTH_SECRET;
  else process.env.CREW_AUTH_SECRET = secret;
  const password = 'synthetic-crew-switch-password';
  await seedPerson(pool, 'mira@example.test', 'Mira Nord', password);
  await seedPerson(pool, 'leni@example.test', 'Leni Süd', password);
  await seedPerson(pool, 'andi@example.test', 'Andi West', password);
  const visit = (handler: typeof handle, path: string, cookie = '', data?: FormFields) => handler(new Request(origin + path, {
    method: data ? 'POST' : 'GET', headers: { Origin: origin, ...(cookie ? { Cookie: cookie } : {}) },
    body: data && encodeForm(data),
  }));
  const signIn = (handler: typeof handle, email: string, cookie?: string, recovery?: string) =>
    visit(handler, '/anmelden', cookie, { email, password, ...(recovery ? { staleSession: recovery } : {}) });
  const cookie = (response: Response) => response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
  const before = cookie(await signIn(handle, 'mira@example.test'));
  const busy = await delayedPool.connect();
  let winner: Response;
  let loser: Response;
  const waiting = signIn(delayed, 'andi@example.test', before);
  try {
    for (let attempt = 0; delayedPool.waitingCount < 1 && attempt < 100; attempt++) await Bun.sleep(20);
    assert.equal(delayedPool.waitingCount, 1);
    assert.match(await (await visit(handle, '/', before)).text(), /Mira Nord/);
    winner = await signIn(handle, 'leni@example.test', before);
    assert.equal(winner.status, 303);
  } finally {
    busy.release();
    loser = await waiting;
  }
  assert.equal(loser.status, 422);
  assert.equal(cookie(loser), '');
  assert.match(await loser.text(), /Öffne Crew erneut/);
  assert.equal((await pool.query('SELECT count(*)::int AS count FROM auth_sessions')).rows[0].count, 1);
  assert.match(await (await visit(handle, '/', cookie(winner))).text(), /Leni Süd/);

  const reopened = await (await visit(handle, '/anmelden', before)).text();
  const recovery = /name="staleSession" value="([^"]+)"/.exec(reopened)?.[1];
  assert.ok(recovery);
  assert.equal((await signIn(handle, 'andi@example.test', before, 'invalid')).status, 422);
  const retry = await signIn(handle, 'andi@example.test', before, recovery);
  assert.equal(retry.status, 303);
  assert.match(await (await visit(handle, '/', cookie(retry))).text(), /Andi West/);
  assert.match(await (await visit(handle, '/', cookie(winner))).text(), /Leni Süd/);
});
