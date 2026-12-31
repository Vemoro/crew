import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHttpTest, encodeForm, profileFormContext, seedPerson } from './runtime';

test('Ortsfilter nutzt nur offene eigene Angebote und beschränkt weder Portal noch Detailrechte', async t => {
  const { pool, start } = await createHttpTest(t);
  const password = 'synthetic-shift-location';
  const mira = await seedPerson(pool, 'mira@example.test', 'Mira Nord', password);
  const leni = await seedPerson(pool, 'leni@example.test', 'Leni West', password);
  const noa = await seedPerson(pool, 'noa@example.test', 'Noa Ost', password);
  await pool.query("UPDATE people SET status='pending' WHERE id=$1", [noa.id]);
  await pool.query(`INSERT INTO events (id,title,location) VALUES
    (1,'Stadtfest','Musterhalle'),(2,'Ufermarkt','Marktplatz'),(3,'Geheim','Fremder Ort'),
    (4,'Entwurf','Entwurfsort'),(5,'Bestätigt','Bestätigter Ort'),(6,'Interesse','Vorgemerkter Ort'),
    (7,'Alt','Früherer Ort'),(8,'Zurückgenommen','Zurückgenommener Ort');
    INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at) VALUES
    (1,1,'Aufbau','2099-01-03T08:00:00.000Z','2099-01-03T12:00:00.000Z',4,8000,'[]','[]','pool',NULL),
    (2,1,'Einlass','2099-01-03T12:00:00.000Z','2099-01-03T14:00:00.000Z',4,8000,'[]','["Wo ist der Treffpunkt?"]','invite',NULL),
    (3,2,'Abbau','2099-01-03T14:00:00.000Z','2099-01-03T18:00:00.000Z',4,8000,'[]','[]','pool',NULL),
    (4,3,'Fremd','2099-01-03T12:00:00.000Z','2099-01-03T14:00:00.000Z',4,8000,'[]','[]','invite',NULL),
    (5,4,'Entwurf','2099-01-03T12:00:00.000Z','2099-01-03T14:00:00.000Z',4,8000,'[]','[]','draft',NULL),
    (6,5,'Lager','2099-01-03T12:00:00.000Z','2099-01-03T14:00:00.000Z',4,8000,'[]','[]','pool',NULL),
    (7,6,'Ausgabe','2099-01-03T12:00:00.000Z','2099-01-03T14:00:00.000Z',4,8000,'[{"name":"Stufe 2","timing":"assign"}]','[]','pool',NULL),
    (8,7,'Alt','2009-01-03T12:00:00.000Z','2009-01-03T14:00:00.000Z',4,8000,'[]','[]','pool',NULL),
    (9,8,'Zurückgenommen','2099-01-03T12:00:00.000Z','2099-01-03T14:00:00.000Z',4,8000,'[]','[]','invite','2029-01-01T10:00:00.000Z')`);
  await pool.query('INSERT INTO invitations VALUES (2,$1),(4,$2),(9,$1)', [mira.id, leni.id]);
  await pool.query("INSERT INTO responses (shift,person,status,answers) VALUES (6,$1,'assigned','[]'),(7,$1,'interested','[]'),(8,$1,'assigned','[]')", [mira.id]);
  const origin = await start();
  async function login(email: string) {
    const response = await fetch(origin + '/anmelden', { method: 'POST', headers: { origin }, redirect: 'manual', proxy: false,
      body: encodeForm({email, password}) });
    assert.equal(response.status, 303);
    const cookie = response.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie);
    return cookie;
  }
  async function get(cookie: string, path: string, status = 200) {
    const response = await fetch(origin + path, { headers: { Cookie: cookie }, redirect: 'manual', proxy: false });
    assert.equal(response.status, status);
    return response.text();
  }
  const cookie = await login(mira.email);
  const section = (view: string, id: string) => view.split(`id="${id}"`)[1]?.split('</section>')[0] ?? '';
  const open = (view: string) => section(view, 'schichten');
  const portal = await get(cookie, '/');
  const unfiltered = open(portal);
  assert.equal((unfiltered.match(/<option value="Musterhalle">/g) ?? []).length, 1);
  assert.match(unfiltered, /Stadtfest · Aufbau.*Stadtfest · Einlass.*Ufermarkt · Abbau/s);
  assert.doesNotMatch(unfiltered, /Fremder Ort|Entwurfsort|Bestätigter Ort|Vorgemerkter Ort|Früherer Ort|Zurückgenommener Ort/);
  const filtered = await get(cookie, '/?ort=Musterhalle');
  assert.match(open(filtered), /<option value="Musterhalle" selected="">Musterhalle<\/option>/);
  assert.match(open(filtered), /Stadtfest · Aufbau.*Stadtfest · Einlass/s);
  assert.doesNotMatch(open(filtered), /Ufermarkt · Abbau/);
  for (const id of ['einteilungen', 'bewerbungen', 'aufgaben']) {
    assert.ok(section(portal, id), id);
    assert.equal(section(filtered, id), section(portal, id), id);
  }
  assert.match(filtered, /href="\/rueckmeldungen\/verlauf">Vergangene Rückmeldungen/);
  assert.match(filtered, /Erwartete Vergütung<\/span><strong>80,00\s€/);
  const stale = open(await get(cookie, '/?ort=Fremder+Ort'));
  assert.match(stale, /Dieser Einsatzort ist für offene Schichten nicht mehr verfügbar/);
  assert.match(stale, /href="\/#schichten">Ortsfilter zurücksetzen/);
  assert.doesNotMatch(stale, /Fremder Ort|Schicht ansehen/);
  const day = '2099-01-03';
  const bothView = await get(cookie, `/?schichttag=${day}&ort=Musterhalle`);
  const both = open(bothView);
  assert.match(both, /href="\/schichten\/2\?schichttag=2099-01-03&amp;ort=Musterhalle"/);
  assert.match(both, /href="\/\?ort=Musterhalle#schichten">Tagesfilter zurücksetzen/);
  assert.match(both, /href="\/\?schichttag=2099-01-03#schichten">Ortsfilter zurücksetzen/);
  assert.match(both, /<option value="Marktplatz">Marktplatz<\/option>/);
  for (const id of ['schichten', 'bewerbungen', 'aufgaben', 'profil']) {
    const link = `href="/?schichttag=${day}&amp;ort=Musterhalle#${id}"`;
    assert.equal(bothView.split('<nav').slice(1).filter(nav => nav.split('</nav>')[0].includes(link)).length, 2, id);
  }
  const invalidOverview = await get(cookie, '/?schichttag=2099-02-29&ort=A%26B%2BC');
  assert.ok(invalidOverview.includes('href="/?ort=A%26B%2BC#aufgaben"'));
  assert.ok(!invalidOverview.includes('schichttag=2099-02-29&amp;ort=A%26B%2BC#'));
  const detail = await get(cookie, `/schichten/2?schichttag=${day}&ort=Musterhalle`);
  assert.ok(detail.includes('href="/#aufgaben"'));
  assert.match(detail, /href="\/\?schichttag=2099-01-03&amp;ort=Musterhalle#schichten">\s*Zur gefilterten Schichtliste/);
  const invalidAnswer = await fetch(origin + `/interesse?schichttag=${day}&ort=Musterhalle`, {
    method: 'POST', headers: { origin, Cookie: cookie }, redirect: 'manual', proxy: false,
    body: encodeForm({
      shift: 2, formContext: profileFormContext(detail), replyRevision: 0,
      invitation: /name="invitation" value="([^"]+)"/.exec(detail)?.[1] ?? '', answer: ' ',
    }),
  });
  assert.equal(invalidAnswer.status, 422);
  const retry = await invalidAnswer.text();
  assert.match(retry, /aria-invalid="true"/);
  assert.match(retry, /href="\/\?schichttag=2099-01-03&amp;ort=Musterhalle#schichten">\s*Zur gefilterten Schichtliste/);
  assert.match(retry, /action="\/interesse\?schichttag=2099-01-03&amp;ort=Musterhalle"/);
  assert.match(detail, /action="\/interesse\?schichttag=2099-01-03&amp;ort=Musterhalle"/);
  assert.match(open(await get(cookie, '/?schichttag=2099-01-04&ort=Musterhalle')),
    /Keine offenen Schichtangebote für diesen Tag an diesem Einsatzort/);
  const invalidDetail = await get(cookie, '/schichten/3?schichttag=2099-02-29');
  assert.match(invalidDetail, /href="\/#schichten">\s*Alle offenen Schichten/);
  assert.match(invalidDetail, /Ufermarkt/);
  const locationOnly = await get(cookie, '/schichten/3?schichttag=2099-02-29&ort=Marktplatz');
  assert.match(locationOnly, /href="\/\?ort=Marktplatz#schichten">\s*Zur gefilterten Schichtliste/);
  await get(cookie, '/schichten/4?ort=Fremder+Ort', 404);
  assert.doesNotMatch(await get(await login(noa.email), '/?ort=Musterhalle'), /name="ort"|Offene Schichten/);
  await pool.query('UPDATE events SET location=$1 WHERE id=2', ['Marktplatz\nTor 2']);
  const multiline = open(await get(cookie, '/?ort=' + encodeURIComponent('Marktplatz\r\nTor 2')));
  assert.match(multiline, /Ufermarkt · Abbau/);
  assert.doesNotMatch(multiline, /Stadtfest · Aufbau/);
  await pool.query('UPDATE events SET location=$1 WHERE id=1', ['Neue Halle']);
  const renamed = await get(cookie, `/schichten/2?schichttag=${day}&ort=Musterhalle`);
  assert.match(renamed, /href="\/\?schichttag=2099-01-03&amp;ort=Musterhalle#schichten">/);
  assert.match(open(await get(cookie, `/?schichttag=${day}&ort=Musterhalle`)), /Dieser Einsatzort ist für offene Schichten nicht mehr verfügbar/);
  await pool.query('UPDATE events SET location=$1 WHERE id=1', ['Marktplatz  Tor 2']);
  const sameLocation = open(await get(cookie, '/?ort=Marktplatz++Tor+2'));
  assert.equal((sameLocation.match(/<option value="Marktplatz Tor 2"/g) ?? []).length, 1);
  assert.match(sameLocation, /Stadtfest · Aufbau.*Ufermarkt · Abbau/s);
  assert.equal(Number((await pool.query('SELECT count(*) FROM responses')).rows[0].count), 3);
});
