import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHttpTest, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

test('Eine Schichtvorlage bereitet einen eigenen Entwurf im selben Einsatz vor', async t => {
  const { pool, start } = await createHttpTest(t);
  const password = 'synthetic-shift-template-password';
  await seedPerson(pool, 'dispo@example.test', 'Dispo Muster', password, 'admin');
  await seedPerson(pool, 'vertretung@example.test', 'Vertretung Muster', password, 'admin');
  const staff = await seedPerson(pool, 'staff@example.test', 'Personal Muster', password);
  await pool.query(`INSERT INTO events(id,title,location) VALUES (10,'Stadtfest','Musterhalle'),(20,'Wintermarkt','Aula');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at) VALUES
      (11,10,'Aufbau','2099-01-03T11:00:00.000Z','2099-01-03T13:00:00.000Z',3,8500,'[]','[]','draft',NULL),
      (12,10,'Einlass','2099-01-04T11:00:00.000Z','2099-01-04T13:00:00.000Z',2,8000,
        '[{"name":"Erste Hilfe","timing":"apply"},{"name":"Funk","timing":"assign"}]','["Welches Tor?"]','invite',NULL),
      (13,10,'Abbau','2099-01-05T11:00:00.000Z','2099-01-05T13:00:00.000Z',2,9000,'[]','[]','draft','2099-01-02T10:00:00.000Z'),
      (14,10,'Einweisung','2020-01-05T11:00:00.000Z','2020-01-05T13:00:00.000Z',2,9000,'[]','[]','pool',NULL)`);
  await pool.query('INSERT INTO invitations (shift,person) VALUES (12,$1)', [staff.id]);
  await pool.query(`INSERT INTO responses (shift,person,status,answers) VALUES (12,$1,'assigned','["Tor 4"]')`, [staff.id]);
  async function snapshot() {
    return {
      sources:(await pool.query('SELECT * FROM shifts WHERE id IN (11,12,13,14) ORDER BY id')).rows,
      invitations:(await pool.query('SELECT * FROM invitations')).rows,
      responses:(await pool.query('SELECT * FROM responses')).rows,
    };
  }
  const before = await snapshot();
  const origin = await start();
  async function visit(path: string, expected: number, cookie?: string, data?: FormFields) {
    const response = await fetch(origin+path, { method:data ? 'POST' : 'GET', redirect:'manual', proxy:false,
      headers:{ origin, ...(cookie ? { Cookie:cookie } : {}) }, body:data ? encodeForm(data) : undefined });
    const html = await response.text();
    assert.equal(response.status,expected,html);
    return { html, cookie:response.headers.getSetCookie()[0]?.split(';')[0], location:response.headers.get('location') };
  }
  const login = async (email: string) => (await visit('/anmelden',303,undefined,{email,password})).cookie;
  const admin = await login('dispo@example.test');
  const peer = await login('vertretung@example.test');
  const laterSession = await login('dispo@example.test');
  const employee = await login('staff@example.test');
  const prepare = async (id: number, title: string) => {
    const page = await visit(`/dispo?einsatz=10&schichtvorlage=${id}`,200,admin);
    assert.match(page.html,new RegExp(`Vorlage „${title}“ übernommen`));
    const event = /<article id="event-10"[^]*?<\/article>/.exec(page.html)?.[0] ?? '';
    const form = /<form[^>]+action="\/dispo\/schicht"[^>]*>[^]*?<\/form>/.exec(event)?.[0];
    assert.ok(form);
    assert.match(form,/<input\b(?=[^>]*\bname="starts")(?=[^>]*\bvalue="")[^>]*>/);
    assert.match(form,/<input\b(?=[^>]*\bname="ends")(?=[^>]*\bvalue="")[^>]*>/);
    const shiftAttempt = /name="shiftAttempt" value="([^"]+)"/.exec(form)?.[1];
    assert.ok(shiftAttempt);
    return { form, shiftAttempt, formContext:profileFormContext(form) };
  };
  for (const [id,title] of [[11,'Aufbau'],[13,'Abbau'],[14,'Einweisung']] as const) await prepare(id,title);
  const { form, shiftAttempt, formContext } = await prepare(12,'Einlass');
  assert.match(form,/<input\b(?=[^>]*\bname="pay")(?=[^>]*\bvalue="80,00")[^>]*>/);
  assert.match(form,/<textarea[^>]*name="apply"[^>]*>Erste Hilfe<\/textarea>/);
  assert.match(form,/<textarea[^>]*name="assign"[^>]*>Funk<\/textarea>/);
  assert.match(form,/<textarea[^>]*name="questions"[^>]*>Welches Tor\?<\/textarea>/);
  const wrong = await visit('/dispo?einsatz=20&schichtvorlage=12',200,admin);
  assert.match(wrong.html,/Schichtvorlage ist in diesem Einsatz nicht verfügbar/);
  assert.doesNotMatch(wrong.html,/Vorlage „Einlass“ übernommen/);
  for (const viewer of [employee,undefined]) await visit('/dispo?einsatz=10&schichtvorlage=12',303,viewer);
  assert.deepEqual(await snapshot(),before);

  const draft = { event:10,shiftAttempt,formContext,title:'Einlass Süd',slots:2,pay:'80,00',apply:'Erste Hilfe',assign:'Funk',
    questions:'Welches Tor?',starts:'2099-01-07T12:00',ends:'2099-01-07T14:00' };
  for (const viewer of [peer,laterSession]) {
    const stale = await visit('/dispo/schicht',422,viewer,draft);
    assert.doesNotMatch(stale.html,/Einlass Süd/);
  }
  const bad = await visit('/dispo/schicht',422,admin,{...draft,ends:draft.starts});
  assert.match(bad.html,/Das Ende muss nach dem Beginn liegen/);
  assert.match(bad.html,/Einlass Süd/);
  const responses = await Promise.all([visit('/dispo/schicht',303,admin,draft),visit('/dispo/schicht',303,admin,draft)]);
  assert.equal(responses[0].location,responses[1].location);
  assert.equal((await visit('/dispo/schicht',303,laterSession,draft)).location,responses[0].location);
  const savedId = responses[0].location?.split('shift-')[1];
  assert.ok(savedId);
  await visit(`/schichten/${savedId}`,404,employee);
  const another = await prepare(12,'Einlass');
  assert.notEqual(another.shiftAttempt,shiftAttempt);
  const second = await visit('/dispo/schicht',303,admin,{...draft,shiftAttempt:another.shiftAttempt,formContext:another.formContext});
  assert.notEqual(second.location,responses[0].location);
  assert.deepEqual(await snapshot(),before);
  const newRows = (await pool.query(`SELECT event,title,visibility FROM shifts WHERE id NOT IN (11,12,13,14)`)).rows;
  assert.deepEqual(newRows,Array.from({length:2},()=>({event:10,title:'Einlass Süd',visibility:'draft'})));
});
