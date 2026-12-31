import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reviewAdvertisementApproval, saveAdvertisementApproval } from '../src/server/advertisement-approvals';
import { saveAdvertisementDraft } from '../src/server/advertisement-drafts';
import { showAdvertisement } from '../src/server/advertisement-routes';
import { writeTransaction, type Query } from '../src/server/db';
import { createTestDatabase, seedPerson } from './runtime';

const timezone = 'Europe/Berlin';
const context = 'synthetic-current-session-context';
const secret = 'synthetic-review-secret';

function formData(fields: Record<string, string>) {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return form;
}

test('Entwurf und Freigaben gehören bei konkurrierender Änderung zum selben Datenstand', async t => {
  const database = await createTestDatabase();
  t.after(() => database.close());
  const pool = database.pool;
  const user = await seedPerson(pool, 'dispo@example.test', 'Dispo Beispiel', 'synthetic-review-password', 'admin');
  await pool.query(`INSERT INTO events(id,title,location,instructions,reference) VALUES (10,'Einsatz','Ort','','');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    VALUES (11,10,'Schicht','2099-01-03T11:00:00.000Z','2099-01-03T13:00:00.000Z',2,8000,'[]','[]','pool')`);

  async function draft(title: string, revision: string) {
    const form = formData({ title, revision, work: 'Aufgabe', location: 'Ort', compensation: '18 EUR' });
    await writeTransaction(pool, db => saveAdvertisementDraft(db, 11, form));
  }

  async function approve(channel: string) {
    const form = formData({ channel });
    const preview = await writeTransaction(pool, db => reviewAdvertisementApproval(db, 11, timezone, context, secret, form));
    form.set('approvalProof', preview.proof);
    await writeTransaction(pool, db => saveAdvertisementApproval(db, 11, timezone, context, secret, form));
  }

  await draft('Alte Anzeige', '0');
  await approve('Alter Kanal');
  const read = Promise.withResolvers<void>();
  const proceed = Promise.withResolvers<void>();
  const delayed: Query = { query: (async (statement: string, params: unknown[]) => {
    const result = await pool.query(statement, params);
    if (statement.includes('AS shift_title')) {
      read.resolve();
      await proceed.promise;
    }
    return result;
  }) as Query['query'] };

  const page = showAdvertisement(delayed, user, '/dispo/anzeigenentwurf/11', timezone, context);
  try {
    await read.promise;
    await draft('Neue Anzeige', '1');
    await approve('Neuer Kanal');
  } finally {
    proceed.resolve();
  }
  const html = await page;
  assert.ok(html);
  assert.match(html, /<h3>Alte Anzeige<\/h3>/);
  assert.match(html, /<summary>Alter Kanal[^<]*Letzte Freigabe<\/summary>/);
  assert.doesNotMatch(html, /Neuer Kanal/);
  const refreshed = await showAdvertisement(pool, user, '/dispo/anzeigenentwurf/11', timezone, context);
  assert.ok(refreshed);
  assert.match(refreshed, /<h3>Neue Anzeige<\/h3>/);
  assert.match(refreshed, /<summary>Neuer Kanal[^<]*Letzte Freigabe<\/summary>/);
  assert.match(refreshed, /<summary>Alter Kanal[^<]*Überholt<\/summary>/);
});
