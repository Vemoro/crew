import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shiftQuery } from '../src/server/planning';
import { createCrewHandler } from '../src/server/request';
import { webConfig } from '../src/server/web-config';
import { currentPlacementRevision, createTestDatabase, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

test('Dispo liest Einsatzkopf, Korrekturformular und Schichten aus demselben Stand', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const origin = 'http://localhost:8080';
  const timezone = 'Europe/Berlin';
  const password = 'synthetic-event-snapshot-password';
  const secret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = 'synthetic-event-snapshot-signing-secret';
  t.after(() => {
    if (secret === undefined) delete process.env.CREW_AUTH_SECRET;
    else process.env.CREW_AUTH_SECRET = secret;
  });
  const config = webConfig({ CREW_ORIGIN:origin });
  const first = await seedPerson(pool,'dispo@example.test','Dispo Beispiel',password,'admin');
  const second = await seedPerson(pool,'dispo-sued@example.test','Dispo Süd',password,'admin');
  const member = await seedPerson(pool,'personal@example.test','Personal Beispiel',password);
  const now = Date.now();
  const deskOrigin = 'https://desk.example.test';
  const projectId = '9e3dc115-8c95-4b2f-a248-83d0c2d7adce';
  await pool.query("INSERT INTO events(id,title,location,instructions) VALUES (10,'Stadtfest','Alte Musterhalle','Tor Alt'),(20,'Ohne Schicht','Musterplatz','')");
  await pool.query('INSERT INTO event_desk_projects(event,origin,project) VALUES (10,$1,$2)',[deskOrigin,projectId]);
  await pool.query(`INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at) VALUES
    (11,10,'Aufbau','2099-06-15T10:00:00Z','2099-06-15T12:00:00Z',1,8000,'[]','[]','pool',NULL),
    (12,10,'Laufender Einlass',$1,$2,1,8000,'[]','[]','pool',NULL),
    (13,10,'Zurückgenommener Abbau','2099-06-16T10:00:00Z','2099-06-16T12:00:00Z',1,8000,'[]','[]','pool',$3)`,
    [new Date(now-3600000).toISOString(),new Date(now+3600000).toISOString(),new Date(now).toISOString()]);
  await pool.query("INSERT INTO responses(shift,person,status,answers) VALUES (11,$1,'interested','[]'),(12,$1,'assigned','[]'),(13,$1,'assigned','[]')",[member.id]);
  const handle = createCrewHandler(pool,pool,config,timezone);
  async function visit(path: string, expected: number, cookie?: string, data?: FormFields, handler = handle) {
    const response = await handler(new Request(origin+path,{
      method:data ? 'POST' : 'GET', headers:{ Origin:origin, Cookie:cookie ?? '' }, body:data && encodeForm(data),
    }));
    const html = await response.text();
    assert.equal(response.status,expected,path);
    return { html, cookie:response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ') };
  }
  const login = async (email: string) => (await visit('/anmelden',303,undefined,{ email,password })).cookie;
  const admin = await login(first.email);
  const writer = await login(second.email);
  const staff = await login(member.email);
  const correctionPath = '/dispo/einsatz-korrigieren';
  function form(html: string) {
    const matched = /<form action="\/dispo\/einsatz-korrigieren"[^>]*>[^]*?<\/form>/.exec(html.split('id="event-10"')[1] ?? '')?.[0];
    assert.ok(matched);
    return matched;
  }
  const initial = (await visit('/dispo',200,admin)).html;
  const writerPage = (await visit('/dispo',200,writer)).html;
  const intended = { event:10,revision:1,title:'Stadtfest',location:'Neue Musterhalle',instructions:'Tor Neu',formContext:profileFormContext(form(writerPage)) };
  const stored = Promise.withResolvers<void>();
  let committed = false;
  const overlapping: typeof pool = Object.create(pool);
  overlapping.query = (async (sql: string, values: unknown[] = []) => {
    const includesEvent = sql.includes('event_desk_projects d ON d.event=e.id');
    if (!includesEvent && sql.includes('AS replies')) await stored.promise;
    const result = await pool.query(sql,values);
    if (includesEvent && !committed) {
      try {
        await visit(correctionPath,303,writer,intended);
        await visit('/dispo/einteilen',303,writer,{ shift:11, placementRevision: await currentPlacementRevision(pool, 11),person:member.id,revision:1,formContext:intended.formContext });
        committed = true;
        stored.resolve();
      } catch (error) {
        stored.reject(error);
        throw error;
      }
    }
    return result;
  }) as typeof pool.query;
  const during = (await visit('/dispo',200,admin,undefined,createCrewHandler(overlapping,pool,config,timezone))).html;
  assert.equal(committed,true);
  const shift = (html: string, id: number) => html.split(`id="shift-${id}"`)[1]?.split('<div class="shift"')[0] ?? '';
  function check(html: string, location: string, instructions: string, revision: number) {
    assert.match(html,new RegExp(`<h3>Stadtfest</h3><p class="muted">${location}</p>`));
    assert.match(form(html),new RegExp(`name="location"[^>]*value="${location}"`));
    assert.match(form(html),new RegExp(`name="instructions"[^>]*>${instructions}</textarea>`));
    assert.match(form(html),new RegExp(`name="revision" value="${revision}"`));
    assert.match(shift(html,11),new RegExp(`class="muted">${location} ·`));
    assert.match(shift(html,12),/class="muted">Alte Musterhalle ·/);
    assert.doesNotMatch(html,/id="shift-13"/);
    assert.ok(html.includes(`href="${deskOrigin}/#projects/${projectId}"`));
    assert.match(html,/id="event-20"[^>]*><h3>Ohne Schicht<\/h3>/);
  }
  check(initial,'Alte Musterhalle','Tor Alt',1);
  check(during,'Alte Musterhalle','Tor Alt',1);
  const updated = (await visit('/dispo',200,admin)).html;
  check(updated,'Neue Musterhalle','Tor Neu',2);
  assert.match(shift(during,11),/Keine Besetzungsentscheidungen aufgezeichnet/);
  assert.doesNotMatch(shift(during,11),/Einteilung bestätigt/);
  assert.match(shift(updated,11),/Einteilung bestätigt<\/strong> · Personal Beispiel/);
  const stale = { ...intended,location:'Veralteter Ort',formContext:profileFormContext(form(initial)) };
  assert.match((await visit(correctionPath,422,admin,stale)).html,/Der Einsatz hat sich geändert/);
  for (const cookie of [staff,undefined]) assert.doesNotMatch((await visit('/dispo',303,cookie)).html,/Neue Musterhalle/);
  await visit(correctionPath,404,staff,stale);
  await visit(correctionPath,422,undefined,stale);
  const saved = await pool.query('SELECT location,instructions,revision FROM events WHERE id=10');
  assert.deepEqual(saved.rows,[{ location:'Neue Musterhalle',instructions:'Tor Neu',revision:2 }]);
  assert.match(shift((await visit('/dispo/verlauf/10',200,admin)).html,13),/class="muted">Alte Musterhalle ·/);
  const historical = await pool.query(`SELECT id,location,instructions FROM (${shiftQuery}) s WHERE id IN (12,13) ORDER BY id`);
  assert.deepEqual(historical.rows,[12,13].map(id => ({ id,location:'Alte Musterhalle',instructions:'Tor Alt' })));
  const own = (await visit('/',200,staff)).html;
  assert.match(own,/<h3>Stadtfest · Laufender Einlass<\/h3>[^]*?Läuft[^]*?Tor Alt/);
  assert.match(own,/<h3>Stadtfest · Zurückgenommener Abbau<\/h3>[^]*?Schicht zurückgenommen/);
});
