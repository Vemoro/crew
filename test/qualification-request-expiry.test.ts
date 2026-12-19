import assert from 'node:assert/strict';
import { test } from 'node:test';
import { localCalendarDate } from '../src/server/calendar';
import { reviewQualification } from '../src/server/qualifications';
import { createHttpTest, createTestDatabase, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

test('Ein geprüfter abgelaufener Nachweis hält dieselbe Aufgabe bis zum Ersatz oder zur Rücknahme offen', async t => {
  const { pool, start } = await createHttpTest(t);
  const password = 'synthetic-qualification-expiry';
  await seedPerson(pool, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
  const mira = await seedPerson(pool, 'mira@example.test', 'Mira Beispiel', password);
  const leni = await seedPerson(pool, 'leni@example.test', 'Leni Beispiel', password);
  await pool.query(`INSERT INTO events (id,title,location) VALUES (10,'Stadtfest','Musterhalle');
    INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    VALUES (11,10,'Aufbau','2099-01-03T11:00:00.000Z','2099-01-03T13:00:00.000Z',3,8500,
      '[{"name":"funk","timing":"assign"}]','[]','pool');`);
  await pool.query("INSERT INTO responses (shift,person,status,answers) VALUES (11,$1,'assigned','[]')", [mira.id]);
  await pool.query(`INSERT INTO qualification_requests(person,name,note,state)
    VALUES ($1,'funk','Zweites Profil','submitted'),($2,'alt','Alte Aufgabe','done')`, [leni.id, mira.id]);
  await pool.query(`INSERT INTO qualifications(id,person,name,valid_until,verified)
    VALUES (10,$1,'funk','2099-01-01',0),(11,$2,'alt','2000-01-01',1)`, [leni.id, mira.id]);
  const origin = await start();

  async function visit(path: string, cookie?: string, data?: FormFields, expected = 200) {
    const response = await fetch(origin + path, { method: data ? 'POST' : 'GET', redirect: 'manual', proxy: false,
      headers: { origin, ...(cookie ? { Cookie: cookie } : {}) }, body: data ? encodeForm(data) : undefined });
    assert.equal(response.status, expected, path);
    return { html: await response.text(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  async function login(email: string) {
    const { cookie } = await visit('/anmelden', undefined, { email, password }, 303);
    assert.ok(cookie);
    return cookie;
  }
  const admin = await login('dispo@example.test');
  const staff = await login('mira@example.test');
  const profile = `/dispo?profil=${mira.id}`;
  const request = '/dispo/nachforderung';
  const review = '/dispo/nachweis';
  const withdraw = '/dispo/nachforderung-zuruecknehmen';
  const send = async (path: string, cookie: string, page: string, fields: FormFields, status = 303) =>
    visit(path, cookie, { ...fields, formContext: profileFormContext((await visit(page, cookie)).html) }, status);
  const requestProof = () => send(request, admin, profile, { person: mira.id, name: 'Funk', note: 'Aktueller Funknachweis' });
  const task = async () => (await pool.query(
    "SELECT state,revision FROM qualification_requests WHERE person=$1 AND name='funk'", [mira.id])).rows[0];
  const proof = async () => (await pool.query(
    "SELECT id,revision,valid_until,verified FROM qualifications WHERE person=$1 AND name='funk'", [mira.id])).rows[0];
  const approve = async (entry: Awaited<ReturnType<typeof proof>>, status = 303) =>
    send(review, admin, profile, { qualification: entry.id, revision: entry.revision }, status);
  const replace = async (validUntil: string) => {
    const entry = await proof();
    return send('/qualifikation', staff, `/?nachweis=${entry.id}`,
      { qualification: entry.id, revision: entry.revision, validUntil, confirmReplacement: 'yes' });
  };
  const withdrawAt = (revision: number, status: number) =>
    send(withdraw, admin, profile, { person: mira.id, name: 'funk', revision }, status);

  await requestProof();
  const openRevision = (await task()).revision;
  const oldTask = /href="(\/\?nachforderung=[a-f0-9]{64}#qualifikation-einreichen)"/.exec((await visit('/', staff)).html)?.[1];
  assert.ok(oldTask);
  await send('/qualifikation', staff, '/', { name: 'Funk', validUntil: '2000-01-01' });
  const firstProof = await proof();
  await approve(firstProof);
  const firstReplacement = await task();
  assert.equal(firstReplacement.state, 'replacement_required');
  assert.match((await visit('/', staff)).html, /Ersatz erforderlich/);
  assert.match((await visit(profile, admin)).html, /Ersatz erforderlich/);
  assert.match((await visit('/', staff)).html, /85,00/);

  await replace('2001-01-01');
  assert.equal((await task()).state, 'submitted');
  await approve(firstProof, 422);
  await approve(await proof());
  await withdrawAt(openRevision, 422);
  await withdrawAt(firstReplacement.revision, 422);
  assert.match((await visit(oldTask, staff)).html, /Diese Nachforderung ist nicht verfügbar/);
  const expiredProof = await proof();
  assert.equal(expiredProof.id, firstProof.id);
  assert.equal(expiredProof.verified, 1);
  await withdrawAt((await task()).revision, 303);
  assert.equal((await task()).state, 'withdrawn');
  assert.deepEqual(await proof(), expiredProof);

  await requestProof();
  await replace('2099-01-01');
  assert.equal((await task()).state, 'submitted');
  assert.ok((await proof()).revision > expiredProof.revision);
  await approve(await proof());
  assert.equal((await task()).state, 'done');
  assert.match((await visit('/', staff)).html, /Fehlende geprüfte Nachweise: funk/);
  assert.match((await visit(profile, admin)).html, /Besetzung prüfen\. Fehlende geprüfte Nachweise: funk/);
  assert.deepEqual((await pool.query('SELECT status FROM responses WHERE shift=11 AND person=$1', [mira.id])).rows,
    [{ status: 'assigned' }]);
  assert.deepEqual((await pool.query('SELECT state FROM qualification_requests WHERE person=$1 OR name=$2 ORDER BY name',
    [leni.id, 'alt'])).rows, [{ state: 'done' }, { state: 'submitted' }]);
});

test('Der lokale Gültigkeitstag zählt einschließlich seines Endes', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const person = await seedPerson(pool, 'mira@example.test', 'Mira Beispiel', 'synthetic-expiry-day');
  await pool.query(`INSERT INTO qualifications(id,person,name,valid_until) VALUES
    (1,$1,'heute','2026-12-19'),(2,$1,'gestern','2026-12-19'),(3,$1,'unbefristet','')`, [person.id]);
  await pool.query("INSERT INTO qualification_requests(person,name,note,state) SELECT person,name,'Nachweis','submitted' FROM qualifications");
  const before = localCalendarDate(new Date('2026-12-19T22:59:59Z'), 'Europe/Berlin');
  const after = localCalendarDate(new Date('2026-12-19T23:00:00Z'), 'Europe/Berlin');
  await reviewQualification(pool, 1, 1, 1, before);
  await reviewQualification(pool, 2, 1, 1, after);
  await reviewQualification(pool, 3, 1, 1, after);
  assert.deepEqual((await pool.query('SELECT name,state FROM qualification_requests ORDER BY name')).rows,
    [{ name: 'gestern', state: 'replacement_required' }, { name: 'heute', state: 'done' }, { name: 'unbefristet', state: 'done' }]);
});
