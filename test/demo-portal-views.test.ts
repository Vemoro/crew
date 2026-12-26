import assert from 'node:assert/strict';
import { test } from 'node:test';
import { staffHome, shiftView } from '../src/views/staff';
import { createHttpTest, encodeForm, profileFormContext, seedPerson } from './runtime';

test('Das Demo-Personalportal zeigt Fachinformationen ohne Bearbeitungsaktionen', async t => {
  const { pool, start } = await createHttpTest(t);
  const password = 'synthetic-portal-demo-password';
  const person = await seedPerson(pool, 'mira@example.test', 'Mira Nord', password);
  await pool.query("INSERT INTO events (id,title,location,instructions) VALUES (10,'Stadtfest West','Musterhalle','Treffpunkt Tor 4')");
  await pool.query(`INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    VALUES (11,10,'Aufbau','2099-01-03T11:00:00Z','2099-01-03T13:00:00Z',1,8000,'[]','[]','pool'),
      (12,10,'Abbau','2099-01-03T13:00:00Z','2099-01-03T15:00:00Z',1,4500,'[]','[]','invite'),
      (13,10,'Einlass','2099-01-04T11:00:00Z','2099-01-04T13:00:00Z',2,0,'[]','[]','pool'),
      (14,10,'Technik','2099-01-04T13:00:00Z','2099-01-04T15:00:00Z',2,0,'[]','[]','pool'),
      (15,10,'Funkdienst','2099-01-05T13:00:00Z','2099-01-05T15:00:00Z',2,0,
        '[{"name":"FUNK ALT","timing":"apply"}]','[]','pool')`);
  await pool.query("INSERT INTO invitations (shift,person) VALUES (12,$1)", [person.id]);
  await pool.query(`INSERT INTO responses (shift,person,status,answers)
    VALUES (11,$1,'assigned','[]'),(14,$1,'interested','[]')`, [person.id]);
  await pool.query("INSERT INTO qualifications (id,person,name,evidence) VALUES (1,$1,'Funk',decode('255044462D','hex'))", [person.id]);
  await pool.query("INSERT INTO qualification_requests (person,name,note,state) VALUES ($1,'funk','Eigene Anforderung','open')", [person.id]);
  await pool.query("INSERT INTO unavailable_days (person,day) VALUES ($1,'2099-01-05')", [person.id]);
  const staff = { ...person, status: 'active' as const };
  const context = 'synthetic-demo-portal-context';
  const timezone = 'Europe/Berlin';
  const now = new Date('2099-01-01T10:00:00Z');
  const overview = await staffHome(pool, staff, timezone, { formContext: context, demo: true }, now);
  const detail = await shiftView(pool, staff, 12, timezone, context, { readingTime: now.toISOString(), demo: true });
  const legacy = await shiftView(pool, staff, 15, timezone, context, { readingTime: now.toISOString(), demo: true });
  assert.ok(detail);
  assert.ok(legacy);

  for (const html of [overview, detail, legacy]) {
    assert.match(html, /Schreibgeschützte Demo mit Beispieldaten/);
    assert.doesNotMatch(html, /href="(?:\/konto\/passwort|\/nachweis\/|\/schichten\/\d+\/absage|\/\?nachforderung=|\/\?nachweis(?:-schicht)?=)/);
    const writes = [...html.matchAll(/<form\b[^>]*method="post"[^>]*>/g)].map(([form]) => form);
    assert.equal(writes.length, 2);
    assert.ok(writes.every(form => form.includes('action="/abmelden"')));
  }
  assert.match(overview, /Treffpunkt Tor 4/);
  assert.match(overview, /Eigene Anforderung/);
  assert.match(overview, /05\.01\.2099/);
  assert.match(overview, /name="schichttag"/);
  assert.match(detail, /Persönliche Einladung/);
  assert.doesNotMatch(detail, /Interesse melden|Einladung ablehnen/);
  assert.match(legacy, /FUNK ALT/);

  const origin = await start();
  const login = await fetch(origin + '/anmelden', {
    method: 'POST', headers: { Origin: origin }, redirect: 'manual', proxy: false,
    body: encodeForm({ email: person.email, password }),
  });
  assert.equal(login.status, 303);
  const cookie = login.headers.getSetCookie()[0].split(';')[0];
  const headers = { Cookie: cookie, Origin: origin };
  const offer = await fetch(origin + '/schichten/13', { headers, proxy: false });
  const offerHtml = await offer.text();
  assert.equal(offer.status, 200);
  assert.match(offerHtml, /Interesse melden/);
  assert.match(offerHtml, /Passwort ändern/);
  assert.doesNotMatch(offerHtml, /Schreibgeschützte Demo/);
  const regularLegacy = await fetch(origin + '/schichten/15', { headers, proxy: false });
  assert.equal(regularLegacy.status, 200);
  assert.match(await regularLegacy.text(), /Bezeichnung aus Schichtanforderung übernehmen/);
  const submitted = await fetch(origin + '/interesse', {
    method: 'POST', headers, redirect: 'manual', proxy: false,
    body: encodeForm({ shift: 13, replyRevision: 0, formContext: profileFormContext(offerHtml) }),
  });
  assert.equal(submitted.status, 303);
  const saved = await pool.query('SELECT status FROM responses WHERE shift=13 AND person=$1', [person.id]);
  assert.deepEqual(saved.rows, [{ status: 'interested' }]);
});
