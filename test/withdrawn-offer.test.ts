import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHttpTest, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

test('Eigener Rückzug verlinkt weiterhin berechtigte Angebote ohne alte Antworten', async t => {
  const instance = await createHttpTest(t);
  const { pool } = instance;
  const password = 'synthetic-response-return-password';
  const mira = await seedPerson(pool, 'mira@example.test', 'Mira Nord', password);
  const leni = await seedPerson(pool, 'leni@example.test', 'Leni Süd', password);
  await pool.query(`
    INSERT INTO events (id,title,location) VALUES (10,'Stadtfest West','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at) VALUES
      (11,10,'Aufbau','2099-01-03T11:00:00.000Z','2099-01-03T13:00:00.000Z',1,8000,'[]','["Welche Aufgabe?"]','pool',NULL),
      (12,10,'Einlass','2099-01-03T15:00:00.000Z','2099-01-03T17:00:00.000Z',2,8000,'[]','[]','invite',NULL),
      (13,10,'Dispo-Freigabe','2099-01-04T15:00:00.000Z','2099-01-04T17:00:00.000Z',2,8000,'[]','[]','pool',NULL),
      (14,10,'Zurückgenommen','2099-01-05T15:00:00.000Z','2099-01-05T17:00:00.000Z',2,8000,'[]','[]','pool','2090-01-01T10:00:00.000Z'),
      (15,10,'Begonnen','2020-01-05T15:00:00.000Z','2099-01-06T17:00:00.000Z',2,8000,'[]','[]','pool',NULL)
  `);
  await pool.query('INSERT INTO invitations (shift,person) VALUES (12,$1)', [leni.id]);
  await pool.query(`
    INSERT INTO responses (shift,person,status,answers,released_by_dispo) VALUES
      (11,$1,'interested','["Frühere synthetische Antwort"]',0),(11,$2,'assigned','["Andere Antwort"]',0),
      (12,$2,'assigned','[]',0),(13,$1,'withdrawn','[]',1),(14,$1,'withdrawn','[]',0),(15,$1,'withdrawn','[]',0)
  `, [mira.id, leni.id]);
  const origin = await instance.start();
  async function visit(path: string, expected: number, cookie = '', data?: FormFields) {
    const response = await fetch(origin + path, { method: data ? 'POST' : 'GET', body: data && encodeForm(data), proxy: false,
      redirect: 'manual', headers: { Origin: origin, Cookie: cookie } });
    const html = await response.text();
    assert.equal(response.status, expected, path);
    return { html, cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  const login = async (email: string) => (await visit('/anmelden', 303, '', { email, password })).cookie!;
  const staff = await login(mira.email);
  const other = await login(leni.email);
  const replies = (html: string) => html.split('id="bewerbungen"')[1].split('</section>')[0];
  const context = profileFormContext((await visit('/', 200, staff)).html);
  await visit('/absagen', 303, staff, { shift: 11, formContext: context, revision: 1, status: 'interested' });
  const own = replies((await visit('/', 200, staff)).html);
  assert.match(own, /href="\/schichten\/11" aria-label="Schicht erneut ansehen: Stadtfest West · Aufbau"/);
  assert.doesNotMatch(own, /href="\/schichten\/(12|13|14|15)"/);
  assert.match(own, /Durch die Dispo freigegeben/);
  const full = (await visit('/schichten/11', 200, staff)).html;
  assert.match(full, /Für die Nachbesetzung vormerken/);
  assert.doesNotMatch(full, /Frühere synthetische Antwort|Andere Antwort/);
  await visit('/interesse', 303, staff, { shift: 11, formContext: profileFormContext(full), replyRevision: 1, answer: 'Neue Antwort' });
  assert.equal((await pool.query('SELECT answers FROM responses WHERE shift=11 AND person=$1', [mira.id])).rows[0].answers, '["Neue Antwort"]');
  await visit('/schichten/12', 404, staff);

  const otherContext = profileFormContext((await visit('/', 200, other)).html);
  await visit('/absagen', 303, other, { shift: 12, formContext: otherContext, revision: 1, status: 'assigned' });
  assert.match(replies((await visit('/', 200, other)).html), /href="\/schichten\/12" aria-label="Schicht erneut ansehen: Stadtfest West · Einlass"/);
  assert.doesNotMatch(replies((await visit('/', 200, staff)).html), /Schicht erneut ansehen: Stadtfest West · Einlass/);
  await pool.query(`UPDATE shifts SET requirements='[{"name":"funk","timing":"apply"}]' WHERE id=12`);
  const blocked = (await visit('/schichten/12', 200, other)).html;
  assert.match(blocked, /Vor der Bewerbung erforderlich[\s\S]+funk/);
  assert.doesNotMatch(blocked, /action="\/interesse"/);
});
