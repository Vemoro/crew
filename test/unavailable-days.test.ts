import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Pool } from 'pg';
import { migrate, schemaStatus } from '../src/server/schema';
import { createHttpTest, createTestDatabase, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

test('Personal verwaltet nur eigene Tage, die Dispo kann trotz Hinweis einteilen', async t => {
  const { pool, url, start } = await createHttpTest(t);
  const wp = 'synthetic-calendar-day';
  await seedPerson(pool, 'dispo@example.test', 'Dispo', wp, 'admin');
  const mira = await seedPerson(pool, 'mira@example.test', 'Mira Nord', wp);
  const lena = await seedPerson(pool, 'lena@example.test', 'Lena West', wp);
  await pool.query("UPDATE people SET availability='Wochenenden' WHERE id=$1", [mira.id]);
  await pool.query(`INSERT INTO events (id,title,location) VALUES (10,'Stadtfest','Musterhalle');
    INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility) VALUES
    (11,10,'Vor Mitternacht','2099-07-14T20:00:00.000Z','2099-07-14T22:00:00.000Z',2,4800,'[]','[]','pool'),
    (12,10,'Über Mitternacht','2099-07-14T21:00:00.000Z','2099-07-14T22:01:00.000Z',2,4800,'[]','[]','pool'),
    (13,10,'Vor der Sommerzeit','2099-03-28T20:00:00Z','2099-03-28T23:00:00Z',1,4800,'[]','[]','pool'),
    (14,10,'Am Tag der Sommerzeit','2099-03-28T20:00:00Z','2099-03-28T23:00:00.000001Z',1,4800,'[]','[]','pool'),
    (15,10,'Vor der Winterzeit','2099-10-24T20:00:00Z','2099-10-24T22:00:00Z',1,4800,'[]','[]','pool'),
    (16,10,'Am Tag der Winterzeit','2099-10-24T20:00:00Z','2099-10-24T22:00:00.000001Z',1,4800,'[]','[]','pool')`);
  await pool.query("INSERT INTO responses (shift,person,status,answers) VALUES (11,$1,'interested','[]'),(12,$1,'interested','[]'),(12,$2,'interested','[]'),(13,$1,'interested','[]'),(14,$1,'interested','[]'),(15,$1,'interested','[]'),(16,$1,'interested','[]')", [mira.id,lena.id]);
  const origin = await start();
  async function visit(path: string, cookie = '', data?: FormFields, expected = 200) {
    const response = await fetch(origin + path, { method: data ? 'POST' : 'GET', redirect: 'manual', proxy: false,
      headers: { origin, Cookie: cookie }, body: data && encodeForm(data) });
    assert.equal(response.status, expected, path);
    return { body: await response.text(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  async function login(email: string, path = '/') {
    const { cookie } = await visit('/anmelden', '', { email, password: wp }, 303);
    assert.ok(cookie);
    return { cookie, formContext: profileFormContext((await visit(path, cookie)).body) };
  }
  const m = await login(mira.email);
  const l = await login(lena.email);
  const admin = await login('dispo@example.test', '/dispo');
  const save = (cookie: string, formContext: string, day: string, expected = 303, unavailableRevision = 1) =>
    visit('/nicht-verfuegbar', cookie, { formContext, day, unavailableRevision }, expected);
  await Promise.all([save(m.cookie, m.formContext, '2099-07-15'), save(m.cookie, m.formContext, '2099-07-15')]);
  await save(l.cookie, l.formContext, '2099-07-16');
  await save(m.cookie, m.formContext, '2099-02-29', 422);
  await save(m.cookie, m.formContext, '2000-01-01', 422);
  await save(l.cookie, m.formContext, '2099-07-17', 422);
  await save('', m.formContext, '2099-07-17', 422);
  await save(admin.cookie, admin.formContext, '2099-07-17', 404);
  const days = async () => (await pool.query("SELECT person,id,to_char(day,'YYYY-MM-DD') AS day FROM unavailable_days ORDER BY person,day")).rows;
  assert.deepEqual((await days()).map(row => [row.person,row.day]), [[mira.id,'2099-07-15'],[lena.id,'2099-07-16']]);
  const [{ id: stale }] = await days();
  await visit('/nicht-verfuegbar', l.cookie, { formContext: l.formContext, unavailableId: stale }, 303);
  assert.equal((await days()).length, 2);
  await removeWhileAdding(pool, mira.id, stale, async () => {
    const { body } = await save(m.cookie, m.formContext, '2099-07-15', 422);
    assert.match(body, /name="unavailableRevision" value="2"/);
    assert.match(body, /name="day"[^>]*value="2099-07-15"/);
  });
  assert.deepEqual((await days()).map(row => row.day), ['2099-07-16']);
  await save(m.cookie, m.formContext, '2099-07-15', 303, 2);
  await visit('/nicht-verfuegbar', m.cookie, { formContext: m.formContext, unavailableId: stale }, 303);
  assert.equal((await days()).length, 2);
  const own = (await visit('/', m.cookie)).body;
  assert.match(own, /Wochenenden/);
  assert.match(own, /Nicht verfügbare Tage.*15\.07\.2099/s);
  assert.doesNotMatch(own, /<time datetime="2099-07-16"/i);
  assert.doesNotMatch((await visit('/', l.cookie)).body, /<time datetime="2099-07-15"/i);

  const plan = (await visit('/dispo', admin.cookie)).body;
  const card = (view: string, shift: number) => view.split(`id="shift-${shift}"`)[1].split(/id="shift-\d+"|<\/article>/)[0];
  const first = card(plan, 11);
  const second = card(plan, 12);
  assert.doesNotMatch(first, /Nicht verfügbar am/);
  assert.equal((second.match(/Nicht verfügbar am/g) ?? []).length, 1);
  assert.match(second, /Mira Nord.*Nicht verfügbar am 15\.07\.2099/s);
  assert.doesNotMatch(second, /16\.07\.2099/);
  const facts = () => pool.query('SELECT slots,cents FROM shifts WHERE id=12').then(result => result.rows[0]);
  const before = await facts();
  await visit('/dispo/einteilen', admin.cookie, { formContext: admin.formContext, shift: 12, person: mira.id, revision: 1, placementRevision: 1 }, 303);
  assert.deepEqual(await facts(), before);
  assert.equal((await pool.query("SELECT status FROM responses WHERE shift=12 AND person=$1", [mira.id])).rows[0].status, 'assigned');
  assert.match(card((await visit('/dispo', admin.cookie)).body, 12), /Mira Nord.*Nicht verfügbar am 15\.07\.2099/s);
  await visit('/absagen', m.cookie, { formContext: m.formContext, shift: 12, status: 'assigned', revision: 1 }, 303);
  await save(m.cookie, m.formContext, '2099-03-29', 303, 2);
  await save(m.cookie, m.formContext, '2099-10-25', 303, 2);
  const transitions = (await visit('/dispo', admin.cookie)).body;
  assert.doesNotMatch(card(transitions, 13), /Nicht verfügbar am/);
  assert.match(card(transitions, 14), /Nicht verfügbar am 29\.03\.2099/);
  assert.doesNotMatch(card(transitions, 15), /Nicht verfügbar am/);
  assert.match(card(transitions, 16), /Nicht verfügbar am 25\.10\.2099/);

  const dir = mkdtempSync(join(tmpdir(), 'crew-unavailable-days-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  function cli(command: string, ...args: string[]) {
    const result = Bun.spawnSync([process.execPath, 'src/cli/people.ts', command, ...args], { env: { ...process.env, DATABASE_URL: url } });
    assert.equal(result.exitCode, 0, result.stderr.toString());
  }
  for (const [person, dates] of [[mira,['2099-03-29','2099-07-15','2099-10-25']],[lena,['2099-07-16']]] as const) {
    const output = join(dir, String(person.id));
    cli('export', person.email, output);
    assert.deepEqual(JSON.parse(readFileSync(join(output,'profil.json'),'utf8')).unavailable_days, dates);
  }
  await pool.query('ALTER TABLE unavailable_days DROP CONSTRAINT unavailable_days_person_fkey');
  cli('erase', mira.email, String(mira.id));
  assert.deepEqual((await days()).map(row => [row.person,row.day]), [[lena.id,'2099-07-16']]);
  cli('erase', lena.email, String(lena.id));
  assert.deepEqual(await days(), []);
});

async function removeWhileAdding(pool: Pool, person: number, entry: number, retry: () => Promise<unknown>) {
  const blocker = await pool.connect();
  let pending: Promise<unknown> | undefined;
  try {
    await blocker.query('BEGIN');
    const [{ pid }] = (await blocker.query('SELECT pg_backend_pid() AS pid')).rows;
    await blocker.query('UPDATE people SET unavailable_revision=unavailable_revision+1 WHERE id=$1', [person]);
    await blocker.query('DELETE FROM unavailable_days WHERE id=$1 AND person=$2', [entry, person]);
    pending = retry();
    void pending.catch(() => {});
    const timeout = Date.now()+6000;
    while (true) {
      const [{ blocked }] = (await blocker.query(`SELECT EXISTS (SELECT 1 FROM pg_stat_activity
        WHERE wait_event_type='Lock' AND $1=ANY(pg_blocking_pids(pid))) AS blocked`, [pid])).rows;
      if (blocked) break;
      assert.ok(Date.now()<timeout, 'Die Wiederholung wartet auf den aktuellen Profilstand.');
      await Bun.sleep(20);
    }
    await blocker.query('COMMIT');
    await pending;
  } finally {
    try { await blocker.query('ROLLBACK'); } finally { blocker.release(); }
    await pending?.catch(() => {});
  }
}

test('Schema 14 erhält vorhandene Einteilungen, Nachfolgetermine und Ist-Zeiten', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  await pool.query(`DROP TABLE unavailable_days;
    ALTER TABLE people DROP COLUMN unavailable_revision;
    ALTER TABLE shifts DROP COLUMN IF EXISTS locked_event_title; ALTER TABLE qualification_requests DROP COLUMN pdf_required;
    DROP TABLE public_advertisements; DROP TABLE advertisement_portals; DROP TABLE advertisement_approvals; DROP TABLE advertisement_drafts; ALTER TABLE shifts DROP COLUMN IF EXISTS calendar_uid, DROP COLUMN IF EXISTS calendar_updated_at; DELETE FROM crew_schema WHERE version>=14`);
  const mira = await seedPerson(pool, 'mira@example.test', 'Mira Nord', 'synthetic-schema-14');
  await pool.query("UPDATE people SET availability='Wochenenden' WHERE id=$1", [mira.id]);
  await pool.query(`INSERT INTO events(id,title,location) VALUES (10,'Stadtfest','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility,predecessor)
    VALUES (11,10,'Aufbau','2099-01-03T11:00Z','2099-01-03T13:00Z',1,8000,'[]','[]','pool',NULL),
           (12,10,'Nachfolgetermin','2099-01-04T11:00Z','2099-01-04T13:00Z',1,8000,'[]','[]','draft',11)`);
  await pool.query("INSERT INTO responses(shift,person,status,answers) VALUES (11,$1,'assigned','[]')", [mira.id]);
  await pool.query("INSERT INTO placement_decisions(shift,person,decision) VALUES (11,$1,'assigned')", [mira.id]);
  await pool.query(`INSERT INTO actual_shift_times(shift,person,started,ended,revision)
    VALUES (11,$1,'2099-01-03T11:01Z','2099-01-03T13:02Z',2)`, [mira.id]);

  const snapshot = async () => (await pool.query(`SELECT
    (SELECT jsonb_agg(to_jsonb(s) - 'calendar_uid' - 'calendar_updated_at' ORDER BY id) FROM shifts s) AS shifts,
    (SELECT json_agg(responses ORDER BY shift,person) FROM responses) AS responses,
    (SELECT json_agg(placement_decisions ORDER BY id) FROM placement_decisions) AS decisions,
    (SELECT json_agg(actual_shift_times ORDER BY shift,person) FROM actual_shift_times) AS actual,
    (SELECT availability FROM people WHERE id=$1) AS availability`, [mira.id])).rows[0];
  const before = await snapshot();
  assert.equal(await schemaStatus(pool), 'pending');
  await migrate(pool);
  await migrate(pool);
  assert.equal(await schemaStatus(pool), 'ready');
  assert.deepEqual(await snapshot(), {
    ...before, shifts: before.shifts.map((shift: Record<string, unknown>) => ({ ...shift, locked_event_title: null })),
  });
  assert.deepEqual((await pool.query('SELECT unavailable_revision FROM people WHERE id=$1', [mira.id])).rows,
    [{ unavailable_revision: 1 }]);
  assert.equal((await pool.query('SELECT * FROM unavailable_days')).rowCount, 0);
});
