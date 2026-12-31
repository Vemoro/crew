import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Query } from '../src/server/db';
import { adminHome } from '../src/views/admin';
import { createTestDatabase, seedPerson } from './runtime';

test('Dispo lädt Nachweisdetails nur für das geöffnete Profil', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const password = 'synthetic-profile-details';
  const admin = await seedPerson(pool, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
  const mira = await seedPerson(pool, 'mira@example.test', 'Mira Beispiel', password);
  const other = await seedPerson(pool, 'andere@example.test', 'Mira Beispiel', password);
  await pool.query("INSERT INTO qualifications(id,person,name,verified) VALUES (10,$1,'funk',1),(11,$2,'funk',1)", [mira.id,other.id]);
  await pool.query(`INSERT INTO qualification_requests(person,name,note,state) VALUES
    ($1,'funk','Synthetische Aufgabe Alpha','submitted'),($2,'funk','Synthetische Aufgabe Beta','submitted')`, [mira.id,other.id]);
  const query = (async (statement: string, values?: unknown[]) => {
    const result = await pool.query(statement, values);
    for (const row of result.rows) {
      if (row.proofs) projected.push(row.id);
    }
    if (statement.includes('ARRAY(SELECT to_json(q)') && !statement.includes("FROM people WHERE role='staff'")) detailQueries.push(values);
    return result;
  }) as Query['query'];
  const projected: number[] = [];
  const detailQueries: unknown[] = [];
  const read = (openPerson?: number, queryParams?: URLSearchParams) =>
    adminHome({query},admin,'Europe/Berlin','synthetic-context','synthetic-secret',undefined,openPerson,queryParams);

  const list = await read();
  assert.match(list, /Mira Beispiel \(mira@example\.test\)/);
  assert.match(list, /Mira Beispiel \(andere@example\.test\)/);
  assert.doesNotMatch(list, /Synthetische Aufgabe Alpha|Synthetische Aufgabe Beta/);
  assert.deepEqual(detailQueries, []);
  assert.deepEqual(projected, []);

  const filters = new URLSearchParams({status:'active',qualifikation:'funk',nachweisstatus:'in-pruefung'});
  const filtered = await read(undefined, filters);
  assert.doesNotMatch(filtered, /Synthetische Aufgabe Alpha|Synthetische Aufgabe Beta/);
  assert.deepEqual(projected, []);
  const selected = await read(mira.id, filters);
  assert.match(selected, /Synthetische Aufgabe Alpha/);
  assert.doesNotMatch(selected, /Synthetische Aufgabe Beta/);
  assert.deepEqual(projected, [mira.id]);
});
