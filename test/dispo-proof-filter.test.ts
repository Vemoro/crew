import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHttpTest, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

test('Dispo filtert eingereichte Nachforderungen zusammen mit Suche und Bewerbungsstatus', async t => {
  const { pool, start } = await createHttpTest(t);
  const password = 'synthetic-proof-review-filter';
  const admin = await seedPerson(pool, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
  const first = await seedPerson(pool, 'a@example.test', 'Kim Beispiel', password);
  const second = await seedPerson(pool, 'b@example.test', 'Kim Beispiel', password);
  const pending = await seedPerson(pool, 'c@example.test', 'Jos Beispiel', password);
  const suspended = await seedPerson(pool, 'd@example.test', 'Remi Beispiel', password);
  await pool.query("UPDATE people SET status='pending' WHERE id=$1", [pending.id]);
  await pool.query("UPDATE people SET access_suspended=1 WHERE id=$1", [suspended.id]);
  await pool.query(`INSERT INTO qualification_requests(person,name,note,state) VALUES
    ($1,'funk','Zu prüfen','submitted'), ($1,'technik','Zu prüfen','submitted'),
    ($2,'hygiene','Fremder Ersatzbedarf','replacement_required'), ($2,'aufbau','Offen','open'),
    ($2,'bühne','Erledigt','done'), ($2,'licht','Zurückgenommen','withdrawn'),
    ($3,'aufbau','Zu prüfen','submitted'), ($4,'logistik','Zu prüfen','submitted')`,
    [first.id, second.id, pending.id, suspended.id]);
  await pool.query(`INSERT INTO qualifications(id,person,name,valid_until,verified) VALUES
    (10,$1,'funk','2099-01-01',0), (11,$1,'technik','2000-01-01',0)`, [first.id]);
  const origin = await start();

  function visit(path: string, cookie?: string, data?: FormFields) {
    return fetch(origin + path, { method: data ? 'POST' : 'GET', redirect: 'manual', proxy: false,
      headers: { origin, ...(cookie ? { Cookie: cookie } : {}) }, body: data ? encodeForm(data) : undefined });
  }

  async function login(email: string) {
    const response = await visit('/anmelden', undefined, { email, password });
    assert.equal(response.status, 303);
    const cookie = response.headers.getSetCookie()[0]?.split(';')[0];
    assert.ok(cookie);
    return cookie;
  }

  const dispo = await login(admin.email);
  const staff = await login(first.email);
  const filtered = '/dispo?nachweisstatus=in-pruefung';
  async function check(path: string, ids: number[]) {
    const response = await visit(path, dispo);
    assert.equal(response.status, 200);
    const html = await response.text();
    const seen = [...html.matchAll(/id="person-(\d+)"/g)].map(match => Number(match[1]));
    assert.deepEqual(seen.sort((a,b) => a-b), ids, path);
    return html;
  }

  const all = [first.id, second.id, pending.id, suspended.id];
  await check('/dispo', all);
  await check('/dispo?nachweisstatus=unbekannt', all);
  assert.match(await check(filtered, [first.id, pending.id, suspended.id]), /name="nachweisstatus"/);
  await check(filtered + '&status=active', [first.id]);
  await check(filtered + '&status=pending', [pending.id]);
  await check(filtered + '&suche=KiM', [first.id]);
  await check(filtered + '&suche=A%40EXAMPLE.TEST', [first.id]);
  assert.match(await check(filtered + '&suche=b%40example.test', []), /Keine Personen mit Nachweis in Prüfung passen zu den Filtern/);

  const unauthorized = await visit(filtered, staff);
  assert.equal(unauthorized.status, 303);
  assert.equal(unauthorized.headers.get('location'), '/');
  assert.doesNotMatch(await (await visit('/', staff)).text(), /Fremder Ersatzbedarf|name="nachweisstatus"/);

  async function approve(qualification: number) {
    const profile = await (await visit(`/dispo?profil=${first.id}`, dispo)).text();
    const { rows } = await pool.query('SELECT revision FROM qualifications WHERE id=$1', [qualification]);
    const response = await visit('/dispo/nachweis', dispo,
      { qualification, revision: rows[0].revision, formContext: profileFormContext(profile) });
    assert.equal(response.status, 303);
    assert.equal(response.headers.get('location'), `/dispo?profil=${first.id}&nachweis=${qualification}#nachweis-${qualification}`);
  }

  await approve(10);
  await check(filtered, [first.id, pending.id, suspended.id]);
  await approve(11);
  await check(filtered, [pending.id, suspended.id]);
  assert.deepEqual((await pool.query('SELECT state FROM qualification_requests WHERE person=$1 ORDER BY name', [first.id])).rows,
    [{ state:'done' }, { state:'replacement_required' }]);
  await check('/dispo#personal', all);
});
