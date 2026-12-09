import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveActualShiftTime } from '../src/server/actual-shift-time';
import { adminHome } from '../src/views/admin';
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
  const write = (changes: FormFields = {}, cookie = admin.cookie) => visit('/dispo/ist-zeit', cookie,
    { formContext: admin.formContext, shift: 11, person: mira.id, actualRevision: 1,
      starts: '2020-07-14T23:15', ends: '2020-07-15T00:15', ...changes });
  const distant = new FormData();
  for (const [field, value] of Object.entries({ shift: 11, person: mira.id, actualRevision: 1,
    starts: '2020-07-14T23:15', ends: '9999-12-31T23:59' })) distant.set(field, String(value));
  await assert.rejects(saveActualShiftTime(pool, distant, 'America/New_York'), { fields: { ends: 'Das tatsächliche Ende darf nicht in der Zukunft liegen.' } });
  assert.match(await (await visit('/dispo', admin.cookie)).text(), /Keine Ist-Zeit erfasst/);
  const malformed = await write({ starts: '2025-03-30T02:30' });
  assert.equal(malformed.status, 422);
  assert.match(await malformed.text(), /Gib eine gültige Ortszeit/);
  const invalidCases: FormFields[] = [{ starts: '' }, { ends: '2020-07-14T23:15' }, { ends: '2099-07-15T02:15' },
    { shift: 12, person: lena.id }, { shift: 13, person: lena.id }, { person: interested.id }];
  for (const changes of invalidCases) {
    assert.equal((await write(changes)).status, 422);
  }
  assert.equal((await write({}, '')).status, 422);
  assert.equal((await write({ formContext: staff.formContext }, staff.cookie)).status, 404);
  const plan = () => pool.query("SELECT starts,ends,slots,cents FROM shifts WHERE id=11").then(result => result.rows[0]);
  const before = await plan();
  const results = await Promise.all([write(),write()]);
  assert.deepEqual(results.map(response => response.status).sort(), [303,422]);
  const dual = await write({ person: lena.id, starts: '2025-10-26T02:50', startsChoice: '2025-10-26T00:50:00.000Z',
    ends: '2025-10-26T02:10', endsChoice: '2025-10-26T01:10:00.000Z' });
  assert.equal(dual.status, 303);
  const show = await (await visit('/dispo', admin.cookie)).text();
  assert.match(show, /Ist-Zeit: .*23:15.*00:15/s);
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
  const another = await login(dispo.email, '/dispo');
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
    const entry = JSON.parse(readFileSync(join(output,'profil.json'),'utf8')).responses.find((row: { shift_id: number }) => row.shift_id === 11);
    assert.deepEqual([entry.actual_started,entry.actual_ended], [started,ended]);
  }
  cli('erase', mira.email, String(mira.id));
  const affected = (await pool.query('SELECT person,actual_ended FROM responses WHERE shift=11 AND actual_ended IS NOT NULL')).rows;
  assert.deepEqual(affected, [{ person: lena.id, actual_ended: '2025-10-26T01:10:00.000Z' }]);
  assert.equal((await pool.query('SELECT anonymous_assigned FROM shifts WHERE id=11')).rows[0].anonymous_assigned, 1);
  assert.equal((await write({ formContext: another.formContext, actualRevision: 3 }, another.cookie)).status, 422);
  const erased = await write({ formContext: another.formContext, actualRevision: 3, ends: '' }, another.cookie);
  assert.equal(erased.status, 422);
  assert.match(await erased.text(), /Die Einteilung oder ihre Ist-Zeit hat sich geändert/);
  const afterRollback = await adminHome(pool, dispo, 'Europe/Berlin', 'synthetic-context', 'synthetic-secret',
    { shift: 11, actualTime: { person: mira.id, form: new FormData(), errors: { starts: 'Prüfe die Ortszeit.' } } });
  assert.match(afterRollback, /Die Einteilung oder ihre Ist-Zeit hat sich geändert/);
  assert.doesNotMatch(afterRollback, /Mira Nord|Prüfe die Ortszeit/);
});
