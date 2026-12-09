import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { shiftCalendarDays } from '../src/server/calendar';
import { createHttpTest, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

test('Ortsmitternacht bleibt eine exklusive Schichtendgrenze im Frühjahr und im Herbst', () => {
  const spring = '2027-03-27T23:00:00.000Z';
  const autumn = '2027-10-30T22:00:00.000Z';
  assert.deepEqual(shiftCalendarDays('2027-03-27T20:00:00.000Z', spring, 'Europe/Berlin'), ['2027-03-27','2027-03-27']);
  assert.deepEqual(shiftCalendarDays('2027-03-27T20:00:00.000Z', '2027-03-27T23:01:00.000Z', 'Europe/Berlin'), ['2027-03-27','2027-03-28']);
  assert.deepEqual(shiftCalendarDays(spring, '2027-03-28T22:00:00.000Z', 'Europe/Berlin'), ['2027-03-28','2027-03-28']);
  assert.deepEqual(shiftCalendarDays(autumn, '2027-10-31T23:00:00.000Z', 'Europe/Berlin'), ['2027-10-31','2027-10-31']);
});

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
    (12,10,'Über Mitternacht','2099-07-14T21:00:00.000Z','2099-07-14T22:01:00.000Z',2,4800,'[]','[]','pool')`);
  await pool.query("INSERT INTO responses (shift,person,status,answers) VALUES (11,$1,'interested','[]'),(12,$1,'interested','[]'),(12,$2,'interested','[]')", [mira.id,lena.id]);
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
  await visit('/nicht-verfuegbar', m.cookie, { formContext: m.formContext, unavailableId: stale }, 303);
  await save(m.cookie, m.formContext, '2099-07-15', 422);
  assert.deepEqual((await days()).map(row => row.day), ['2099-07-16']);
  await save(m.cookie, m.formContext, '2099-07-15', 303, 2);
  await visit('/nicht-verfuegbar', m.cookie, { formContext: m.formContext, unavailableId: stale }, 303);
  assert.equal((await days()).length, 2);
  const own = (await visit('/', m.cookie)).body;
  assert.match(own, /Wochenenden/);
  assert.match(own, /Nicht verfügbare Tage.*15\.07\.2099/s);
  assert.doesNotMatch(own, /<time dateTime="2099-07-16"/);
  assert.doesNotMatch((await visit('/', l.cookie)).body, /<time dateTime="2099-07-15"/);

  const plan = (await visit('/dispo', admin.cookie)).body;
  const first = plan.split('id="shift-11"')[1].split('id="shift-12"')[0];
  const second = plan.split('id="shift-12"')[1];
  assert.doesNotMatch(first, /Nicht verfügbar am/);
  assert.equal((second.match(/Nicht verfügbar am/g) ?? []).length, 1);
  assert.match(second, /Mira Nord.*Nicht verfügbar am 15\.07\.2099/s);
  assert.doesNotMatch(second, /16\.07\.2099/);
  const facts = () => pool.query('SELECT slots,cents FROM shifts WHERE id=12').then(result => result.rows[0]);
  const before = await facts();
  await visit('/dispo/einteilen', admin.cookie, { formContext: admin.formContext, shift: 12, person: mira.id, revision: 1 }, 303);
  assert.deepEqual(await facts(), before);
  assert.equal((await pool.query("SELECT status FROM responses WHERE shift=12 AND person=$1", [mira.id])).rows[0].status, 'assigned');
  await visit('/absagen', m.cookie, { formContext: m.formContext, shift: 12, status: 'assigned', revision: 1 }, 303);

  const dir = mkdtempSync(join(tmpdir(), 'crew-unavailable-days-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  function cli(command: string, ...args: string[]) {
    const result = Bun.spawnSync([process.execPath, 'src/cli/people.ts', command, ...args], { env: { ...process.env, DATABASE_URL: url } });
    assert.equal(result.exitCode, 0, result.stderr.toString());
  }
  for (const [person, day] of [[mira,'2099-07-15'],[lena,'2099-07-16']] as const) {
    const output = join(dir, String(person.id));
    cli('export', person.email, output);
    assert.deepEqual(JSON.parse(readFileSync(join(output,'profil.json'),'utf8')).unavailable_days, [day]);
  }
  cli('erase', mira.email, String(mira.id));
  assert.deepEqual((await days()).map(row => [row.person,row.day]), [[lena.id,'2099-07-16']]);
  cli('erase', lena.email, String(lena.id));
  assert.deepEqual(await days(), []);
});
