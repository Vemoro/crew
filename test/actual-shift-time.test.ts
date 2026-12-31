import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveActualShiftTime } from '../src/server/actual-shift-time';
import type { Pool } from 'pg';
import { writeTransaction } from '../src/server/db';
import { migrate } from '../src/server/schema';
import { createHttpTest, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

test('Dispo speichert getrennte Ist-Zeiten nur an beendeten Einteilungen', async t => {
  const { pool, url, start } = await createHttpTest(t);
  const wp = 'synthetic-actual-time';
  const dispo = await seedPerson(pool, 'dispo@example.test', 'Dispo', wp, 'admin');
  const mira = await seedPerson(pool, 'mira@example.test', 'Mira Nord', wp);
  const lena = await seedPerson(pool, 'lena@example.test', 'Lena West', wp);
  const interested = await seedPerson(pool, 'felix@example.test', 'Felix West', wp);
  await pool.query(`INSERT INTO events (id,title,location) VALUES (10,'Stadtfest','Musterhalle');
    INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at) VALUES
    (11,10,'Aufbau','2020-07-14T20:00:00.000Z','2020-07-14T22:00:00.000Z',4,4800,'[]','[]','pool',NULL),
    (12,10,'Laufende Einteilung','2020-07-14T20:00:00.000Z','2099-07-14T22:01:00.000Z',4,4800,'[]','[]','pool',NULL),
    (13,10,'Rücknahme','2020-07-14T20:00:00.000Z','2020-07-14T22:01:00.000Z',4,4800,'[]','[]','pool','2020-07-12T10:00:00.000Z')`);
  await pool.query(`INSERT INTO responses (shift,person,status,answers) VALUES
    (11,$1,'assigned','[]'),(11,$2,'assigned','[]'),(11,$3,'interested','[]'),(12,$2,'assigned','[]'),(13,$2,'assigned','[]')`,
  [mira.id,lena.id,interested.id]);
  const snapshot = () => pool.query('SELECT r.*,s.starts,s.ends,s.cents,s.slots FROM responses r JOIN shifts s ON s.id=r.shift ORDER BY r.shift,r.person')
    .then(result => result.rows);
  const oldSchema = await snapshot();
  await pool.query('DROP TABLE actual_shift_times; ALTER TABLE shifts DROP COLUMN IF EXISTS locked_event_title; ALTER TABLE qualification_requests DROP COLUMN IF EXISTS pdf_required; DROP TABLE IF EXISTS unavailable_days; ALTER TABLE people DROP COLUMN IF EXISTS unavailable_revision; DROP TABLE public_advertisements; DROP TABLE advertisement_portals; DROP TABLE advertisement_approvals; DROP TABLE advertisement_drafts; ALTER TABLE shifts DROP COLUMN IF EXISTS calendar_uid, DROP COLUMN IF EXISTS calendar_updated_at; DELETE FROM crew_schema WHERE version>=13');
  await migrate(pool);
  assert.deepEqual(await snapshot(), oldSchema);
  assert.equal((await pool.query('SELECT * FROM placement_decisions')).rowCount, 0);
  const origin = await start();
  const detail = '/dispo/verlauf/10?schicht=11';
  async function visit(path: string, cookie = '', data?: FormFields) {
    return fetch(origin + path, { method: data ? 'POST' : 'GET', redirect: 'manual', proxy: false,
      headers: { origin, Cookie: cookie }, body: data && encodeForm(data) });
  }
  async function login(email: string, path: string) {
    const response = await visit('/anmelden', '', { email, password: wp });
    assert.equal(response.status, 303);
    const cookie = response.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie);
    return { cookie, formContext: profileFormContext(await (await visit(path, cookie)).text()) };
  }
  const admin = await login(dispo.email, '/dispo');
  const staff = await login(mira.email, '/');
  const write = (changes: FormFields = {}, cookie = admin.cookie) => visit('/dispo/ist-zeit', cookie,
    { formContext: admin.formContext, shift: 11, person: mira.id, actualRevision: 1,
      starts: '2020-07-14T23:15', ends: '2020-07-15T00:15', ...changes });
  const initial = await (await visit(detail, admin.cookie)).text();
  assert.equal(initial.match(/Keine Ist-Zeit erfasst\./g)?.length, 2);
  const another = await login(dispo.email, detail);
  const staleStart = await write({}, another.cookie);
  assert.equal(staleStart.status, 422);
  assert.match(await staleStart.text(), /früheren Sitzung/);
  assert.equal((await pool.query('SELECT * FROM actual_shift_times')).rowCount, 0);
  const malformed = await write({ starts: '2025-03-30T02:30' });
  assert.equal(malformed.status, 422);
  assert.match(await malformed.text(), /Gib eine gültige Ortszeit/);
  const invalidCases: FormFields[] = [{ starts: '' }, { ends: '' }, { starts: '0000-01-01T04:00' }, { ends: '2020-07-14T23:15' }, { ends: '2099-07-15T02:15' },
    { shift: 12, person: lena.id }, { shift: 13, person: lena.id }, { person: interested.id }];
  for (const changes of invalidCases) {
    assert.equal((await write(changes)).status, 422);
  }
  assert.equal((await write({}, '')).status, 422);
  assert.equal((await write({ formContext: staff.formContext }, staff.cookie)).status, 404);
  const plan = () => pool.query("SELECT starts,ends,slots,cents FROM shifts WHERE id=11").then(result => result.rows[0]);
  const before = await plan();
  const results = await Promise.all([write(),write({ ends: '2020-07-15T00:25' })]);
  assert.deepEqual(results.map(response => response.status).sort(), [303,422]);
  const winner = results[0].status === 303 ? '2020-07-14T22:15:00.000Z' : '2020-07-14T22:25:00.000Z';
  assert.deepEqual((await pool.query('SELECT ended,revision FROM actual_shift_times WHERE person=$1',[mira.id])).rows,
    [{ ended: new Date(winner), revision: 2 }]);
  assert.match(await results.find(response => response.status === 422)!.text(), /Die Einteilung oder ihre Ist-Zeit hat sich geändert/);
  assert.equal(results.find(response => response.status === 303)!.headers.get('location'), detail + '#istzeit-11-' + mira.id);
  const dual = await write({ person: lena.id, starts: '2025-10-26T02:50', startsChoice: '2025-10-26T00:50:00.000Z',
    ends: '2025-10-26T02:10', endsChoice: '2025-10-26T01:10:00.000Z' });
  assert.equal(dual.status, 303);
  const show = await (await visit(detail, admin.cookie)).text();
  assert.match(show, /Ist-Zeit: .*23:15.*00:(15|25)/s);
  assert.match(show, /02:50 \(UTC\+02:00\).*02:10 \(UTC\+01:00\)/s);
  assert.doesNotMatch(show, /02:(?:50|10) \(UTC[+-]\d\d:\d\d\) \(UTC/);
  assert.doesNotMatch(await (await visit('/', staff.cookie)).text(), /Ist-Zeit|23:15/);
  assert.deepEqual(await plan(), before);

  const corrected = await write({ actualRevision: 2, ends: '2020-07-15T00:30' });
  assert.equal(corrected.status, 303);
  const old = await write({ ends: '2020-07-14T23:15' });
  assert.equal(old.status, 422);
  assert.match(await old.text(), /Die Einteilung oder ihre Ist-Zeit hat sich geändert/);
  assert.equal((await write({ actualRevision: 1, ends: '2020-07-15T00:45' })).status, 422);
  assert.equal((await write({ actualRevision: 3 }, another.cookie)).status, 422);
  const dir = mkdtempSync(join(tmpdir(), 'crew-actual-time-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  function cli(command: string, ...args: string[]) {
    const result = Bun.spawnSync([process.execPath, 'src/cli/people.ts', command, ...args], { env: { ...process.env, DATABASE_URL: url } });
    assert.equal(result.exitCode, 0, result.stderr.toString());
  }
  for (const [person, started, ended] of [[mira,'2020-07-14T21:15:00.000Z','2020-07-14T22:30:00.000Z'],
    [lena,'2025-10-26T00:50:00.000Z','2025-10-26T01:10:00.000Z']] as const) {
    const output = join(dir, String(person.id));
    cli('export', person.email, output);
    const exported = JSON.parse(readFileSync(join(output,'profil.json'),'utf8'));
    assert.equal(exported.person.id, person.id);
    const entries = exported.responses as { shift_id: number; actual_started: string | null; actual_ended: string | null }[];
    const entry = entries.find(row => row.shift_id === 11);
    assert.ok(entry);
    assert.ok(entries.filter(row => row.shift_id !== 11).every(row => row.actual_started === null && row.actual_ended === null));
    assert.deepEqual([entry.actual_started,entry.actual_ended], [started,ended]);
  }
  const last = await seedPerson(pool, 'last@example.test', 'Lea Süd', wp);
  await pool.query("INSERT INTO responses (shift,person,status,answers) VALUES (11,$1,'assigned','[]')", [last.id]);
  const erase = async (person: typeof mira) => {
    const subprocess = Bun.spawn([process.execPath, 'src/cli/people.ts', 'erase', person.email, String(person.id)],
      { env: { ...process.env, DATABASE_URL: url }, stdout: 'pipe', stderr: 'pipe' });
    const [exit, out, error] = await Promise.all([subprocess.exited, new Response(subprocess.stdout).text(), new Response(subprocess.stderr).text()]);
    assert.equal(exit, 0, error);
    assert.doesNotMatch(out, /@example\.test|Mira Nord|Lea Süd|00:30/);
  };
  const submit = (person: number, revision: number) => write({ formContext: another.formContext,
    person, actualRevision: revision, ends: '2020-07-15T01:15' }, another.cookie);
  const otherProfile = () => pool.query('SELECT id,name,email,role,status FROM people WHERE id=$1', [lena.id]).then(result => result.rows);
  const originalProfile = await otherProfile();
  const assertCounts = async (anonymous: number, assigned: number) => {
    const { rows } = await pool.query(`SELECT anonymous_assigned,
      (SELECT count(*)::int FROM responses WHERE shift=11 AND status='assigned') AS assigned
      FROM shifts WHERE id=11`);
    assert.deepEqual(rows[0], { anonymous_assigned: anonymous, assigned });
    assert.deepEqual(await otherProfile(), originalProfile);
  };
  await assertCounts(0, 3);
  const [saved] = await queueWrites(pool, () => submit(mira.id, 3), () => erase(mira));
  assert.equal(saved.status, 303);
  await assertCounts(1, 2);
  assert.equal((await pool.query('SELECT 1 FROM actual_shift_times WHERE person=$1',[mira.id])).rowCount, 0);
  const [, erased] = await queueWrites(pool, () => erase(last), () => submit(last.id, 1));
  assert.equal(erased.status, 422);
  const erasedPage = await erased.text();
  assert.match(erasedPage, /keine beendete bestätigte Einteilung/);
  assert.doesNotMatch(erasedPage, /Lea Süd/);
  assert.deepEqual((await pool.query('SELECT person,ended FROM actual_shift_times WHERE shift=11')).rows,
    [{ person: lena.id, ended: new Date('2025-10-26T01:10:00.000Z') }]);
  await assertCounts(2, 1);
});

async function queueWrites<A, B>(pool: Pool, first: () => Promise<A>, second: () => Promise<B>) {
  const block = await pool.connect();
  let requests: [Promise<A>, Promise<B>];
  try {
    await block.query('BEGIN');
    await block.query('SELECT pg_advisory_xact_lock(73676607)');
    const a = first();
    await waitForWriters(pool, 1);
    const b = second();
    await waitForWriters(pool, 2);
    requests = [a,b];
  } finally {
    try { await block.query('ROLLBACK'); } finally { block.release(); }
  }
  return Promise.all(requests);
}

async function waitForWriters(pool: Pool, expected: number) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const { rows } = await pool.query(`SELECT count(*)::int AS waiting FROM pg_locks
      WHERE locktype='advisory' AND objid=73676607 AND NOT granted
        AND database=(SELECT oid FROM pg_database WHERE datname=current_database())`);
    if (rows[0].waiting === expected) return;
    await Bun.sleep(25);
  }
  assert.fail('Crew-Schreibanfragen sind nicht am Datenbank-Lock angekommen.');
}

