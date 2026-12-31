import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPool, writeTransaction } from '../src/server/db';
import { respond } from '../src/server/planning';
import { createCrewHandler } from '../src/server/request';
import { webConfig } from '../src/server/web-config';
import { createTestDatabase, seedPerson } from './runtime';

test('Bereitschaft verlangt einen wirksamen PostgreSQL-Konfliktschlüssel für Rückmeldungen', async t => {
  const { pool, url, close } = await createTestDatabase();
  const readOnlyUrl = new URL(url);
  readOnlyUrl.searchParams.set('options', '-c default_transaction_read_only=on');
  const readOnly = createPool(readOnlyUrl.href);
  t.after(async () => { try { await readOnly.end(); } finally { await close(); } });
  const origin = 'http://127.0.0.1:8080';
  const secret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = 'synthetic-response-readiness-secret';
  const handle = createCrewHandler(readOnly, readOnly, webConfig({ CREW_ORIGIN: origin }));
  if (secret === undefined) delete process.env.CREW_AUTH_SECRET;
  else process.env.CREW_AUTH_SECRET = secret;
  const person = await seedPerson(pool, 'mira@example.test', 'Mira Muster', 'synthetic-response-readiness-password');
  await pool.query(`INSERT INTO events(id,title,location) VALUES (10,'Aufbau','Halle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    VALUES (11,10,'Aufbau','2099-01-03T11:00:00.000Z','2099-01-03T12:00:00.000Z',2,8000,'[]','[]','pool');`);
  const apply = () => writeTransaction(pool, db => respond(db, 11, person.id, 0, [], 'Europe/Berlin', null));
  const snapshot = async () => ({
    schema: (await pool.query('SELECT version FROM crew_schema ORDER BY version')).rows,
    responses: (await pool.query('SELECT * FROM responses ORDER BY shift,person')).rows,
  });

  async function ready(status: number) {
    const before = await snapshot();
    for (const method of ['GET', 'HEAD']) {
      const response = await handle(new Request(origin + '/ready', { method }));
      assert.equal(response.status, status);
      const body = await response.text();
      if (method === 'HEAD') assert.equal(body, '');
      else if (status === 200) assert.equal(body, 'OK');
      else if (status === 500) assert.equal(body, 'Die Anfrage konnte nicht abgeschlossen werden.');
    }
    assert.deepEqual(await snapshot(), before);
  }

  await ready(200);
  await pool.query('ALTER TABLE actual_shift_times DROP CONSTRAINT actual_shift_times_shift_person_fkey; ALTER TABLE responses DROP CONSTRAINT responses_pkey');
  await ready(500);
  await assert.rejects(apply, { code: '42P10' });
  await pool.query("CREATE UNIQUE INDEX response_partial ON responses(shift,person) WHERE status='assigned'");
  await ready(500);
  await assert.rejects(apply, { code: '42P10' });
  await pool.query('ALTER TABLE responses ADD CONSTRAINT response_deferred UNIQUE(shift,person) DEFERRABLE');
  await ready(500);
  await pool.query('CREATE UNIQUE INDEX response_immediate ON responses(person,shift)');
  await ready(500);
  await assert.rejects(apply, { code: '55000' });
  await pool.query('ALTER TABLE responses DROP CONSTRAINT response_deferred');
  await ready(200);
  await apply();
  assert.equal((await snapshot()).responses[0].status, 'interested');

  await pool.query(`DROP INDEX response_immediate;
    CREATE UNIQUE INDEX response_repeated_key ON responses(shift,person,shift) INCLUDE (status);
    DELETE FROM responses WHERE shift=11`);
  await ready(200);
  await apply();
  assert.equal((await snapshot()).responses[0].status, 'interested');

  await pool.query(`DROP TABLE event_desk_projects;
    ALTER TABLE responses DROP COLUMN withdrawn_from;
    ALTER TABLE shifts DROP COLUMN predecessor;
    DROP TABLE placement_decisions;
    DROP TABLE IF EXISTS actual_shift_times; ALTER TABLE shifts DROP COLUMN IF EXISTS locked_event_title; ALTER TABLE qualification_requests DROP COLUMN IF EXISTS pdf_required; DROP TABLE IF EXISTS unavailable_days; ALTER TABLE people DROP COLUMN IF EXISTS unavailable_revision; DROP TABLE public_advertisements; DROP TABLE advertisement_portals; DROP TABLE advertisement_approvals; DROP TABLE advertisement_drafts; ALTER TABLE shifts DROP COLUMN IF EXISTS calendar_uid, DROP COLUMN IF EXISTS calendar_updated_at; DELETE FROM crew_schema WHERE version>=8`);
  await ready(503);
});
