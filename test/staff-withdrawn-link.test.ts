import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHttpTest, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

test('Eigene Rückzüge führen aus den Rückmeldungen zum noch offenen Angebot', async t => {
  const instance = await createHttpTest(t);
  const { pool } = instance;
  const password = 'synthetic-reopen-withdrawn-shift';
  const mira = await seedPerson(pool, 'mira@example.test', 'Mira Beispiel', password);
  const kim = await seedPerson(pool, 'kim@example.test', 'Kim Beispiel', password);
  const noa = await seedPerson(pool, 'noa@example.test', 'Noa Beispiel', password);
  await pool.query(`
    INSERT INTO events (id,title,location) VALUES (10,'Stadtfest','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at) VALUES
      (11,10,'Einlass','2099-01-03T11:00:00Z','2099-01-03T13:00:00Z',1,8000,'[]','["Welche Aufgabe?"]','invite',NULL),
      (12,10,'Aufbau','2099-01-04T11:00:00Z','2099-01-04T13:00:00Z',2,8000,'[]','["Welche Aufgabe?"]','pool',NULL),
      (13,10,'Nachweis erforderlich','2099-01-05T11:00:00Z','2099-01-05T13:00:00Z',2,8000,'[{"name":"Funk","timing":"apply"}]','[]','pool',NULL),
      (14,10,'Begonnen','2020-01-03T11:00:00Z','2099-01-03T13:00:00Z',2,8000,'[]','[]','pool',NULL),
      (15,10,'Zurückgenommen','2099-01-05T11:00:00Z','2099-01-05T13:00:00Z',2,8000,'[]','[]','pool','2020-01-04T13:00:00Z'),
      (16,10,'Freigegebener Platz','2099-01-06T11:00:00Z','2099-01-06T13:00:00Z',2,8000,'[]','[]','pool',NULL)`);
  await pool.query('INSERT INTO invitations(shift,person) VALUES (11,$1),(11,$2)', [mira.id,noa.id]);
  await pool.query(`INSERT INTO responses(shift,person,status,answers,released_by_dispo) VALUES
    (11,$1,'interested','["Alte Bewerbung"]',0),(11,$3,'assigned','[]',0),(12,$2,'assigned','["Alte Einteilung"]',0),
    (13,$1,'withdrawn','[]',0),(14,$1,'withdrawn','[]',0),(15,$1,'withdrawn','[]',0),(16,$1,'withdrawn','[]',1)`,
  [mira.id,kim.id,noa.id]);
  const origin = await instance.start();
  async function visit(path: string, expected: number, cookie = '', data?: FormFields) {
    const response = await fetch(origin+path,{
      method:data ? 'POST' : 'GET', headers:{ Origin:origin, Cookie:cookie }, body:data && encodeForm(data), redirect:'manual', proxy:false,
    });
    assert.equal(response.status,expected,path);
    return { html:await response.text(), cookie:response.headers.get('set-cookie')?.split(';')[0] ?? '' };
  }
  const login = async (email: string) => (await visit('/anmelden',303,'',{ email,password })).cookie;
  const replySection = (html: string) => /<section id="bewerbungen"[^]*?<\/section>/.exec(html)?.[0] ?? '';
  const first = await login(mira.email);
  const second = await login(kim.email);
  const ownCases = [
    { cookie:first, shift:11, status:'interested', heading:'Für die Nachbesetzung vormerken', answer:'Neue Bewerbung', person:mira.id },
    { cookie:second, shift:12, status:'assigned', heading:'Für die Schicht bewerben', answer:'Neue Einteilung', person:kim.id },
  ];
  for (const { cookie,shift,status } of ownCases) {
    const start = (await visit('/',200,cookie)).html;
    await visit('/absagen',303,cookie,{ shift,status,revision:1,formContext:profileFormContext(start) });
  }
  const responses = replySection((await visit('/',200,first)).html);
  assert.match(responses, /href="\/schichten\/13"[^>]*>Schicht erneut ansehen<\/a>/);
  assert.match(responses, /href="\/schichten\/15"[^>]*>Rücknahme ansehen<\/a>/);
  assert.doesNotMatch(responses, /href="\/schichten\/1[46]"/);
  assert.match(responses, /Durch die Dispo freigegeben/);
  const locked = (await visit('/schichten/13',200,first)).html;
  assert.match(locked, /Vor der Bewerbung erforderlich[^]*Funk/);
  assert.doesNotMatch(locked, /action="\/interesse"/);
  await visit('/schichten/11',404,second);
  await visit('/schichten/12',200,first);
  assert.doesNotMatch(replySection((await visit('/',200,second)).html), /href="\/schichten\/11"|Nachweis erforderlich/);
  for (const { cookie,shift,heading,answer,person } of ownCases) {
    const section = replySection((await visit('/',200,cookie)).html);
    const link = new RegExp(`href="(/schichten/${shift})"[^>]*>Schicht erneut ansehen</a>`).exec(section)?.[1];
    assert.ok(link);
    const detail = (await visit(link,200,cookie)).html;
    assert.ok(detail.includes(heading));
    assert.doesNotMatch(detail, /Alte Bewerbung|Alte Einteilung/);
    const revision = /name="replyRevision" value="(\d+)"/.exec(detail)?.[1];
    assert.equal(revision,'1');
    const invitation = /name="invitation" value="([^"]+)"/.exec(detail)?.[1];
    await visit('/interesse',303,cookie,{ shift,replyRevision:revision!,answer,formContext:profileFormContext(detail),
      ...(invitation ? { invitation } : {}) });
    const saved = (await pool.query('SELECT status,answers,revision FROM responses WHERE shift=$1 AND person=$2',[shift,person])).rows[0];
    assert.deepEqual(saved,{status:'interested',answers:JSON.stringify([answer]),revision:2});
    assert.doesNotMatch(replySection((await visit('/',200,cookie)).html),
      new RegExp(`href="/schichten/${shift}"[^>]*>Schicht erneut ansehen</a>`));
  }
});
