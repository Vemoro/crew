import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHttpTest, encodeForm, seedPerson } from './runtime';

test('Personal und Dispo sehen dieselbe Bezugszeitzone an Schichtterminen', async t => {
  const instance = await createHttpTest(t);
  const { pool } = instance;
  const password = 'synthetic-shift-zone-label';
  await seedPerson(pool, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
  await seedPerson(pool, 'mira@example.test', 'Mira Nord', password);
  await pool.query(`
    INSERT INTO events (id,title,location) VALUES (10,'Stadtfest West','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility) VALUES
      (11,10,'Nachtwache','2099-01-03T22:00:00.000Z','2099-01-04T01:00:00.000Z',2,8000,'[]','[]','pool'),
      (12,10,'Doppelte Uhrzeit','2099-10-25T00:25:00.000Z','2099-10-25T01:25:00.000Z',2,8000,'[]','[]','pool'),
      (13,10,'Frühere Einteilung','2020-01-04T11:00:00.000Z','2020-01-04T13:00:00.000Z',2,8000,'[]','[]','pool');
    INSERT INTO responses (shift,person,status,answers) VALUES (13,2,'assigned','[]')`);
  const origin = await instance.start();
  async function login(email: string) {
    const response = await fetch(origin + '/anmelden', { method: 'POST', redirect: 'manual', proxy: false,
      headers: { Origin: origin }, body: encodeForm({ email, password }) });
    assert.equal(response.status, 303);
    return response.headers.get('set-cookie')!.split(';')[0];
  }
  const dispo = await login('dispo@example.test');
  const staff = await login('mira@example.test');
  async function visit(path: string, cookie: string) {
    const response = await fetch(origin + path, { redirect: 'manual', proxy: false, headers: { Cookie: cookie } });
    assert.equal(response.status, 200);
    return response.text();
  }
  const before = (await pool.query('SELECT starts,ends,cents FROM shifts ORDER BY id')).rows;
  for (const html of [await visit('/dispo', dispo), await visit('/', staff), await visit('/schichten/11', staff)]) {
    assert.match(html, /Musterhalle · 03\.01\.2099[^<]*23:00 bis 04\.01\.2099[^<]*02:00 · Zeitzone: Europe\/Berlin/);
    assert.match(html, /80,00\s*€/);
  }
  const repeated = await visit('/schichten/12', staff);
  assert.match(repeated, /02:25 \(UTC\+02:00\)[^<]*02:25 \(UTC\+01:00\) · Zeitzone: Europe\/Berlin/);
  for (const html of [await visit('/dispo', dispo), await visit('/', staff)]) {
    assert.match(html, /04\.01\.2020[^<]*12:00 bis 04\.01\.2020[^<]*14:00 · Zeitzone: Europe\/Berlin/);
  }
  assert.deepEqual((await pool.query('SELECT starts,ends,cents FROM shifts ORDER BY id')).rows, before);
});
