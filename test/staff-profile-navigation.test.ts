import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adminHome } from '../src/views/admin';
import { createHttpTest, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

test('Dispo lädt nur das angeforderte Profil und erhält den gefilterten Rückweg', async t => {
  const instance = await createHttpTest(t);
  const { pool } = instance;
  const password = 'synthetic-staff-profile-navigation';
  const manager = await seedPerson(pool, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
  const mira = await seedPerson(pool, 'mira@example.test', 'Mira Nord', password);
  const malte = await seedPerson(pool, 'malte@example.test', 'Malte West', password);
  await pool.query(`INSERT INTO qualification_requests (person,name,note,state) VALUES
    ($1,'funk','Individueller Nachweistext der ausgewählten Person','open'),
    ($2,'funk','Individueller Nachweistext der zweiten Person','open')`, [mira.id, malte.id]);
  const observed: Array<{ sql: string; arguments: unknown[] }> = [];
  const instrumented = new Proxy(pool, { get(target, property) {
    if (property === 'query') return (sql: string, parameters: unknown[]) => {
      observed.push({ sql, arguments: parameters });
      return Reflect.apply(target.query, target, [sql, parameters]);
    };
    return Reflect.get(target, property);
  } });
  const detailQueries = () => observed.filter(({ sql }) => /FROM (?:qualifications|qualification_requests)\b/.test(sql));
  await adminHome(instrumented, manager, 'Europe/Berlin', 'test-context', 'synthetic-secret');
  assert.deepEqual(detailQueries(), []);
  await adminHome(instrumented, manager, 'Europe/Berlin', 'test-context', 'synthetic-secret', undefined, mira.id);
  assert.deepEqual(detailQueries().map(entry => entry.arguments[0]), [mira.id, mira.id]);

  const origin = await instance.start();
  async function visit(path: string, expected: number, cookie = '', data?: FormFields) {
    const response = await fetch(origin + path, { method: data ? 'POST' : 'GET', body: data && encodeForm(data), proxy: false,
      redirect: 'manual', headers: { Origin: origin, Cookie: cookie } });
    const html = await response.text();
    assert.equal(response.status, expected, path);
    return { html, location: response.headers.get('Location'), cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  const { cookie: admin } = await visit('/anmelden', 303, '', { email: manager.email, password });
  const { cookie: staff } = await visit('/anmelden', 303, '', { email: mira.email, password });
  const filters = 'suche=Mira&status=active';
  const filtered = '/dispo?' + filters;
  const target = filtered + `&profil=${mira.id}#person-${mira.id}`;
  const initial = await visit(filtered, 200, admin);
  assert.match(initial.html, /data-staff-profile="true"/);
  assert.doesNotMatch(initial.html, /Individueller Nachweistext|Malte West/);
  const opened = await visit(target, 200, admin);
  assert.match(opened.html, /Individueller Nachweistext der ausgewählten Person/);
  assert.doesNotMatch(opened.html, /Individueller Nachweistext der zweiten Person/);
  assert.match(opened.html, /href="\/dispo\?suche=Mira&amp;status=active#personal">Zur Personalliste/);
  const missing = await visit(filtered + '&profil=99999', 200, admin);
  assert.match(missing.html, /Das Personalprofil ist nicht mehr verfügbar/);
  await visit(target, 303, staff);
  await visit(target, 303);

  const basic = { person: mira.id, formContext: profileFormContext(opened.html) };
  const request = '/dispo/nachforderung?' + filters;
  const sent = await visit(request, 303, admin, { ...basic, name: 'Leiter', note: 'Synthetische neue Aufgabe.' });
  assert.equal(sent.location, target);
  const conflict = await visit(request, 422, admin, { ...basic, name: 'Leiter', note: 'Synthetischer zweiter Versuch.' });
  assert.match(conflict.html, /bereits eine Nachforderung/);
  assert.match(conflict.html, /Zur Personalliste/);
  const withdraw = await visit('/dispo/nachforderung-zuruecknehmen?' + filters, 303, admin, { ...basic, name: 'leiter', revision: 1 });
  assert.equal(withdraw.location, target);
  const suspended = await visit('/dispo/kontozugang?' + filters, 303, admin, { ...basic, revision: 1, action: 'suspend' });
  assert.equal(suspended.location, target);
  const outside = await visit(target, 200, admin);
  assert.match(outside.html, /Zugang gesperrt/);
  assert.match(outside.html, /Dieses Profil liegt außerhalb der aktuellen Filter/);
  assert.doesNotMatch((await visit(filtered, 200, admin)).html, /Mira Nord/);
  const restored = await visit('/dispo/kontozugang?' + filters, 303, admin, { ...basic, revision: 2, action: 'resume' });
  assert.equal(restored.location, target);
  assert.doesNotMatch((await visit(target, 200, admin)).html, /Dieses Profil liegt außerhalb der aktuellen Filter/);
});
