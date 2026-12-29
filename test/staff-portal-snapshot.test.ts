import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Query } from '../src/server/db';
import { staffHome } from '../src/views/staff';
import { createTestDatabase, seedPerson } from './runtime';

test('Ein konkurrierendes Interesse lässt die Schicht im Personalportal sichtbar', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const person = await seedPerson(pool, 'mira@example.test', 'Mira Nord', 'synthetic-portal-password');
  await pool.query("INSERT INTO events (id,title,location) VALUES (10,'Stadtfest','Musterhalle')");
  await pool.query(`INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    VALUES (11,10,'Funkdienst','2099-01-03T11:00:00.000Z','2099-01-03T13:00:00.000Z',1,8000,'[]','[]','pool')`);

  const reader = await pool.connect();
  const writer = await pool.connect();
  const committed = Promise.withResolvers<void>();
  let shiftRead = false;
  const query = async (sql: string, values: unknown[] = []) => {
    if (!shiftRead && sql.includes('FROM selected_shifts s JOIN events')) {
      shiftRead = true;
      const result = await reader.query(sql, values);
      try {
        await writer.query("INSERT INTO responses (shift,person,status,answers) VALUES (11,$1,'interested','[]')", [person.id]);
        committed.resolve();
      } catch (error) {
        committed.reject(error);
        throw error;
      }
      return result;
    }
    if (sql === 'SELECT * FROM responses WHERE person=$1') await committed.promise;
    return pool.query(sql, values);
  };
  const time = new Date('2099-01-01T10:00:00.000Z');
  const user = { ...person, status: 'active' as const };
  const options = { formContext: 'synthetic-portal-context' };
  const portal = (db: Query) => staffHome(db, user, 'Europe/Berlin', options, time);
  let interrupted: string;
  try {
    interrupted = await portal({ query: query as Query['query'] });
  } finally {
    writer.release();
    reader.release();
  }
  assert.ok(shiftRead);
  assert.match(section(interrupted, 'schichten'), /Funkdienst/);
  assert.doesNotMatch(section(interrupted, 'bewerbungen'), /Funkdienst/);

  const refreshed = await portal(pool);
  assert.doesNotMatch(section(refreshed, 'schichten'), /Funkdienst/);
  assert.match(section(refreshed, 'bewerbungen'), /Funkdienst[\s\S]*?Interesse zurückziehen/);
});

function section(html: string, id: 'schichten' | 'bewerbungen') {
  const match = html.split(`<section id="${id}">`)[1]?.split('</section>')[0];
  assert.ok(match);
  return match;
}
