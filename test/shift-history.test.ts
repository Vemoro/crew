import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Query } from '../src/server/db';
import { adminHome } from '../src/views/admin';
import { createTestDatabase, seedPerson } from './runtime';

test('Frühere und zurückgenommene Schichten liegen am zugehörigen Einsatz im Verlauf', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const admin = await seedPerson(pool, 'dispo@example.test', 'Dispo', 'synthetic-shift-history', 'admin');
  const staff = await seedPerson(pool, 'mira@example.test', 'Mira Nord', 'synthetic-shift-history');
  await pool.query(`INSERT INTO events (id,title,location) VALUES (10,'Stadtfest','Musterhalle'),(20,'Markt','Marktplatz');
    INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at) VALUES
    (11,10,'Vorbereitung','2030-01-03T09:00:00.000Z','2030-01-03T11:00:00.000Z',2,8000,'[]','["Tor?"]','pool',NULL),
    (12,10,'Einlass','2030-01-03T10:00:00.000Z','2030-01-03T12:00:00.000Z',2,6000,'[]','[]','pool',NULL),
    (13,10,'Abbau','2030-01-03T12:00:00.000Z','2030-01-03T13:00:00.000Z',2,4000,'[]','[]','pool',NULL),
    (14,10,'Zurückgenommen','2030-01-04T11:00:00.000Z','2030-01-04T13:00:00.000Z',2,8000,'[]','[]','invite','2029-01-03T11:00:00.000Z'),
    (21,20,'Alte Ausgabe','2030-01-03T09:00:00.000Z','2030-01-03T11:00:00.000Z',2,2500,'[]','[]','pool',NULL)`);
  await pool.query(`INSERT INTO responses (shift,person,status,answers) VALUES (11,$1,'assigned','["Tor 4"]')`, [staff.id]);
  {
    const query = ((sql: string, values?: unknown[]) => sql === 'SELECT clock_timestamp() AS time'
      ? pool.query('SELECT $1::timestamptz AS time', ['2030-01-03T11:00:00.000Z'])
      : pool.query(sql, values)) as Query['query'];
    const timezone = 'Europe/Berlin';
    const view = await adminHome({query}, admin, timezone, 'synthetic-context', 'synthetic-secret');
    const archive = /<details data-shift-history="true"><summary>Frühere und zurückgenommene Schichten<\/summary>(.*?)<\/details>/gs;
    const contents = [...view.matchAll(archive)].map(match => match[1]);
    assert.equal(contents.length, 2);
    assert.match(contents[1], /id="shift-11".*80,00\s€.*Mira Nord.*Tor 4.*id="shift-14"/s);
    assert.doesNotMatch(contents[1], /id="shift-1[23]"|id="shift-21"/);
    assert.match(contents[0], /id="shift-21"/);
    const failed = await adminHome({query}, admin, timezone, 'synthetic-context', 'synthetic-secret', { shift: 14, message: 'Aktueller Stand' });
    assert.match(failed, /href="#shift-14">Zur Schicht mit der Fehlermeldung/);
    assert.match(failed, /<details data-shift-history="true" open=""><summary>Frühere und zurückgenommene Schichten<\/summary>.*id="shift-14".*role="alert">Aktueller Stand/s);
  }
});
