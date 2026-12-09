import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHttpTest, encodeForm, seedPerson, type FormFields } from './runtime';

test('Dispo erkennt ein gesperrtes Konto an der gespeicherten Schichteinladung', async t => {
  const instance = await createHttpTest(t);
  const { pool } = instance;
  const password = 'synthetic-invitation-account-status';
  await seedPerson(pool, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
  const person = await seedPerson(pool, 'mira.nord@example.test', 'Mira   Nord', password);
  const other = await seedPerson(pool, 'mira.sued@example.test', 'Mira Nord', password);
  await pool.query(`INSERT INTO events (id,title,location) VALUES (10,'Stadtfest West','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    VALUES (11,10,'Aufbau','2099-01-03T11:00:00.000Z','2099-01-03T13:00:00.000Z',2,8000,'[]','[]','invite'),
      (12,10,'Vergangen','2020-01-04T11:00:00.000Z','2020-01-04T13:00:00.000Z',2,8000,'[]','[]','invite')`);
  await pool.query('INSERT INTO invitations (shift,person) VALUES (11,$1),(11,$2),(12,$1)', [person.id, other.id]);
  await pool.query("INSERT INTO responses (shift,person,status,answers) VALUES (11,$1,'assigned','[]')", [other.id]);
  await pool.query('UPDATE people SET access_suspended=1 WHERE id=$1', [person.id]);
  const origin = await instance.start();
  async function visit(path: string, expected: number, cookie = '', data?: FormFields) {
    const response = await fetch(origin + path, { method: data ? 'POST' : 'GET', body: data && encodeForm(data), proxy: false,
      redirect: 'manual', headers: { Origin: origin, Cookie: cookie } });
    const html = await response.text();
    assert.equal(response.status, expected, path);
    return { html, cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  const admin = (await visit('/anmelden', 303, '', { password, email: 'dispo@example.test' })).cookie!;
  const staff = (await visit('/anmelden', 303, '', { password, email: other.email })).cookie!;
  const state = async () => (await pool.query('SELECT * FROM invitations ORDER BY shift,person')).rows;
  const before = await state();
  const page = (await visit('/dispo', 200, admin)).html;
  assert.match(page, new RegExp(`href="/dispo\\?profil=${person.id}#person-${person.id}" aria-label="Zugang gesperrt: Mira +Nord \\(mira\\.nord@example\\.test\\)"`));
  assert.doesNotMatch(page, /Zugang gesperrt: Mira Nord \(mira\.sued@example\.test\)/);
  const oldShift = page.split('id="shift-12"')[1];
  assert.ok(oldShift);
  assert.doesNotMatch(oldShift, /Zugang gesperrt:/);
  assert.match((await visit(`/dispo?profil=${person.id}`, 200, admin)).html, /Zugang gesperrt/);
  await visit(`/dispo?profil=${person.id}`, 303, staff);
  await visit(`/dispo?profil=${person.id}`, 303);
  assert.doesNotMatch((await visit('/schichten/11', 200, staff)).html, /mira\.nord@example\.test|Zugang gesperrt/);
  await visit('/anmelden', 422, '', { password, email: person.email });
  await pool.query('UPDATE people SET access_suspended=0 WHERE id=$1', [person.id]);
  assert.doesNotMatch((await visit('/dispo', 200, admin)).html, /Zugang gesperrt:/);
  const nowAllowed = (await visit('/anmelden', 303, '', { password, email: person.email })).cookie!;
  await visit('/schichten/11', 200, nowAllowed);
  assert.deepEqual(await state(), before);
  assert.equal((await pool.query("SELECT count(*)::integer AS total FROM responses WHERE status='assigned'")).rows[0].total, 1);
});
