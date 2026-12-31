import assert from 'node:assert/strict';
import { test } from 'node:test';
import { staffHome } from '../src/views/staff';
import { createTestDatabase, seedPerson } from './runtime';

test('Detail- und Kalenderlinks nennen den Zeitraum und unterscheiden identische Einteilungen', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const own = await seedPerson(pool, 'mira@example.test', 'Mira Beispiel', 'synthetic-assignment-links');
  const foreign = await seedPerson(pool, 'kim@example.test', 'Kim Beispiel', 'synthetic-assignment-links');
  const readAt = new Date('2099-06-15T20:00:00Z');
  await pool.query(`INSERT INTO events(id,title,location) VALUES (10,'Stadtfest','Musterhalle'),(20,'Stadtfest','Nordplatz');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at) VALUES
      (11,10,'Aufbau','2099-06-15T21:00:00Z','2099-06-16T00:00:00Z',1,8000,'[]','[]','pool',NULL),
      (12,20,'Aufbau','2099-06-15T21:00:00Z','2099-06-16T00:00:00Z',1,6000,'[]','[]','pool',NULL),
      (13,10,'Aufbau','2099-06-15T21:00:00Z','2099-06-16T01:00:00Z',1,5000,'[]','[]','pool',NULL),
      (14,10,'Aufbau','2099-06-15T20:00:00Z','2099-06-16T00:00:00Z',1,5000,'[]','[]','invite',NULL),
      (15,10,'Fremd','2099-06-16T10:00:00Z','2099-06-16T12:00:00Z',1,5000,'[]','[]','invite',NULL),
      (16,10,'Vergangen','2099-06-15T18:00:00Z','2099-06-15T20:00:00Z',1,5000,'[]','[]','pool',NULL),
      (17,10,'Zurückgenommen','2099-06-16T10:00:00Z','2099-06-16T12:00:00Z',1,5000,'[]','[]','pool','2099-06-15T19:00:00Z'),
      (18,10,'Aufbau','2099-06-18T21:00:00Z','2099-06-19T00:00:00Z',1,5000,'[]','[]','pool',NULL)`);
  await pool.query('INSERT INTO invitations(shift,person) VALUES(14,$1)', [own.id]);
  await pool.query(`INSERT INTO responses (shift,person,status,answers) VALUES
    (11,$1,'assigned','[]'),(12,$1,'assigned','[]'),(13,$1,'assigned','[]'),(14,$1,'assigned','[]'),
    (15,$2,'assigned','[]'),(16,$1,'assigned','[]'),(17,$1,'assigned','[]'),(18,$1,'assigned','[]')`, [own.id,foreign.id]);
  const html = await staffHome(pool, { ...own, status: 'active' }, 'Europe/Berlin', { formContext: 'synthetic-assignments-context' }, readAt);
  const assignments = html.split('id="einteilungen"')[1]?.split('</section>')[0] ?? '';
  const period = 'Stadtfest · Aufbau · 15.06.2099, 23:00 bis 16.06.2099, 02:00';

  for (const id of [11,12]) {
    assert.ok(assignments.includes(`<p class="muted">Schicht #${id}</p>`));
    assertLink(assignments, `/schichten/${id}`, 'Schicht ansehen', `${period} · Schicht #${id}`);
    assertLink(assignments, `/schichten/${id}/kalender.ics`, 'Kalenderdatei herunterladen', `${period} · Schicht #${id}`);
  }
  const distinct = [[13,period.replace('02:00','03:00')], [14,period.replace('23:00','22:00')],
    [18,'Stadtfest · Aufbau · 18.06.2099, 23:00 bis 19.06.2099, 02:00']] as const;
  for (const [id,label] of distinct) {
    assert.ok(!assignments.includes(`<p class="muted">Schicht #${id}</p>`));
    assertLink(assignments, `/schichten/${id}`, 'Schicht ansehen', label);
    assertLink(assignments, `/schichten/${id}/kalender.ics`, 'Kalenderdatei herunterladen', label);
  }
  assert.match(assignments, />Läuft</);
  assert.doesNotMatch(html, /\/schichten\/(15|16|17)\/kalender\.ics/);
  assert.doesNotMatch(assignments, /\/schichten\/(15|16|17)/);
});

function assertLink(html: string, href: string, text: string, context: string) {
  assert.ok(html.includes(`<a href="${href}" aria-label="${text}: ${context}">${text}</a>`), href);
}