test('Exaktes Schichtende und Zukunftsgrenze folgen der Datenbankuhr', async t => {
  const { pool } = await createHttpTest(t);
  const person = await seedPerson(pool, 'crew@example.test', 'Crew Beispiel', 'synthetic-clock-166');
  await pool.query(`CREATE SCHEMA synthetic_clock;
    CREATE FUNCTION synthetic_clock.statement_timestamp() RETURNS timestamptz LANGUAGE sql STABLE
      AS $$ SELECT timestamptz '2024-01-09T12:00:00.000000Z' $$;
    INSERT INTO events(id,title,location) VALUES (1,'Demo','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility) VALUES
      (1,1,'Abbau','2024-01-09T08:00:00Z','2024-01-09T12:00:00.000001Z',1,8000,'[]','[]','pool');`);
  await pool.query("INSERT INTO responses(shift,person,status,answers) VALUES (1,$1,'assigned','[]')", [person.id]);
  const form = new FormData();
  for (const [name, value] of Object.entries({ shift: 1, person: person.id, actualRevision: 1,
    formContext: 'synthetic-context', starts: '2024-01-09T12:30', ends: '2024-01-09T13:00' })) {
    form.set(name, String(value));
  }
  const save = () => writeTransaction(pool, async db => {
    await db.query('SET LOCAL search_path TO synthetic_clock,public,pg_catalog');
    return saveActualShiftTime(db, form, 'Europe/Berlin', 'synthetic-context');
  });
  await assert.rejects(save, /keine beendete bestätigte Einteilung/);
  await pool.query("UPDATE shifts SET ends='2024-01-09T12:00:00.000000Z' WHERE id=1");
  form.set('ends', '2024-01-09T13:01');
  await assert.rejects(save, { fields: { ends: 'Das tatsächliche Ende darf nicht in der Zukunft liegen.' } });
  form.set('ends', '2024-01-09T13:00');
  assert.equal(await save(), '/dispo/verlauf/1?schicht=1#istzeit-1-' + person.id);
  assert.deepEqual((await pool.query('SELECT ended FROM actual_shift_times')).rows,
    [{ ended: new Date('2024-01-09T12:00:00Z') }]);
});
