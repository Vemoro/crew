import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHttpTest, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

test('Dispo kehrt nach Prüfung und Rücknahme zum tatsächlich geänderten Nachweis zurück', async t => {
  const { pool, start } = await createHttpTest(t);
  const password = 'synthetic-dispo-review-return';
  const admin = await seedPerson(pool, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
  const kim = await seedPerson(pool, 'kim@example.test', 'Kim Beispiel', password);
  const remi = await seedPerson(pool, 'remi@example.test', 'Remi Beispiel', password);
  await pool.query(`INSERT INTO qualifications(id,person,name,valid_until,verified,evidence) VALUES
    (10,$1,'funk','2099-01-01',0,decode('255044462d312e37','hex')),
    (11,$2,'funkdienst','2099-01-01',0,NULL)`, [kim.id,remi.id]);
  const origin = await start();

  function visit(path: string, cookie?: string, data?: FormFields) {
    return fetch(origin + path,{method:data ? 'POST' : 'GET',redirect:'manual',proxy:false,
      headers:{origin,...(cookie ? {Cookie:cookie} : {})},body:data ? encodeForm(data) : undefined});
  }
  async function login(email: string) {
    const response = await visit('/anmelden',undefined,{email,password});
    assert.equal(response.status,303);
    const cookie = response.headers.getSetCookie()[0]?.split(';')[0];
    assert.ok(cookie);
    return cookie;
  }
  async function snapshot() {
    return (await pool.query('SELECT id,person,verified,revision FROM qualifications ORDER BY id')).rows;
  }

  const dispo = await login(admin.email);
  const staff = await login(remi.email);
  const context = profileFormContext(await (await visit('/dispo',dispo)).text());
  const destination = `/dispo?profil=${kim.id}&nachweis=10#nachweis-10`;
  const approve = '/dispo/nachweis';
  const revoke = '/dispo/nachweis-zuruecknehmen';
  const firstForm = {qualification:10,revision:1,formContext:context,person:remi.id};
  const old = await snapshot();
  const nextSession = await login(admin.email);
  assert.equal((await visit(approve,nextSession,firstForm)).status,422);
  assert.equal((await visit(approve,staff,firstForm)).status,404);
  assert.deepEqual(await snapshot(),old);

  for (const [action,revision,status] of [[approve,1,'Geprüft'],[revoke,2,'Prüfung offen']] as const) {
    const written = await visit(action,dispo,{...firstForm,revision});
    assert.equal(written.status,303);
    assert.equal(written.headers.get('location'),destination);
    const saved = await snapshot();
    const response = await visit(destination,dispo);
    assert.equal(response.status,200);
    const html = await response.text();
    assert.match(html,new RegExp(`id="person-${kim.id}"[^>]*><details open=""`));
    const selected = html.split('id="nachweis-10"')[1]?.split('</li>')[0] ?? '';
    assert.match(selected,/tabindex="-1" data-entry-focus="true"/);
    assert.match(selected,new RegExp(`<span>${status}</span>`));
    assert.match(selected,new RegExp(`href="/nachweis/10/pruefung/${revision+1}"`));
    assert.doesNotMatch(html,/id="nachweis-11"[^>]*data-entry-focus/);
    assert.equal((await visit(destination,dispo)).status,200);
    assert.equal((await visit(action,dispo,{...firstForm,revision})).status,422);
    assert.deepEqual(await snapshot(),saved);
  }

  const mismatched = await (await visit(`/dispo?profil=${remi.id}&nachweis=10#nachweis-10`,dispo)).text();
  assert.doesNotMatch(mismatched,/id="nachweis-10"[^>]*data-entry-focus/);
  const hidden = await visit(destination,staff);
  assert.equal(hidden.status,303);
  assert.equal(hidden.headers.get('location'),'/');
});
