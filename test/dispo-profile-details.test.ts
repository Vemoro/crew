import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Query } from '../src/server/db';
import { adminHome } from '../src/views/admin';
import { createHttpTest, createTestDatabase, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

test('Dispo lädt Nachweisdetails nur für das geöffnete Profil', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const password = 'synthetic-profile-details';
  const admin = await seedPerson(pool, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
  const mira = await seedPerson(pool, 'mira@example.test', 'Mira Beispiel', password);
  const other = await seedPerson(pool, 'andere@example.test', 'Mira Beispiel', password);
  await pool.query("INSERT INTO qualifications(id,person,name,verified) VALUES (10,$1,'funk',1),(11,$2,'funk',1)", [mira.id,other.id]);
  await pool.query(`INSERT INTO qualification_requests(person,name,note,state) VALUES
    ($1,'funk','Synthetische Aufgabe Alpha','submitted'),($2,'funk','Synthetische Aufgabe Beta','submitted')`, [mira.id,other.id]);
  const query = (async (statement: string, values?: unknown[]) => {
    const result = await pool.query(statement, values);
    for (const row of result.rows) {
      if (row.proofs) projected.push(row.id);
      assert.ok(!('review_note' in row) && !('availability' in row));
    }
    if (statement.includes('ARRAY(SELECT to_json(q)') && !statement.includes("FROM people WHERE role='staff'")) detailQueries.push(values);
    return result;
  }) as Query['query'];
  const projected: number[] = [];
  const detailQueries: unknown[] = [];
  const read = (openPerson?: number, queryParams?: URLSearchParams) =>
    adminHome({query},admin,'Europe/Berlin','synthetic-context','synthetic-secret',undefined,openPerson,queryParams);

  const list = await read();
  assert.match(list, /Mira Beispiel \(mira@example\.test\)/);
  assert.match(list, /Mira Beispiel \(andere@example\.test\)/);
  assert.doesNotMatch(list, /Synthetische Aufgabe Alpha|Synthetische Aufgabe Beta/);
  assert.deepEqual(detailQueries, []);
  assert.deepEqual(projected, []);

  const filters = new URLSearchParams({status:'active',qualifikation:'funk',nachweisstatus:'in-pruefung'});
  const filtered = await read(undefined, filters);
  assert.doesNotMatch(filtered, /Synthetische Aufgabe Alpha|Synthetische Aufgabe Beta/);
  assert.deepEqual(projected, []);
  const selected = await read(mira.id, filters);
  assert.match(selected, /Synthetische Aufgabe Alpha/);
  assert.doesNotMatch(selected, /Synthetische Aufgabe Beta/);
  assert.deepEqual(projected, [mira.id]);

  projected.length = 0;
  const excludedByName = await read(mira.id, new URLSearchParams({suche:other.email}));
  assert.match(excludedByName, /Das Personalprofil ist nicht mehr verfügbar/);
  assert.deepEqual(projected, []);
  await pool.query('UPDATE people SET access_suspended=1 WHERE id=$1', [mira.id]);
  const excludedByStatus = await read(mira.id, filters);
  assert.match(excludedByStatus, /Das Personalprofil ist nicht mehr verfügbar/);
  assert.deepEqual(projected, []);
});

test('Profilaktionen öffnen das betroffene Profil und erhalten die ursprünglichen Filter', async t => {
  const { pool, start } = await createHttpTest(t);
  const password = 'synthetic-profile-navigation';
  const dispo = await seedPerson(pool, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
  const mira = await seedPerson(pool, 'mira@example.test', 'Mira Beispiel', password);
  const other = await seedPerson(pool, 'mira-west@example.test', 'Mira Beispiel', password);
  const pending = await seedPerson(pool, 'bewerbung@example.test', 'Kim Beispiel', password);
  await pool.query("UPDATE people SET status='pending' WHERE id=$1", [pending.id]);
  await pool.query("INSERT INTO qualification_requests(person,name,note,state) VALUES ($1,'funk','Synthetische Aufgabe Alpha','open'),($2,'funk','Synthetische Aufgabe Beta','open')", [mira.id,other.id]);
  const origin = await start();
  const request = (path: string, cookie = '', data?: FormFields) => fetch(origin + path, {
    redirect:'manual', proxy:false, headers:{ origin, Cookie:cookie }, method:data ? 'POST' : 'GET', body:data && encodeForm(data),
  });
  async function login(email: string) {
    const response = await request('/anmelden','',{email,password});
    assert.equal(response.status,303);
    const cookie = response.headers.getSetCookie()[0]?.split(';')[0];
    assert.ok(cookie);
    return cookie;
  }
  const admin = await login(dispo.email);
  const staff = await login(other.email);
  const list = 'suche=Mira&status=active';
  const profile = `/dispo?${list}&profil=${mira.id}`;
  assert.equal((await request(profile,staff)).status,303);
  assert.equal((await request(profile)).status,303);
  const selected = await (await request(profile,admin)).text();
  assert.match(selected,/Synthetische Aufgabe Alpha/);
  assert.doesNotMatch(selected,/Synthetische Aufgabe Beta/);
  const formContext = profileFormContext(selected);
  const context = {person:mira.id,formContext,personalfilter:list};
  const confirmation = `/dispo?${new URLSearchParams({profil:String(mira.id),personalfilter:list,bestaetigen:'zugang-1'})}`;
  const confirmedView = await (await request(confirmation,admin)).text();
  assert.match(confirmedView, /<section aria-labelledby="access-\d+-title">[\s\S]+Sperre bestätigen/);
  const suspend = await request('/dispo/kontozugang',admin,{...context,action:'suspend',revision:1});
  assert.equal(suspend.status,303);
  const suspended = await (await request(suspend.headers.get('location')!,admin)).text();
  assert.match(suspended,/Zugang gesperrt/);
  assert.match(suspended,/href="\/dispo\?suche=Mira&amp;status=active#personal">Zur Personalliste/);
  assert.doesNotMatch(suspended,/Synthetische Aufgabe Beta/);
  const staleConfirmation = await (await request(confirmation,admin)).text();
  assert.match(staleConfirmation,/role="alert"[^>]+data-error-focus="true">Die Rückfrage ist nicht mehr aktuell/);
  assert.doesNotMatch(staleConfirmation,/<section aria-labelledby="access-\d+-title">[\s\S]+Sperre bestätigen/);
  const refreshed = await (await request(`/dispo?${list}#personal`,admin)).text();
  assert.doesNotMatch(refreshed,new RegExp(`id="person-${mira.id}"`));
  const excluded = await (await request(profile,admin)).text();
  assert.match(excluded,/Das Personalprofil ist nicht mehr verfügbar/);
  assert.doesNotMatch(excluded,/Synthetische Aufgabe Alpha/);
  const stale = await request('/dispo/kontozugang',admin,{...context,action:'resume',revision:1});
  assert.equal(stale.status,422);
  const staleView = await stale.text();
  assert.match(staleView,/role="alert"[^>]+data-error-focus="true"/);
  assert.match(staleView,/href="\/dispo\?suche=Mira&amp;status=active#personal"/);
  const hiddenRequest = await request('/dispo/nachforderung',admin,{...context,name:'Funk',note:'x'.repeat(1001)});
  assert.equal(hiddenRequest.status,422);
  const hiddenRequestView = await hiddenRequest.text();
  assert.match(hiddenRequestView,/role="alert"[^>]+data-error-focus="true"/);
  assert.doesNotMatch(hiddenRequestView,/action="\/dispo\/nachforderung"/);
  const resume = await request('/dispo/kontozugang',admin,{...context,action:'resume',revision:2});
  assert.equal(resume.status,303);
  const resumed = await (await request(resume.headers.get('location')!,admin)).text();
  assert.match(resumed,/Synthetische Aufgabe Alpha/);

  const legacy = {person:pending.id,status:'active',revision:1,formContext,personalfilter:'status=pending'};
  const approved = await request('/dispo/freigabe',admin,legacy);
  assert.equal(approved.status,303);
  const approvedView = await (await request(approved.headers.get('location')!,admin)).text();
  assert.match(approvedView,new RegExp(`id="person-${pending.id}"[^>]*><details open=""`));
  assert.match(approvedView,/href="\/dispo\?status=pending#personal"/);
  const hiddenDecision = await request('/dispo/freigabe',admin,{...legacy,note:'x'.repeat(1001)});
  assert.equal(hiddenDecision.status,422);
  const hiddenDecisionView = await hiddenDecision.text();
  assert.match(hiddenDecisionView,/role="alert"[^>]+data-error-focus="true"/);
  assert.doesNotMatch(hiddenDecisionView,/action="\/dispo\/freigabe"/);
  assert.doesNotMatch(await (await request('/dispo?status=pending',admin)).text(),new RegExp(`id="person-${pending.id}"`));
});
