import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHttpTest, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

test('Dispo sucht Einsätze unabhängig vom Personalfilter und behält vorhandene Aktionen', async t => {
  const { pool, start } = await createHttpTest(t);
  const password = 'synthetic-event-search-password';
  const admin = await seedPerson(pool, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
  const mira = await seedPerson(pool, 'mira@example.test', 'Mira Beispiel', password);
  const kim = await seedPerson(pool, 'kim@example.test', 'Kim Beispiel', password);
  await pool.query(`INSERT INTO events(id,title,location,reference) VALUES
    (10,'Kulturabend','Musterhalle','A-2026'),(20,'Wintermarkt','Nördlicher Platz','B-2026'),
    (30,'Sporttag','Musterhalle','C-2026')`);
  await pool.query(`INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility) VALUES
    (11,10,'Alter Aufbau','2000-01-01T10:00:00.000Z','2000-01-01T11:00:00.000Z',1,8000,'[]','[]','pool'),
    (31,30,'Aktueller Entwurf','2099-01-01T10:00:00.000Z','2099-01-01T11:00:00.000Z',1,8000,'[]','[]','draft')`);
  await pool.query("INSERT INTO qualification_requests(person,name,note,state) VALUES ($1,'funk','Musternachweis','submitted')", [mira.id]);
  const origin = await start();

  const visit = (path: string, cookie?: string, data?: FormFields) => fetch(origin + path, {
    method: data ? 'POST' : 'GET', redirect: 'manual', proxy: false,
    headers: { origin, ...(cookie ? { Cookie: cookie } : {}) }, body: data ? encodeForm(data) : undefined,
  });
  async function login(email: string) {
    const response = await visit('/anmelden', undefined, { email, password });
    assert.equal(response.status, 303);
    const cookie = response.headers.getSetCookie()[0]?.split(';')[0];
    assert.ok(cookie);
    return cookie;
  }
  const adminCookie = await login(admin.email);
  async function page(path: string) {
    const response = await visit(path, adminCookie);
    assert.equal(response.status, 200);
    return response.text();
  }
  const eventIds = (html: string) => [...html.matchAll(/<article id="event-(\d+)"/g)].map(match => Number(match[1]));
  const list = (value: string) => page('/dispo?' + new URLSearchParams({ einsatzsuche: value }));
  const snapshot = () => Promise.all(['SELECT * FROM events ORDER BY id', 'SELECT * FROM shifts ORDER BY id']
    .map(sql => pool.query(sql).then(result => result.rows)));
  const before = await snapshot();
  assert.deepEqual(eventIds(await page('/dispo#event-20')), [30,20,10]);
  assert.deepEqual(eventIds(await list('  WiNtErMaRkT  ')), [20]);
  assert.deepEqual(eventIds(await list('a-2026')), [10]);
  assert.deepEqual(eventIds(await list('NO\u0308RDLICHER')), [20]);
  const location = await list('HALLE');
  assert.deepEqual(eventIds(location), [30,10]);
  assert.match(location, /id="shift-31"[^]*Aktueller Entwurf/);
  const template = /href="([^"]*schichtvorlage=31[^"]*)"/.exec(location)?.[1];
  assert.ok(template);
  const sameTemplate = new URL(template.replaceAll('&amp;', '&'), origin);
  assert.equal(sameTemplate.searchParams.get('einsatzsuche'), 'HALLE');
  const prepared = await page(sameTemplate.pathname + sameTemplate.search);
  assert.deepEqual(eventIds(prepared), [30,10]);
  assert.match(prepared, /Vorlage „Aktueller Entwurf“ übernommen/);
  assert.match(location, /Frühere und zurückgenommene Schichten[^]*Alter Aufbau/);
  const filteredTarget = await page('/dispo?einsatzsuche=Sporttag&suche=Mira');
  const selectorLink = /href="([^"]*vorlageWaehlen=1[^"]*)"/.exec(filteredTarget)?.[1];
  assert.ok(selectorLink);
  const selectorUrl = new URL(selectorLink.replaceAll('&amp;', '&'), origin);
  assert.equal(selectorUrl.searchParams.get('einsatzsuche'), 'Sporttag');
  assert.equal(selectorUrl.searchParams.get('suche'), 'Mira');
  const chooser = await page(selectorUrl.pathname + selectorUrl.search);
  assert.deepEqual(eventIds(chooser), [30]);
  const form = /<form[^>]*action="([^"]*#schicht-anlegen-30)"[^>]*>([^]*?)<\/form>/.exec(chooser);
  assert.ok(form);
  const fields = new URLSearchParams([...form[2].matchAll(/type="hidden" name="([^"]+)" value="([^"]+)"/g)]
    .map(([,name,value]) => [name,value]));
  assert.equal(fields.get('einsatzsuche'), 'Sporttag');
  assert.equal(fields.get('suche'), 'Mira');
  assert.equal(fields.get('einsatz'), '30');
  assert.match(form[2], /value="10:11"/);
  fields.set('herkunftsschicht','10:11');
  const crossTemplate = await page(form[1].split('#')[0] + '?' + fields);
  assert.deepEqual(eventIds(crossTemplate), [30]);
  assert.match(crossTemplate, /Herkunft: Kulturabend · Musterhalle · Einsatz 10 · Schicht 11/);
  assert.match(crossTemplate, /Vorlage „Alter Aufbau“ übernommen/);

  const combined = await page('/dispo?einsatzsuche=muster&suche=Mira&status=active&nachweisstatus=in-pruefung');
  assert.deepEqual(eventIds(combined), [30,10]);
  assert.match(combined, new RegExp(`id="person-${mira.id}"`));
  assert.doesNotMatch(combined, new RegExp(`id="person-${kim.id}"`));
  assert.match(combined, /type="hidden" name="einsatzsuche" value="muster"/);
  for (const [name,value] of [['suche','Mira'],['status','active'],['nachweisstatus','in-pruefung']]) {
    assert.match(combined, new RegExp(`type="hidden" name="${name}" value="${value}"`));
  }
  assert.match(combined, /href="\/dispo\?einsatzsuche=muster#personal">Filter zurücksetzen/);
  assert.match(combined, /href="\/dispo\?suche=Mira&amp;status=active&amp;nachweisstatus=in-pruefung#einsaetze">Einsatzsuche zurücksetzen/);
  for (const [section, label] of [['personal','Personal'],['einsaetze','Einsätze']]) {
    assert.ok(combined.includes(`href="/dispo?suche=Mira&amp;status=active&amp;nachweisstatus=in-pruefung&amp;einsatzsuche=muster#${section}">${label}</a>`));
  }
  assert.deepEqual(eventIds(await page('/dispo?suche=Mira&status=active&nachweisstatus=in-pruefung#einsaetze')), [30,20,10]);
  assert.match(await page('/dispo?einsatzsuche=muster#personal'), new RegExp(`id="person-${kim.id}"`));
  const denied = await visit('/dispo?einsatzsuche=muster', await login(mira.email));
  assert.equal(denied.status, 303);
  assert.equal(denied.headers.get('Location'), '/');
  const publicView = await visit('/dispo?einsatzsuche=muster');
  assert.equal(publicView.status, 303);
  assert.doesNotMatch(await publicView.text(), /einsatzsuche|Kulturabend/);
  assert.deepEqual(await snapshot(), before);

  const empty = await list('kein Treffer');
  assert.deepEqual(eventIds(empty), []);
  assert.match(empty, /Keine Einsätze passen zur Suche/);
  const creationRequest = /name="creationRequest" value="([^"]+)"/.exec(empty)?.[1];
  assert.ok(creationRequest);
  const formContext = profileFormContext(empty);
  const invalid = await visit('/dispo/einsatz', adminCookie, { creationRequest, formContext, location: 'Musterhalle' });
  assert.equal(invalid.status, 422);
  const invalidHtml = await invalid.text();
  assert.match(invalidHtml, /id="neuer-einsatz" open=""[^]*value="Musterhalle"/);
  assert.match(invalidHtml, /Bitte prüfe die Eingabe\. Erlaubt sind bis zu 120 Zeichen/);
  const created = await visit('/dispo/einsatz', adminCookie, { creationRequest, formContext, title: 'Neuer Einsatz', location: 'Musterhalle' });
  assert.equal(created.status, 303);
  const changed = await visit('/dispo/einsatz-referenz', adminCookie, { formContext, event: 10, revision: 1, reference: 'Neu-10' });
  assert.equal(changed.status, 303);
  assert.equal(changed.headers.get('Location'), '/dispo#event-10');
  assert.match(await page('/dispo#event-10'), /<article id="event-10"[^]*Neu-10/);
  assert.deepEqual(eventIds(await list('a-2026')), []);
});
