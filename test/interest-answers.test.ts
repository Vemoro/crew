import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHttpTest, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

test('Mehrzeilige Pflichtantworten bleiben bis zur Textgrenze und bei der Fehlerkorrektur vollständig', async t => {
  const { pool, start } = await createHttpTest(t);
  const password = 'synthetic-multiline-answer-password';
  const staff = await seedPerson(pool, 'mira@example.test', 'Mira Muster', password);
  await seedPerson(pool, 'dispo@example.test', 'Crew Dispo', password, 'admin');
  await pool.query(`INSERT INTO events(title,location) VALUES ('Stadtfest','Musterhalle');
    INSERT INTO shifts(event,title,starts,ends,slots,cents,requirements,questions,visibility)
    VALUES (1,'Aufbau','2099-01-03T11:00:00.000Z','2099-01-03T13:00:00.000Z',2,8000,'[]','["Treffpunkt?","Aufgabe?"]','pool')`);
  const origin = await start();

  function visit(path: string, cookie = '', data?: FormFields | URLSearchParams) {
    return fetch(origin + path, { method: data ? 'POST' : 'GET', redirect: 'manual', proxy: false,
      headers: { Origin: origin, Cookie: cookie }, body: data instanceof URLSearchParams ? data : data && encodeForm(data) });
  }
  async function login(email: string) {
    const response = await visit('/anmelden', '', { email, password });
    assert.equal(response.status, 303);
    return response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
  }
  const cookie = await login(staff.email);
  const detail = await visit('/schichten/1', cookie);
  assert.equal(detail.status, 200);
  const context = profileFormContext(await detail.text());
  const startOfAnswer = 'Tor 4 😀\n';
  const endOfAnswer = 'Ende 🟢';
  const lf = startOfAnswer + 'x'.repeat(2000 - startOfAnswer.length - endOfAnswer.length) + endOfAnswer;
  assert.equal(lf.length, 2000);
  const crlf = lf.replace('\n','\r\n');
  assert.equal(crlf.length, 2001);
  const values = (first: string, second: string, formContext = context) =>
    new URLSearchParams([['shift','1'],['replyRevision','0'],['formContext',formContext],['answer',first],['answer',second]]);
  const response = () => pool.query('SELECT status,answers,revision FROM responses WHERE shift=1 AND person=$1', [staff.id]);
  function fields(html: string) {
    return Array.from(html.matchAll(/<textarea([^>]*)>([^]*?)<\/textarea>/g), match => ({ attributes: match[1], value: match[2] }));
  }
  for (const [first, second, invalid] of [[crlf, '   ', 1], [crlf + '!', 'Aufbau\r\nAbbau', 0]] as const) {
    const error = await visit('/interesse', cookie, values(first, second));
    assert.equal(error.status, 422);
    const answerFields = fields(await error.text());
    assert.equal(answerFields.length, 2);
    assert.deepEqual(answerFields.map(answer => answer.value), [first.replace(/\r\n/g, '\n'), second.replace(/\r\n/g, '\n')]);
    assert.match(answerFields[invalid].attributes, /aria-invalid="true"/);
    assert.match(answerFields[invalid].attributes, /autofocus=""/i);
    assert.doesNotMatch(answerFields[1 - invalid].attributes, /aria-invalid="true"/);
    assert.equal((await response()).rowCount, 0);
  }

  const submitted = await visit('/interesse', cookie, values(crlf, 'Aufbau\r\nAbbau'));
  assert.equal(submitted.status, 303);
  assert.deepEqual((await response()).rows, [{ status: 'interested', answers: JSON.stringify([lf, 'Aufbau\nAbbau']), revision: 1 }]);
  const own = await (await visit('/schichten/1', cookie)).text();
  const planning = await (await visit('/dispo', await login('dispo@example.test'))).text();
  for (const html of [own, planning]) {
    assert.ok(html.includes(lf));
    assert.match(html, /Treffpunkt\?/);
    assert.ok(html.includes('Aufbau\nAbbau'));
  }

  const legacy = { status: 'interested', answers: JSON.stringify([crlf, 'Aufbau\r\nAbbau']), revision: 1 };
  await pool.query('UPDATE responses SET answers=$1 WHERE shift=1 AND person=$2', [legacy.answers, staff.id]);
  assert.equal((await visit('/interesse', cookie, values(lf, 'Aufbau\nAbbau'))).status, 303);
  assert.equal((await visit('/interesse', cookie, values(lf.replace('Tor 4', 'Tor 5'), 'Aufbau\nAbbau'))).status, 422);
  const wrongContext = await visit('/interesse', cookie, values(lf, 'Aufbau\nAbbau', 'alter Formularkontext'));
  assert.equal(wrongContext.status, 422);
  assert.match(await wrongContext.text(), /früheren Sitzung/);
  assert.deepEqual((await response()).rows, [legacy]);
});
