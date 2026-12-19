import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPool, writeTransaction } from '../src/server/db';
import { inviteToShift } from '../src/server/planning';
import { createCrewHandler } from '../src/server/request';
import { webConfig } from '../src/server/web-config';
import { createTestDatabase, seedPerson } from './runtime';

test('Bereitschaft verlangt eine wirksame eindeutige Einladungszuordnung in PostgreSQL', async t => {
  const { pool, url, close } = await createTestDatabase();
  const readOnlyUrl = new URL(url);
  readOnlyUrl.searchParams.set('options', '-c default_transaction_read_only=on');
  const readOnly = createPool(readOnlyUrl.href);
  t.after(async () => { try { await readOnly.end(); } finally { await close(); } });
  const origin = 'http://127.0.0.1:8080';
  const secret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = 'synthetic-readiness-invitations-secret';
  const handle = createCrewHandler(readOnly, readOnly, webConfig({ CREW_ORIGIN: origin }));
  if (secret === undefined) delete process.env.CREW_AUTH_SECRET;
  else process.env.CREW_AUTH_SECRET = secret;
  const person = await seedPerson(pool, 'mira@example.test', 'Mira Muster', 'synthetic-invitation-readiness-password');
  await pool.query(`INSERT INTO events(id,title,location) VALUES (10,'Aufbau','Halle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    VALUES (11,10,'Aufbau','2099-01-03T11:00:00.000Z','2099-01-03T12:00:00.000Z',2,8000,'[]','[]','invite');`);
  const invite = () => writeTransaction(pool, db => inviteToShift(db, 11, person.id, 1));
  const snapshot = async () => ({
    schema: (await pool.query('SELECT version FROM crew_schema ORDER BY version')).rows,
    invitations: (await pool.query<{ shift: number; person: number; attempt: string }>(
      'SELECT shift,person,attempt FROM invitations')).rows,
    shifts: (await pool.query('SELECT placement_revision FROM shifts')).rows,
  });
  await invite();
  const saved = await snapshot();
  assert.equal(saved.invitations.length, 1);
  assert.equal(saved.invitations[0].shift, 11);
  assert.equal(saved.invitations[0].person, person.id);
  assert.match(saved.invitations[0].attempt, /^[a-f0-9-]{36}$/);
  assert.deepEqual(saved.shifts, [{ placement_revision: 2 }]);
  await invite();
  assert.deepEqual(await snapshot(), saved);
  async function ready(status: number) {
    for (const method of ['GET', 'HEAD']) {
      const response = await handle(new Request(origin + '/ready', { method }));
      assert.equal(response.status, status);
      const body = await response.text();
      if (method === 'HEAD') assert.equal(body, '');
      else if (status === 200) assert.equal(body, 'OK');
      else assert.doesNotMatch(body, /pg_index|indisunique|invitations_pkey|postgresql:\/\//i);
    }
    assert.deepEqual(await snapshot(), saved);
  }
  await ready(200);
  await pool.query('ALTER TABLE invitations DROP CONSTRAINT invitations_pkey');
  await ready(500);
  await pool.query('CREATE INDEX invitations_pair ON invitations(shift,person)');
  await ready(500);
  await pool.query('DROP INDEX invitations_pair; CREATE UNIQUE INDEX invitations_pair ON invitations(shift,person) WHERE shift>20');
  await ready(500);
  await pool.query(`DROP INDEX invitations_pair;
    ALTER TABLE invitations ADD CONSTRAINT invitations_pair UNIQUE (shift,person) DEFERRABLE INITIALLY DEFERRED`);
  await ready(500);
  await pool.query(`ALTER TABLE invitations DROP CONSTRAINT invitations_pair;
    CREATE UNIQUE INDEX invitations_pair ON invitations(person,shift)`);
  await ready(200);
  await invite();
  assert.deepEqual(await snapshot(), saved);
});
