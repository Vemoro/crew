import assert from 'node:assert/strict';
import { test } from 'node:test';
import { first, writeTransaction, type Query } from '../src/server/db';
import { qualificationName } from '../src/server/inputs';
import { assign, shiftQuery, type Shift } from '../src/server/planning';
import { createCrewHandler } from '../src/server/request';
import { readStaffFilters } from '../src/server/staff-filters';
import { webConfig } from '../src/server/web-config';
import { adminHome } from '../src/views/admin';
import { createTestDatabase, encodeForm, profileFormContext, seedPerson } from './runtime';

test('Dispo filtert nach gültigem, geprüftem Nachweis und behält die Schichtprüfung bei', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const secret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = 'synthetic-qualification-filter-signing-secret';
  t.after(() => {
    if (secret === undefined) delete process.env.CREW_AUTH_SECRET;
    else process.env.CREW_AUTH_SECRET = secret;
  });
  const password = 'synthetic-qualification-filter';
  const dispo = await seedPerson(pool, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
  const today = await seedPerson(pool, 'mira@example.test', 'Mira Nord', password);
  const permanent = await seedPerson(pool, 'kim@example.test', 'Kim Nord', password);
  const derivative = await seedPerson(pool, 'toni@example.test', 'Toni Nord', password);
  const expired = await seedPerson(pool, 'niki@example.test', 'Niki Nord', password);
  const pending = await seedPerson(pool, 'sami@example.test', 'Sami Nord', password);
  const suspended = await seedPerson(pool, 'leni@example.test', 'Leni Nord', password);
  await pool.query(`INSERT INTO qualifications (id,person,name,valid_until,verified,evidence) VALUES
    (11,$1,'staplerschein','2099-01-03',1,decode('255044462D','hex')),
    (12,$2,'staplerschein','',1,NULL),(13,$3,'staplerschein auffrischung','',1,NULL),
    (14,$4,'staplerschein','2000-01-01',1,NULL),(15,$5,'staplerschein','',0,NULL),
    (16,$6,'staplerschein','2099-03-03',1,NULL)`, [today.id,permanent.id,derivative.id,expired.id,pending.id,suspended.id]);
  await pool.query("UPDATE people SET status='pending' WHERE id=$1", [pending.id]);
  await pool.query('UPDATE people SET access_suspended=1 WHERE id=$1', [suspended.id]);
  const compatibilityLabel = 'Nachweis ' + 'ﬃ'.repeat(34);
  const canonicalLabel = qualificationName(compatibilityLabel);
  await pool.query("INSERT INTO qualifications (id,person,name,valid_until,verified) VALUES (17,$1,$2,'',1)",
    [derivative.id, canonicalLabel]);
  await pool.query(`INSERT INTO events(id,title,location) VALUES (10,'Stadtfest West','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    VALUES (11,10,'Aufbau','2099-01-04T11:00:00.000Z','2099-01-04T13:00:00.000Z',2,8000,
      '[{"name":"staplerschein","timing":"assign"}]','[]','pool'),
      (12,10,'Einlass','2099-01-05T11:00:00.000Z','2099-01-05T13:00:00.000Z',1,8000,'[]','[]','invite')`);
  await pool.query("INSERT INTO responses (shift,person,status,answers) VALUES (11,$1,'interested','[]')", [today.id]);

  const timezone = 'Europe/Berlin';
  const hits = (html: string) => [...html.matchAll(/id="person-(\d+)"/g)].map(match => Number(match[1])).sort((a,b) => a-b);
  const render = (time: string, db: Query = pool, profile?: number) => adminHome(db, { ...dispo, status: 'active' }, timezone,
    'synthetic-context', 'synthetic-secret', undefined, profile,
    new URLSearchParams({ qualifikation: 'ＳＴＡＰＬＥＲＳＣＨＥＩＮ', status: 'active' }), undefined, new Date(time));
  assert.deepEqual(hits(await render('2099-01-03T22:59:59.999Z')), [today.id, permanent.id]);
  assert.deepEqual(hits(await render('2099-01-03T23:00:00.000Z')), [permanent.id]);
  await assert.rejects(() => writeTransaction(pool, db => assign(db, 11, today.id, 1, timezone, 1)), /Fehlende geprüfte Qualifikationen/);
  assert.equal((await first<Shift>(pool, shiftQuery + ' WHERE s.id=11'))?.filled, 0);

  const origin = 'http://127.0.0.1:8080';
  const handle = createCrewHandler(pool, pool, webConfig({ CREW_ORIGIN: origin }), timezone);
  async function login(email: string) {
    const response = await handle(new Request(origin + '/anmelden', {
      method: 'POST', headers: { Origin: origin }, body: encodeForm({email, password}),
    }));
    assert.equal(response.status, 303);
    return response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
  }
  const admin = await login('dispo@example.test');
  const staff = await login('mira@example.test');
  const visit = (path: string, cookie = admin) => handle(new Request(origin + path, { headers: { Cookie: cookie } }));
  const filtered = await (await visit('/dispo?qualifikation=Staplerschein&suche=nord&status=active')).text();
  assert.match(filtered, new RegExp(`id="person-${today.id}"`));
  assert.match(filtered, new RegExp(`id="person-${permanent.id}"`));
  for (const person of [derivative,expired,pending,suspended]) assert.doesNotMatch(filtered, new RegExp(`id="person-${person.id}"`));
  assert.match(filtered, /Aktive Poolmitglieder<\/span><strong>4<\/strong>/);
  assert.match(filtered, /Toni Nord · toni@example.test/);
  assert.match(filtered, /Filter zurücksetzen/);
  const withFreePlaces = await (await visit('/dispo?plaetze=frei&qualifikation=Staplerschein&status=active')).text();
  assert.deepEqual(hits(withFreePlaces), [today.id,permanent.id]);
  assert.match(withFreePlaces, /name="plaetze" value="frei"/);
  assert.match(withFreePlaces, /href="\/dispo\?plaetze=frei#personal">Filter zurücksetzen/);
  assert.match(withFreePlaces, /href="#einsaetze">Einsätze/);
  assert.doesNotMatch(filtered, /id="nachweis-11"/);
  const profile = await (await visit(`/dispo?qualifikation=Staplerschein&suche=nord&status=active&profil=${today.id}`)).text();
  assert.match(profile, /name="personalfilter" value="suche=nord&amp;status=active&amp;qualifikation=Staplerschein"/);
  assert.match(await (await visit('/dispo?suche=toni%40example.test&qualifikation=Staplerschein')).text(), /Keine Personen passen/);
  assert.match(await (await visit('/dispo?qualifikation=Stapler')).text(), /Keine Personen passen/);
  await pool.query("INSERT INTO qualification_requests(person,name,note,state) VALUES ($1,'funk','Zu prüfen','submitted')", [permanent.id]);
  assert.deepEqual(hits(await (await visit('/dispo?qualifikation=Staplerschein&nachweisstatus=in-pruefung&status=active')).text()), [permanent.id]);
  assert.match(await (await visit(`/dispo?profil=${today.id}&nachweis=11`)).text(),
    /id="nachweis-11" tabindex="-1" data-entry-focus="true"/);
  assert.doesNotMatch(await (await visit(`/dispo?profil=${suspended.id}&nachweis=16&qualifikation=Staplerschein&status=active`)).text(),
    new RegExp(`id="person-${suspended.id}"`));
  for (const label of [compatibilityLabel, canonicalLabel]) {
    assert.match(await (await visit('/dispo?' + new URLSearchParams({qualifikation: label}))).text(),
      new RegExp(`id="person-${derivative.id}"`));
  }
  const shortLegacy = qualificationName('ﬃ'.repeat(60));
  const longLegacy = qualificationName('ﬃ'.repeat(61));
  await pool.query("INSERT INTO qualifications (id,person,name,valid_until,verified) VALUES (19,$1,$3,'',1),(20,$2,$4,'',1),(21,$2,$5,'',1)",
    [today.id, permanent.id, shortLegacy, longLegacy, 'j\u030c']);
  const qualificationHits = async (label: string) => hits(await (await visit('/dispo?' + new URLSearchParams({ qualifikation: label }))).text());
  assert.deepEqual(await qualificationHits(shortLegacy), [today.id]);
  assert.deepEqual(await qualificationHits(longLegacy), [permanent.id]);
  assert.deepEqual(await qualificationHits(longLegacy + ' bezug'), []);
  assert.deepEqual(await qualificationHits('j\u030c'), [permanent.id]);
  await pool.query(`INSERT INTO qualifications (id,person,name,valid_until,verified) VALUES
    (23,$1,'altformat','2099-99-99',1),(24,$1,'altkalendertag','2099-02-29',1),(25,$1,'alttext','unbekannt',1)`, [expired.id]);
  for (const invalidDate of ['altformat','altkalendertag','alttext']) assert.deepEqual(await qualificationHits(invalidDate), []);
  const oversized = 'x'.repeat(2001);
  const oldInput = '\uFDFA'.repeat(100);
  const copiedKey = qualificationName(oldInput);
  const copiedFilter = new URLSearchParams({qualifikation: copiedKey}).toString();
  assert.ok(copiedFilter.length > 4000);
  await pool.query("INSERT INTO qualifications (id,person,name,valid_until,verified) VALUES (22,$1,$2,'',1)",
    [derivative.id, copiedKey]);
  assert.deepEqual(await qualificationHits(oldInput), [derivative.id]);
  assert.deepEqual(await qualificationHits(copiedKey), [derivative.id]);
  const postedFilter = await handle(new Request(origin + '/dispo', {
    method: 'POST', headers: { Origin: origin, Cookie: admin },
    body: encodeForm({ qualifikation: copiedKey, plaetze: 'frei' }),
  }));
  assert.equal(postedFilter.status, 303);
  const preferred = postedFilter.headers.get('location')!;
  assert.ok(preferred.length < 2700);
  assert.equal(new URL(preferred, origin).searchParams.get('plaetze'), 'frei');
  assert.deepEqual(hits(await (await visit(preferred)).text()), [derivative.id]);
  assert.deepEqual(await qualificationHits(oversized), []);
  const errorPage = await (await visit('/dispo?' + new URLSearchParams({ qualifikation: oversized }))).text();
  assert.match(errorPage, /Kürze die Suchangabe/);
  assert.match(errorPage, /<input(?=[^>]*aria-invalid="true")(?=[^>]*autofocus="")(?=[^>]*data-error-focus="true")[^>]*name="qualifikation"/);
  const invalid = await visit('/dispo?qualifikation=Stapler%00schein');
  assert.equal(invalid.status, 200);
  assert.match(await invalid.text(), /Keine Personen passen zu den Filtern/);
  assert.equal((await visit('/nachweis/11/pruefung/1')).headers.get('Content-Type'), 'application/pdf');
  for (const cookie of [staff, '']) {
    const response = await visit('/dispo?qualifikation=Staplerschein', cookie);
    assert.equal(response.status, 303);
    assert.doesNotMatch(await response.text(), /person-|Staplerschein/);
  }
  let updated = false;
  const query = async (sql: string, values: unknown[] = []) => {
    const result = await pool.query(sql, values);
    if (!updated && sql.includes('END AS proofs')) {
      assert.deepEqual(result.rows.filter(row => row.proofs).map(row => row.id), [today.id]);
      updated = true;
      await pool.query('UPDATE qualifications SET verified=0 WHERE id=11');
    }
    return result;
  };
  const snapshot = await render('2099-01-03T22:59:59.999Z', { query: query as Query['query'] }, today.id);
  assert.ok(updated);
  assert.deepEqual(hits(snapshot), [today.id, permanent.id]);
  assert.match(snapshot, /id="nachweis-11"><strong>staplerschein<\/strong><span class="muted"><span>Geprüft<\/span>/);
  assert.deepEqual(hits(await render('2099-01-03T22:59:59.999Z')), [permanent.id]);

  await pool.query('UPDATE qualifications SET verified=1 WHERE id=11');
  const personalfilter = 'suche=nord&status=active&qualifikation=Staplerschein';
  const revoke = await handle(new Request(origin + '/dispo/nachweis-zuruecknehmen', {
    method: 'POST', headers: { Origin: origin, Cookie: admin },
    body: encodeForm({ qualification: 11, revision: 1, formContext: profileFormContext(filtered), personalfilter }),
  }));
  assert.equal(revoke.status, 303);
  const review = revoke.headers.get('location')!;
  assert.match(await (await visit(review)).text(),
    /href="\/dispo\?suche=nord&amp;status=active&amp;qualifikation=Staplerschein#personal">Zur gefilterten Personalliste/);
  assert.deepEqual(hits(await (await visit('/dispo?' + personalfilter)).text()), [permanent.id]);
  const legacyRevoke = await handle(new Request(origin + '/dispo/nachweis-zuruecknehmen', {
    method: 'POST', headers: { Origin: origin, Cookie: admin },
    body: encodeForm({ qualification: 22, revision: 1, formContext: profileFormContext(filtered), personalfilter: copiedFilter }),
  }));
  assert.equal(legacyRevoke.status, 303);
  const legacyReview = legacyRevoke.headers.get('location')!;
  assert.ok(legacyReview.length < 2700);
  const carried = new URL(legacyReview, origin).searchParams.get('personalfilter');
  assert.ok(carried);
  assert.match(carried, /^personalwerte=/);
  assert.equal(readStaffFilters(new URLSearchParams(carried)).qualification, copiedKey);
  assert.ok((await (await visit(legacyReview)).text()).includes(`href="/dispo?${carried}#personal"`));
  assert.deepEqual(await qualificationHits(copiedKey), []);
});
