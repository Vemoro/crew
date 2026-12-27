import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCrewHandler } from '../src/server/request';
import { webConfig } from '../src/server/web-config';
import { createTestDatabase, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

test('Dispo-Verlauf wahrt Vorlagen, Terminlinks, Rückwege und Zugriffsgrenzen', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const oldSecret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = 'synthetic-history-test-session-signing';
  t.after(() => {
    if (oldSecret === undefined) delete process.env.CREW_AUTH_SECRET;
    else process.env.CREW_AUTH_SECRET = oldSecret;
  });
  const password = 'synthetic-history-test-password';
  const admin = await seedPerson(pool,'dispo@example.test','Dispo Beispiel',password,'admin');
  const staff = await seedPerson(pool,'mira@example.test','Mira Nord',password);
  await pool.query(`
    INSERT INTO events(id,title,location) VALUES (10,'Stadtfest','Musterhalle'),(20,'Markt','Musterplatz');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at,anonymous_assigned,predecessor) VALUES
      (11,10,'Alter Aufbau','2099-01-03T08:00:00Z','2099-01-03T12:00:00Z',3,8500,'[{"name":"funk","timing":"assign"}]','["Treffpunkt?"]','pool','2029-01-02T10:00:00Z',1,NULL),
      (12,10,'Neuer Aufbau','2099-01-04T08:00:00Z','2099-01-04T12:00:00Z',1,8500,'[]','[]','pool',NULL,1,NULL),
      (13,10,'Freier Platz','2099-01-05T08:00:00Z','2099-01-05T12:00:00Z',2,8500,'[]','[]','pool',NULL,0,NULL),
      (14,10,'Für Rücknahme','2099-01-06T08:00:00Z','2099-01-06T12:00:00Z',2,8500,'[]','[]','pool',NULL,0,NULL),
      (21,20,'Anderer Einsatz','2099-01-07T08:00:00Z','2099-01-07T12:00:00Z',2,8500,'[]','[]','draft',NULL,0,NULL);
    UPDATE shifts SET predecessor=11 WHERE id=12;`);
  const reads: string[] = [];
  const readTimes: string[] = [];
  const observed: typeof pool = Object.create(pool);
  observed.query = ((sql: string, values: unknown[] = []) => {
    reads.push(sql);
    if (readTimes.length && sql.includes('to_char(statement_timestamp()')) return pool.query('SELECT $1::text AS time',[readTimes.shift()]);
    return pool.query(sql, values);
  }) as typeof pool.query;
  const origin = 'http://localhost:8080';
  const handle = createCrewHandler(observed,pool,webConfig({ CREW_ORIGIN:origin }),'Europe/Berlin');
  async function visit(path: string, expected: number, cookie = '', data?: FormFields) {
    reads.length = 0;
    const response = await handle(new Request(origin+path,{
      method:data ? 'POST' : 'GET', headers:{ Origin:origin, Cookie:cookie }, body:data && encodeForm(data),
    }));
    assert.equal(response.status,expected,path);
    return { html:await response.text(), location:response.headers.get('Location'),
      cookie:response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ') };
  }
  const login = async (email: string) => (await visit('/anmelden',303,'',{ email,password })).cookie;
  const dispo = await login(admin.email);
  const member = await login(staff.email);
  const url = (shift: number) => '/dispo/schichten/'+shift+'#shift-'+shift;
  for (const cookie of ['',member]) {
    for (const pair of [
      ['/dispo/verlauf/10','/dispo/verlauf/900'],
      ['/dispo/schichten/11','/dispo/schichten/900'],
      ['/dispo/schichten/14/ruecknahme','/dispo/schichten/900/ruecknahme'],
    ]) {
      const known = await visit(pair[0],404,cookie);
      assert.ok(!reads.some(sql => /\b(?:shifts|events|placement_decisions)\b/.test(sql)));
      const unknown = await visit(pair[1],404,cookie);
      assert.equal(known.html,unknown.html);
      assert.ok(!reads.some(sql => /\b(?:shifts|events|placement_decisions)\b/.test(sql)));
    }
  }
  await visit('/dispo/verlauf/900',404,dispo);
  await visit('/dispo/verlauf/10?schicht=21',404,dispo);
  await visit('/dispo/verlauf/10?schicht=12',404,dispo);
  const history = (await visit('/dispo/verlauf/10',200,dispo)).html;
  assert.match(history,/id="shift-11"[^]*Frühere Belegung<\/strong> · 1 von 3 Plätzen/);
  assert.match(history,/href="\/dispo\/schichten\/12#shift-12">Nachfolgeschicht #12/);
  assert.match(history,/href="\/dispo#event-10">Zum Einsatz/);
  const filtered = (await visit('/dispo?plaetze=frei',200,dispo)).html;
  assert.doesNotMatch(filtered,/id="shift-12"/);
  assert.match((await visit(url(12),200,dispo)).html,/href="\/dispo\/schichten\/11#shift-11">Vorgängerschicht #11/);
  assert.match((await visit('/dispo/nachfolgetermin?schicht=11',200,dispo)).html,
    /href="\/dispo\/schichten\/12#shift-12">Gespeicherte Nachfolgeschicht/);
  const candidate = (await visit('/dispo?einsatz=20&vorlageWaehlen=1',200,dispo)).html;
  assert.match(candidate,/<option value="10:11">Alter Aufbau/);
  for (const path of ['/dispo?einsatz=20&herkunftsschicht=10:11','/dispo?einsatz=10&schichtvorlage=11']) {
    const { html } = await visit(path,200,dispo);
    assert.match(html,/Vorlage „Alter Aufbau“ übernommen/);
    assert.match(html,/<textarea[^>]+name="assign"[^>]*>funk<\/textarea>/);
    assert.match(html,/<textarea[^>]+name="questions"[^>]*>Treffpunkt\?<\/textarea>/);
  }

  const cancel = '/dispo/schicht-zuruecknehmen';
  const confirmation = (await visit('/dispo/schichten/14/ruecknahme',200,dispo)).html;
  assert.match(confirmation,/action="\/dispo\/schichten\/14#shift-14"/);
  assert.match(confirmation,/0 von 2 Plätzen besetzt/);
  const context = profileFormContext(confirmation);
  const saved = await visit(cancel,303,dispo,{ shift:14,revision:1,formContext:context });
  assert.equal(saved.location,url(14));
  assert.match((await visit(saved.location!,200,dispo)).html,/id="shift-14"[^]*Schicht zurückgenommen/);
  assert.equal((await visit(cancel,303,dispo,{ shift:14,revision:1,formContext:context })).location,url(14));
  const opened = await visit('/dispo/schichten/13/ruecknahme',200,dispo);
  await pool.query("UPDATE shifts SET starts='2020-01-01T10:00:00Z',ends='2020-01-01T12:00:00Z' WHERE id=13");
  const before = (await pool.query('SELECT * FROM shifts WHERE id=13')).rows;
  readTimes.push('2020-01-01T11:59:59.999999Z','2020-01-01T12:00:00.000000Z');
  const stale = await visit(cancel,422,dispo,{ shift:13,revision:1,formContext:profileFormContext(opened.html) });
  assert.equal(readTimes.length,1,'Die Fehleransicht klassifiziert nicht erneut zur Endzeit.');
  readTimes.length = 0;
  assert.match(stale.html,/href="#shift-13">Zur Schicht mit der Fehlermeldung/);
  assert.match(stale.html,/id="shift-13"[^]*role="alert"/);
  assert.deepEqual((await pool.query('SELECT * FROM shifts WHERE id=13')).rows,before);
  await pool.query("UPDATE shifts SET starts='2020-01-01T10:00:00Z',ends='2020-01-01T12:00:00Z' WHERE id=12");
  assert.match((await visit('/dispo/verlauf/10?schicht=12',200,dispo)).html,/Vorgängerschicht #11/);
  assert.match((await visit(url(11),200,dispo)).html,/Nachfolgeschicht #12/);
});

test('Dispo sortiert Schichtkarten und Korrekturliste nach Zeitpunkt und ID', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const oldSecret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = 'synthetic-dispo-order-session-signing';
  t.after(() => {
    if (oldSecret === undefined) delete process.env.CREW_AUTH_SECRET;
    else process.env.CREW_AUTH_SECRET = oldSecret;
  });
  const password = 'synthetic-order-test-password';
  const admin = await seedPerson(pool,'dispo@example.test','Dispo Beispiel',password,'admin');
  const staff = await seedPerson(pool,'mira@example.test','Mira Nord',password);
  const before = '2099-07-15T08:00:00Z';
  const end = '2099-07-15T12:00:00.123456Z';
  await pool.query(`INSERT INTO events(id,title,location) VALUES
    (10,'Stadtfest','Musterhalle'),(20,'Markt','Musterplatz');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at) VALUES
      (20,10,'Z-Schreibweise','2099-07-15T10:00:00Z','${end}',2,8000,'[]','[]','pool',NULL),
      (25,10,'Identischer Starttext','2099-07-15T10:00:00Z','${end}',2,8000,'[]','[]','pool',NULL),
      (10,10,'Gleicher UTC-Start','2099-07-15T11:00:00+01:00','${end}',2,8000,'[]','[]','pool',NULL),
      (30,10,'Früherer UTC-Start','2099-07-15T12:00:00+03:00','${end}',2,8000,'[]','[]','pool',NULL),
      (40,10,'Zurückgenommen','2099-07-16T08:00:00Z','2099-07-16T12:00:00Z',2,8000,'[]','[]','pool','2099-07-14T10:00:00Z'),
      (50,20,'Anderer Einsatz aktiv','2099-07-15T09:00:00Z','${end}',2,8000,'[]','[]','pool',NULL),
      (60,20,'Anderer Einsatz im Verlauf','2099-07-14T09:00:00Z','2099-07-14T12:00:00Z',2,8000,'[]','[]','pool',NULL);`);
  await pool.query("INSERT INTO responses(shift,person,status,answers) VALUES (10,$1,'interested','[]')",[staff.id]);

  let now = before;
  const observed: typeof pool = Object.create(pool);
  observed.query = ((sql: string, values: unknown[] = []) => sql.includes('to_char(statement_timestamp()')
    ? pool.query('SELECT $1::text AS time',[now]) : pool.query(sql,values)) as typeof pool.query;
  const origin = 'http://localhost:8080';
  const handle = createCrewHandler(observed,pool,webConfig({ CREW_ORIGIN:origin }),'Europe/Berlin');
  const login = async (email: string) => {
    const response = await handle(new Request(origin+'/anmelden',{
      method:'POST', headers:{ Origin:origin }, body:encodeForm({ email,password }),
    }));
    assert.equal(response.status,303);
    return response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
  };
  const dispo = await login(admin.email);
  const member = await login(staff.email);
  const get = async (path: string, expected: number, cookie: string) => {
    const response = await handle(new Request(origin+path,{ headers:{ Cookie:cookie } }));
    assert.equal(response.status,expected,path);
    return response.text();
  };
  const cards = (html: string) => [...html.matchAll(/<div class="shift" id="shift-(\d+)"[^>]*><h3>([^<]+)<\/h3>/g)]
    .map(([,id,title]) => [Number(id),title]);
  const article = (html: string, event: number) => html.split(`<article id="event-${event}"`)[1]?.split('</article>')[0] ?? '';
  const order = [[30,'Früherer UTC-Start'],[10,'Gleicher UTC-Start'],[20,'Z-Schreibweise'],[25,'Identischer Starttext']];
  const shifts = (await pool.query('SELECT * FROM shifts ORDER BY id')).rows;
  const replies = (await pool.query('SELECT * FROM responses ORDER BY shift,person')).rows;

  const home = await get('/dispo',200,dispo);
  const selected = article(home,10);
  assert.deepEqual(cards(selected),order);
  assert.deepEqual(cards(article(home,20)),[[50,'Anderer Einsatz aktiv']]);
  const correction = /Die Änderung betrifft diese Schichten<\/p><ul>(.*?)<\/ul>/s.exec(selected)?.[1] ?? '';
  assert.deepEqual([...correction.matchAll(/<li>([^<]+) · [^<]+<\/li>/g)].map(([,title]) => title),order.map(([,title]) => title));
  assert.deepEqual(cards(await get('/dispo/verlauf/10',200,dispo)),[[40,'Zurückgenommen']]);
  await pool.query("UPDATE events SET reference='Unabhängige Änderung' WHERE id=20");
  assert.deepEqual(cards(article(await get('/dispo',200,dispo),10)),order);

  now = '2099-07-15T12:00:00.123455Z';
  assert.deepEqual(cards(article(await get('/dispo',200,dispo),10)),order);
  now = end;
  assert.deepEqual(cards(article(await get('/dispo',200,dispo),10)),[]);
  assert.deepEqual(cards(await get('/dispo/verlauf/10',200,dispo)),[...order,[40,'Zurückgenommen']]);
  assert.deepEqual(cards(await get('/dispo/verlauf/20',200,dispo)),[[60,'Anderer Einsatz im Verlauf'],[50,'Anderer Einsatz aktiv']]);
  for (const cookie of ['',member]) {
    assert.deepEqual(cards(await get('/dispo',303,cookie)),[]);
    assert.deepEqual(cards(await get('/dispo/verlauf/10',404,cookie)),[]);
  }
  assert.deepEqual((await pool.query('SELECT * FROM shifts ORDER BY id')).rows,shifts);
  assert.deepEqual((await pool.query('SELECT * FROM responses ORDER BY shift,person')).rows,replies);
});
