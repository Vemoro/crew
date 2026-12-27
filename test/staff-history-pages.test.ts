import assert from 'node:assert/strict';
import { test } from 'node:test';
import { updatePoolAccess } from '../src/server/auth';
import { writeTransaction } from '../src/server/db';
import { createCrewHandler } from '../src/server/request';
import { webConfig } from '../src/server/web-config';
import { createTestDatabase, encodeForm, seedPerson, type FormFields } from './runtime';

const path = '/rueckmeldungen/verlauf';
const boundary = '2030-01-03T10:00:00.123456Z';
const ids = (html: string) => [...html.matchAll(/<h2>Stadtfest · Archivschicht (\d+)<\/h2>/g)].map(match => Number(match[1]));

function card(html: string, title: string) {
  const entry = html.split('<li>').find(item => item.startsWith(`<h2>Stadtfest · ${title}</h2>`) ||
    item.startsWith(`<h3>Stadtfest · ${title}</h3>`));
  assert.ok(entry, title);
  return entry.split('</li>')[0];
}

test('Personalverlauf hält Zeitgrenze, Konten und Seitengrenze getrennt', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const oldSecret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = 'synthetic-personal-history-main-test-secret';
  t.after(() => {
    if (oldSecret === undefined) delete process.env.CREW_AUTH_SECRET;
    else process.env.CREW_AUTH_SECRET = oldSecret;
  });
  const password = 'synthetic-personal-history-password';
  const mira = await seedPerson(pool,'mira@example.test','Mira Nord',password);
  const kim = await seedPerson(pool,'kim@example.test','Kim West',password);
  const noa = await seedPerson(pool,'noa@example.test','Noa Ost',password);
  const admin = await seedPerson(pool,'dispo@example.test','Dispo Beispiel',password,'admin');
  const pending = await seedPerson(pool,'pending@example.test','Bewerbung Beispiel',password);
  await pool.query("UPDATE people SET status='pending' WHERE id=$1",[pending.id]);
  await pool.query(`
    INSERT INTO events(id,title,location) VALUES (10,'Stadtfest','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at) VALUES
      (84,10,'Endet ohne Fragen','2019-02-01T10:00:00Z','2030-01-03T10:00:00.123457Z',2,8500,'[]','[]','pool',NULL),
      (85,10,'Endet beim Blättern','2019-01-01T10:00:00Z','2030-01-03T10:00:00.123457Z',2,8500,'[]','[]','pool',NULL),
      (90,10,'Endet vor Seite eins','2029-01-01T10:00:00Z','${boundary}',2,8500,'[]','[]','invite','2029-01-01T08:00:00Z'),
      (91,10,'Neuer Termin','2031-01-01T10:00:00Z','2031-01-01T12:00:00Z',2,8500,'[]','[]','draft',NULL),
      (92,10,'Unbeantwortete Einladung','2020-05-01T10:00:00Z','2020-05-01T12:00:00Z',2,8500,'[]','[]','invite',NULL),
      (93,10,'Gelöschte Einladung','2020-05-01T10:00:00Z','2020-05-01T12:00:00Z',2,8500,'[]','[]','invite','2020-05-01T09:00:00Z');
    UPDATE shifts SET predecessor=90 WHERE id=91;
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
      SELECT id,10,format('Archivschicht %s',id),
        CASE WHEN id%2=0 THEN '2020-01-01T10:00:00Z' ELSE '2020-01-01T11:00:00+01:00' END,
        '2020-01-01T12:00:00Z',2,8500,'[]','[]','pool' FROM generate_series(100,127) id;
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
      SELECT id,10,format('Fremde Rückmeldung %s',id),'2020-03-01T10:00:00Z','2020-03-01T12:00:00Z',2,8500,'[]','[]','pool'
      FROM generate_series(200,225) id;`);
  await pool.query(`INSERT INTO responses(shift,person,status,answers)
    SELECT id,CASE WHEN id>=200 THEN $2::integer ELSE $1::integer END,'interested','[]'
    FROM shifts WHERE id IN (84,85) OR id>=100`,[mira.id,kim.id]);
  await pool.query(`UPDATE shifts SET questions='["Welche Erfahrung?"]' WHERE id IN (85,119);
    UPDATE responses SET answers='["Antwort an der Zeitgrenze"]' WHERE shift=85;
    UPDATE responses SET answers='["Eigene Antwort der Folgeseite"]' WHERE shift=119;`);
  await pool.query(`INSERT INTO responses(shift,person,status,answers)
    VALUES(119,$1,'assigned','["Kims Antwort derselben Schicht"]')`,[kim.id]);
  await pool.query("INSERT INTO invitations(shift,person,declined_at) VALUES(90,$1,'2029-01-01T07:00:00Z'),(92,$1,NULL),(100,$1,NULL),(93,$1,NULL)",[mira.id]);
  await pool.query('DELETE FROM invitations WHERE shift=93');

  let now = '2030-01-03T10:00:00.123455Z';
  let revokeAtClock = false;
  let historyRead: { args: unknown[]; ids: number[] } | undefined;
  const queries: string[] = [];
  const observed: typeof pool = Object.create(pool);
  observed.query = (async (sql: string, args: unknown[] = []) => {
    queries.push(sql);
    if (sql.includes('to_char(statement_timestamp()')) {
      if (revokeAtClock) {
        revokeAtClock = false;
        await writeTransaction(pool,db => updatePoolAccess(db,mira.id,1,1));
      }
      return pool.query('SELECT $1::text AS time',[now]);
    }
    const result = await pool.query(sql,args);
    if (sql.includes('history_page AS MATERIALIZED')) historyRead = { args, ids:result.rows[0].entries.map((row: { id: number }) => row.id) };
    return result;
  }) as typeof pool.query;
  const origin = 'http://localhost:8080';
  const handle = createCrewHandler(observed,pool,webConfig({ CREW_ORIGIN:origin }),'Europe/Berlin');
  async function visit(url: string, expected: number, cookie = '', data?: FormFields) {
    queries.length = 0;
    historyRead = undefined;
    const response = await handle(new Request(origin+url,{
      method:data ? 'POST' : 'GET', headers:{ Origin:origin, Cookie:cookie }, body:data && encodeForm(data),
    }));
    assert.equal(response.status,expected,url.split('?')[0]);
    return { html:await response.text(), location:response.headers.get('Location'),
      cookie:response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ') };
  }
  const login = async (email: string) => (await visit('/anmelden',303,'',{ email,password })).cookie;
  const miraCookie = await login(mira.email);
  const kimCookie = await login(kim.email);
  const otherCookie = await login(noa.email);
  const dispo = await login(admin.email);
  const applicant = await login(pending.email);
  now = '2019-01-01T09:59:59Z';
  assert.match(card((await visit('/',200,miraCookie)).html,'Endet beim Blättern'),/Interesse gemeldet/);
  now = '2030-01-03T10:00:00.123455Z';
  const home = (await visit('/',200,miraCookie)).html;
  assert.match(home,/Endet vor Seite eins[^]*Schicht zurückgenommen[^]*Einladung abgelehnt/);
  assert.match(home,/Endet beim Blättern/);
  assert.match(card(home,'Endet beim Blättern'),/Interesse gemeldet/);
  assert.doesNotMatch(card(home,'Endet beim Blättern'),/Ohne Einteilung beendet/);
  assert.match(home,/href="\/rueckmeldungen\/verlauf">Vergangene Rückmeldungen/);
  assert.doesNotMatch(home,/Archivschicht|Fremde Rückmeldung|Unbeantwortete Einladung|Gelöschte Einladung/);
  assert.doesNotMatch(home,/Antwort an der Zeitgrenze|Eigene Antwort der Folgeseite/);
  assert.ok(!historyRead);
  assert.equal(queries.filter(sql => sql.includes('anonymous_assigned+')).length,1);
  const activeQuery = queries.find(sql => sql.includes('anonymous_assigned+')) ?? '';
  assert.match(activeQuery, /WITH active_shifts AS MATERIALIZED \(\s*SELECT \* FROM shifts WHERE ends::timestamptz>\$2/);
  assert.doesNotMatch(activeQuery,/\banswers\b/);

  now = boundary;
  assert.match(card((await visit('/',200,miraCookie)).html,'Endet beim Blättern'),/Interesse gemeldet/);
  const first = (await visit(path,200,miraCookie)).html;
  const next = /href="([^"]+\?weiter=[^"]+)">Ältere Rückmeldungen/.exec(first)?.[1];
  assert.ok(next);
  assert.match(card(first,'Endet vor Seite eins'),/Schicht zurückgenommen[^]*Einladung abgelehnt[^]*Rücknahme ansehen/);
  assert.doesNotMatch(card(first,'Endet vor Seite eins'),/Ohne Einteilung beendet/);
  assert.doesNotMatch(first,/Endet beim Blättern|Fremde Rückmeldung|Unbeantwortete Einladung|Gelöschte Einladung/);
  assert.doesNotMatch(first,/Antwort an der Zeitgrenze|Eigene Antwort der Folgeseite|Kims Antwort derselben Schicht/);
  const pageOne = historyRead as { args: unknown[]; ids: number[] } | undefined;
  assert.equal(pageOne?.args[1],boundary);
  assert.equal(pageOne?.args[4],21);
  assert.equal(pageOne?.ids.length,21);
  assert.deepEqual(ids(first),Array.from({ length:19 },(_,i) => i+100));

  const savedShift = (await pool.query('SELECT * FROM shifts WHERE id=85')).rows;
  const savedReply = (await pool.query('SELECT * FROM responses WHERE shift=85 AND person=$1',[mira.id])).rows;
  now = '2030-01-03T10:00:00.123457Z';
  assert.doesNotMatch((await visit('/',200,miraCookie)).html,/Endet beim Blättern|Endet ohne Fragen/);
  const second = (await visit(next,200,miraCookie)).html;
  assert.deepEqual(ids(second),Array.from({ length:9 },(_,i) => i+119));
  assert.doesNotMatch(second,/Endet beim Blättern|Endet ohne Fragen|Ältere Rückmeldungen/);
  assert.match(card(second,'Archivschicht 119'),/Ohne Einteilung beendet[^]*Eigene Antwort der Folgeseite/);
  assert.doesNotMatch(card(second,'Archivschicht 119'),/Interesse gemeldet|Kims Antwort derselben Schicht/);
  assert.doesNotMatch(second,/Antwort an der Zeitgrenze|Kims Antwort derselben Schicht/);
  assert.match(second,/Neueste Rückmeldungen/);
  const pageTwo = historyRead as { args: unknown[] } | undefined;
  assert.equal(pageTwo?.args[1],boundary);
  const restarted = (await visit(path,200,miraCookie)).html;
  const restartedNext = /href="([^"]+\?weiter=[^"]+)">Ältere Rückmeldungen/.exec(restarted)?.[1];
  assert.ok(restartedNext);
  const restartedSecond = (await visit(restartedNext,200,miraCookie)).html;
  assert.match(restartedSecond,/Archivschicht 127[^]*Endet ohne Fragen[^]*Endet beim Blättern/);
  assert.match(card(restartedSecond,'Endet ohne Fragen'),/Ohne Einteilung beendet/);
  assert.doesNotMatch(card(restartedSecond,'Endet ohne Fragen'),/Meine Antworten/);
  assert.match(card(restartedSecond,'Endet beim Blättern'),/Ohne Einteilung beendet[^]*Antwort an der Zeitgrenze/);
  assert.deepEqual((await pool.query('SELECT * FROM shifts WHERE id=85')).rows,savedShift);
  assert.deepEqual((await pool.query('SELECT * FROM responses WHERE shift=85 AND person=$1',[mira.id])).rows,savedReply);

  const old = (await visit('/schichten/90',200,miraCookie)).html;
  assert.doesNotMatch(old,/Nachfolgeschicht ansehen/);
  await pool.query("UPDATE shifts SET visibility='pool' WHERE id=91");
  assert.match((await visit('/schichten/90',200,miraCookie)).html,/Nachfolgeschicht ansehen/);
  assert.equal((await visit(next,303,kimCookie)).location,path+'?neu=1');
  assert.equal((await visit(path+'?weiter=ungueltig',303,miraCookie)).location,path+'?neu=1');
  assert.match((await visit(path+'?neu=1',200,kimCookie)).html,/Fremde Rückmeldung[^]*Ältere Rückmeldungen/);
  const kimFirst = (await visit(path,200,kimCookie)).html;
  const kimNext = /href="([^"]+\?weiter=[^"]+)">Ältere Rückmeldungen/.exec(kimFirst)?.[1];
  assert.ok(kimNext);
  const kimSecond = (await visit(kimNext,200,kimCookie)).html;
  assert.match(card(kimSecond,'Archivschicht 119'),/Eingeteilt[^]*Kims Antwort derselben Schicht/);
  assert.doesNotMatch(card(kimSecond,'Archivschicht 119'),/Ohne Einteilung beendet/);
  assert.doesNotMatch(kimSecond,/Eigene Antwort der Folgeseite|Antwort an der Zeitgrenze/);
  assert.match((await visit(path,200,otherCookie)).html,/Du hast keine vergangenen Rückmeldungen/);
  for (const cookie of ['',dispo,applicant]) {
    assert.doesNotMatch((await visit(next,404,cookie)).html,/Eigene Antwort der Folgeseite/);
    assert.ok(!queries.some(sql => sql.includes('history_page')));
  }
  now = '2030-01-03T10:30:00.123455Z';
  assert.deepEqual(ids((await visit(next,200,miraCookie)).html),Array.from({ length:9 },(_,i) => i+119));
  now = '2030-01-03T10:30:00.123456Z';
  assert.equal((await visit(next,303,miraCookie)).location,path+'?neu=1');

  now = '2030-01-03T10:00:00.123457Z';
  revokeAtClock = true;
  const blocked = await visit(next,404,miraCookie);
  assert.equal(revokeAtClock,false);
  assert.doesNotMatch(blocked.html,/Archivschicht|Eigene Antwort der Folgeseite/);
  const blockedRead = historyRead as { ids: number[] } | undefined;
  assert.deepEqual(blockedRead?.ids,[]);
  await visit(next,404,miraCookie);
  assert.ok(!queries.some(sql => sql.includes('history_page')));
});
