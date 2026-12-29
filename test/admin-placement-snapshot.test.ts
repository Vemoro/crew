import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeTransaction, type Query } from '../src/server/db';
import { assign } from '../src/server/planning';
import { adminHome } from '../src/views/admin';
import { createTestDatabase, seedPerson } from './runtime';

test('Dispo zeigt Bestätigungen und Belegung einer Schicht am selben Lesestand', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const admin = await seedPerson(pool, 'dispo@example.test', 'Dispo Beispiel', 'synthetic-dispo-password', 'admin');
  const mira = await seedPerson(pool, 'mira@example.test', 'Mira Nord', 'synthetic-mira-password');
  const lena = await seedPerson(pool, 'lena@example.test', 'Lena West', 'synthetic-lena-password');
  await pool.query("INSERT INTO events (id,title,location) VALUES (10,'Stadtfest','Musterhalle')");
  await pool.query(`INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility,anonymous_assigned)
    VALUES (11,10,'Funkdienst','2099-01-03T11:00:00.000Z','2099-01-03T13:00:00.000Z',1,8000,'[]','[]','pool',0),
      (12,10,'Aufbau','2099-01-02T11:00:00.000Z','2099-01-02T13:00:00.000Z',1,8000,'[]','[]','pool',1)`);
  await pool.query(`INSERT INTO responses (shift,person,status,answers) VALUES
    (11,$1,'interested','[]'),(11,$2,'interested','[]'),(12,$2,'interested','[]')`, [mira.id,lena.id]);
  const timezone = 'Europe/Berlin';
  const page = (db: Query) => adminHome(db, admin, timezone, 'synthetic-form-context', 'synthetic-shift-secret');
  let shiftRead = false;
  const query = async (sql: string, values: unknown[] = []) => {
    const result = await pool.query(sql, values);
    if (!shiftRead && sql.includes('FROM selected_shifts s JOIN events')) {
      shiftRead = true;
      await writeTransaction(pool, db => assign(db, 11, mira.id, 1, timezone, 1));
    }
    return result;
  };

  const free = shiftCard(await page(pool), 11);
  assert.match(free, /0 von 1 Plätzen besetzt/);
  assert.match(free, /Besetzung bestätigen: Lena West/);
  const racing = shiftCard(await page({ query: query as Query['query'] }), 11);
  assert.ok(shiftRead);
  if (racing.includes('Eingeteilt')) {
    assert.match(racing, /1 von 1 Plätzen besetzt/);
    assert.doesNotMatch(racing, /Besetzung bestätigen: Lena West/);
  } else {
    assert.match(racing, /0 von 1 Plätzen besetzt/);
    assert.match(racing, /Besetzung bestätigen: Lena West/);
  }

  const refreshed = await page(pool);
  assert.match(shiftCard(refreshed, 11), /1 von 1 Plätzen besetzt[\s\S]*Eingeteilt/);
  assert.match(shiftCard(refreshed, 12), /1 von 1 Plätzen besetzt/);
  assert.doesNotMatch(shiftCard(refreshed, 12), /Besetzung bestätigen: Lena West/);
  await assert.rejects(writeTransaction(pool, db => assign(db, 11, lena.id, 1, timezone, 2)), /Alle Plätze sind bereits besetzt/);
});

function shiftCard(html: string, id: number) {
  const card = html.split(`id="shift-${id}"`)[1]?.split(/id="shift-\d+"|<\/article>/)[0];
  assert.ok(card);
  return card;
}
