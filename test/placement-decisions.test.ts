import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { shiftQuery } from '../src/server/planning';
import { migrate } from '../src/server/schema';
import { currentPlacementRevision, createHttpTest, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

test('Dispo-Schreibvorgänge und Besetzungsentscheidungen bleiben gemeinsam nachvollziehbar', async t => {
  const { pool, url, start } = await createHttpTest(t);
  const wp = 'synthetic-placement-decisions';
  const dispo = await seedPerson(pool, 'dispo@example.test', 'Dispo', wp, 'admin');
  const mira = await seedPerson(pool, 'mira@example.test', 'Mira Nord', wp);
  const lena = await seedPerson(pool, 'lena@example.test', 'Lena West', wp);
  const noa = await seedPerson(pool, 'noa@example.test', 'Noa Ost', wp);
  await pool.query(`INSERT INTO events (id,title,location) VALUES (10,'Stadtfest','Musterhalle');
    INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility) VALUES
    (11,10,'Aufbau','2099-07-14T20:00:00.000Z','2099-07-14T22:00:00.000Z',4,4800,'[]','[]','pool'),
    (12,10,'Altbestand','2020-07-14T20:00:00.000Z','2020-07-14T22:00:00.000Z',4,4800,'[]','[]','pool')`);
  await pool.query(`INSERT INTO responses (shift,person,status,answers) VALUES
    (11,$1,'interested','[]'),(11,$2,'interested','[]'),(11,$3,'interested','[]'),(12,$2,'assigned','[]')`, [mira.id,lena.id,noa.id]);
  const origin = await start();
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
  const other = await login(lena.email, '/');
  const post = async (action: string, person: number, revision: number) => visit('/dispo/' + action, admin.cookie,
    { formContext: admin.formContext, shift: 11, person, revision, placementRevision: await currentPlacementRevision(pool, 11) });
  const decisions = async () => (await pool.query('SELECT person,decision FROM placement_decisions WHERE shift=11 ORDER BY id')).rows;
  assert.match(await (await visit('/dispo/verlauf/10', admin.cookie)).text(), /Altbestand.*Keine Besetzungsentscheidungen aufgezeichnet/s);
  await pool.query(`CREATE FUNCTION refuse_decision() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    RAISE EXCEPTION 'Synthetischer Fehler beim Verlauf';
  END; $$;
  CREATE TRIGGER refuse_decision BEFORE INSERT ON placement_decisions FOR EACH ROW EXECUTE FUNCTION refuse_decision()`);
  const state = () => pool.query('SELECT r.status,r.revision,s.placement_revision FROM responses r JOIN shifts s ON s.id=r.shift WHERE r.shift=11 AND r.person=$1',
    [mira.id]).then(result => result.rows[0]);
  const before = await state();
  assert.equal((await post('einteilen', mira.id, 1)).status, 500);
  assert.deepEqual(await state(), before);
  assert.deepEqual(await decisions(), []);
  await pool.query('DROP TRIGGER refuse_decision ON placement_decisions; DROP FUNCTION refuse_decision()');
  assert.deepEqual((await Promise.all([post('einteilen', mira.id, 1),post('einteilen', mira.id, 1)])).map(r => r.status), [303,303]);
  assert.deepEqual(await decisions(), [{ person: mira.id, decision: 'assigned' }]);
  assert.deepEqual((await Promise.all([post('platz-freigeben', mira.id, 1),post('platz-freigeben', mira.id, 1)])).map(r => r.status), [303,303]);
  assert.equal((await visit('/interesse', staff.cookie, { formContext: staff.formContext, shift: 11, replyRevision: 2 })).status, 303);
  assert.equal((await post('platz-freigeben', mira.id, 1)).status, 422);
  assert.equal((await post('einteilen', mira.id, 3)).status, 303);
  assert.equal((await post('einteilen', lena.id, 1)).status, 303);
  assert.equal((await visit('/dispo/einteilen', other.cookie, { formContext: other.formContext, shift: 11, person: noa.id, revision: 1 })).status, 404);
  await pool.query("UPDATE placement_decisions SET occurred_at='2099-07-10T09:00:00Z' WHERE shift=11");
  assert.deepEqual(await decisions(), [
    { person: mira.id, decision: 'assigned' }, { person: mira.id, decision: 'released' },
    { person: mira.id, decision: 'assigned' }, { person: lena.id, decision: 'assigned' },
  ]);
  const view = await (await visit('/dispo', admin.cookie)).text();
  assert.match(view, /Besetzungsentscheidungen.*Einteilung bestätigt<\/strong> · Mira Nord.*Platz freigegeben<\/strong> · Mira Nord.*Einteilung bestätigt<\/strong> · Mira Nord.*Einteilung bestätigt<\/strong> · Lena West/s);
  for (const [path, cookie] of [['/',staff.cookie],['/schichten/11',staff.cookie],['/schichten/11',''],['/dispo',other.cookie],['/dispo','']] as const) {
    assert.doesNotMatch(await (await visit(path, cookie)).text(), /Besetzungsentscheidungen|2099-07-10T09:00:00/);
  }
  await pool.query("UPDATE shifts SET starts='2020-07-14T20:00:00.000Z',ends='2020-07-14T22:00:00.000Z' WHERE id=11");
  const directory = mkdtempSync(join(tmpdir(), 'crew-placement-decisions-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  function cli(command: string, ...args: string[]) {
    const result = Bun.spawnSync([process.execPath, 'src/cli/people.ts', command, ...args], { env: { ...process.env, DATABASE_URL: url } });
    assert.equal(result.exitCode, 0, result.stderr.toString());
  }
  for (const [person, own] of [[mira,['assigned','released','assigned']],[lena,['assigned']]] as const) {
    const output = join(directory, String(person.id));
    cli('export', person.email, output);
    const exported = JSON.parse(readFileSync(join(output,'profil.json'),'utf8')).placement_decisions;
    assert.deepEqual(exported.map((entry: { decision: string; shift_id: number; occurred_at: string }) =>
      [entry.decision, entry.shift_id, entry.occurred_at]), own.map(decision => [decision, 11, '2099-07-10T09:00:00.000Z']));
  }
  cli('erase', mira.email, String(mira.id));
  assert.deepEqual(await decisions(), [{ person: lena.id, decision: 'assigned' }]);
  const result = (await pool.query(shiftQuery + ' WHERE s.id=11')).rows[0];
  assert.equal(result.filled, 2);
  assert.equal(result.anonymous_assigned, 1);
  assert.doesNotMatch(await (await visit('/dispo/verlauf/10', admin.cookie)).text(), /Mira Nord|Platz freigegeben<\/strong>/);
});

test('Schema 12 erhält Einteilungen und Nachfolgetermine ohne rückgerechneten Verlauf', async t => {
  const { pool, start } = await createHttpTest(t);
  const person = await seedPerson(pool, 'mira@example.test', 'Mira Nord', 'synthetic-migration-password');
  const origin = await start();
  await pool.query(`DROP TABLE placement_decisions;
    DROP TABLE actual_shift_times; ALTER TABLE shifts DROP COLUMN IF EXISTS locked_event_title; ALTER TABLE qualification_requests DROP COLUMN IF EXISTS pdf_required; DROP TABLE IF EXISTS unavailable_days; ALTER TABLE people DROP COLUMN IF EXISTS unavailable_revision; DROP TABLE public_advertisements; DROP TABLE advertisement_portals; DROP TABLE advertisement_approvals; DROP TABLE advertisement_drafts; ALTER TABLE shifts DROP COLUMN IF EXISTS calendar_uid, DROP COLUMN IF EXISTS calendar_updated_at; DELETE FROM crew_schema WHERE version>=12;
    INSERT INTO events (id,title,location) VALUES (10,'Altbestand','Musterhalle');
    INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility) VALUES
      (11,10,'Aufbau','2099-07-14T20:00:00Z','2099-07-14T22:00:00Z',4,4800,'[]','[]','pool'),
      (12,10,'Aufbau','2099-07-15T20:00:00Z','2099-07-15T22:00:00Z',4,4800,'[]','[]','draft');
    UPDATE shifts SET cancelled_at='2099-07-10T09:00:00Z' WHERE id=11;
    UPDATE shifts SET predecessor=11 WHERE id=12;`);
  await pool.query("INSERT INTO responses (shift,person,status,answers) VALUES (11,$1,'assigned','[]')", [person.id]);
  const ready = () => fetch(origin + '/ready', { proxy: false });
  assert.equal((await ready()).status, 503);
  const before = (await pool.query('SELECT * FROM responses')).rows;
  const shifts = async () => (await pool.query("SELECT to_jsonb(s) - 'calendar_uid' - 'calendar_updated_at' AS shift FROM shifts s ORDER BY id")).rows
    .map(row => row.shift);
  const beforeShifts = await shifts();
  await Promise.all([migrate(pool), migrate(pool)]);
  assert.equal((await ready()).status, 200);
  assert.deepEqual((await pool.query('SELECT * FROM responses')).rows, before);
  assert.deepEqual(await shifts(), beforeShifts.map(shift => ({ ...shift, locked_event_title: null })));
  assert.deepEqual((await pool.query('SELECT id FROM placement_decisions')).rows, []);
  await pool.query('DROP TABLE placement_decisions');
  assert.equal((await ready()).status, 500);
});
