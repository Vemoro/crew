import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPool } from '../src/server/db';
import { createCrewHandler } from '../src/server/request';
import { webConfig } from '../src/server/web-config';
import { createTestDatabase, seedPerson, waitForTestPoolClosure } from './runtime';

test('Bereitschaft verlangt den wirksamen Nachforderungsstatus in der tatsächlich verwendeten Relation', async t => {
  const { pool, url, close } = await createTestDatabase();
  const readOnlyUrl = new URL(url);
  readOnlyUrl.searchParams.set('options', '-c role=pg_read_all_data -c default_transaction_read_only=on -c search_path=restore_probe,public');
  const readOnly = createPool(readOnlyUrl.href);
  const closeReadOnly = waitForTestPoolClosure(readOnly);
  t.after(async () => { try { await closeReadOnly(); } finally { await close(); } });
  const origin = 'http://127.0.0.1:8080';
  const secret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = 'synthetic-request-readiness-secret';
  const handle = createCrewHandler(readOnly, readOnly, webConfig({ CREW_ORIGIN: origin }));
  if (secret === undefined) delete process.env.CREW_AUTH_SECRET;
  else process.env.CREW_AUTH_SECRET = secret;

  const person = await seedPerson(pool, 'mira@example.test', 'Mira Beispiel', 'synthetic-request-readiness-password');
  await pool.query("INSERT INTO qualification_requests(person,name,note,state) VALUES ($1,'funk','Synthetische Aufgabe','submitted')", [person.id]);
  const database = (await pool.query("SELECT current_setting('server_version_num')::int AS version")).rows[0];
  const snapshot = async () => ({
    data: (await pool.query('SELECT * FROM public.qualification_requests ORDER BY person,name')).rows,
    history: (await pool.query('SELECT version FROM crew_schema ORDER BY version')).rows,
  });
  const messages = { 200: 'OK', 500: 'Die Anfrage konnte nicht abgeschlossen werden.',
    503: 'Crew benötigt die aktuelle Datenbankmigration.' };
  async function ready(status: keyof typeof messages) {
    const before = await snapshot();
    for (const method of ['GET', 'HEAD']) {
      const result = await handle(new Request(origin + '/ready', { method }));
      assert.equal(result.status, status);
      assert.equal(await result.text(), method === 'HEAD' ? '' : messages[status]);
    }
    assert.deepEqual(await snapshot(), before);
  }

  const old = "CHECK (state IN ('open','submitted','done','withdrawn'))";
  const current = "CHECK (state IN ('open','submitted','replacement_required','done','withdrawn'))";
  const tooWide = "CHECK (state IN ('open','submitted','replacement_required','done','withdrawn','unknown'))";
  const add = (definition: string) => pool.query('ALTER TABLE qualification_requests ADD CONSTRAINT restored_state ' + definition);
  const drop = () => pool.query('ALTER TABLE qualification_requests DROP CONSTRAINT restored_state');

  await ready(200);
  await pool.query('ALTER TABLE qualification_requests RENAME CONSTRAINT qualification_requests_state_check TO restored_state');
  await ready(200);
  await pool.query(`ALTER TABLE qualification_requests ADD CONSTRAINT old_state ${old}`);
  await ready(500);
  await pool.query('ALTER TABLE qualification_requests DROP CONSTRAINT old_state');
  await pool.query(`ALTER TABLE qualification_requests ADD CONSTRAINT whole_row_state
    CHECK ((to_jsonb(qualification_requests)->>'state') <> 'replacement_required')`);
  await ready(500);
  await pool.query('ALTER TABLE qualification_requests DROP CONSTRAINT whole_row_state');
  await pool.query('ALTER TABLE qualification_requests ADD CONSTRAINT blocks_writes CHECK (false) NOT VALID');
  await ready(500);
  await pool.query('ALTER TABLE qualification_requests DROP CONSTRAINT blocks_writes');

  if (database.version >= 180000) {
    await pool.query(`ALTER TABLE qualification_requests ADD CONSTRAINT ineffective_old_state ${old} NOT ENFORCED`);
    await ready(200);
    await pool.query('ALTER TABLE qualification_requests DROP CONSTRAINT ineffective_old_state');
    await pool.query(`CREATE COLLATION insensitive (provider=icu, locale='und-u-ks-level2', deterministic=false);
      ALTER TABLE qualification_requests ALTER COLUMN state TYPE text COLLATE insensitive`);
    await ready(500);
    await pool.query('ALTER TABLE qualification_requests ALTER COLUMN state TYPE text COLLATE pg_catalog."default"');
    await ready(200);
    await pool.query(`ALTER TABLE qualification_requests ALTER COLUMN state DROP NOT NULL;
      INSERT INTO qualification_requests(person,name,note,state) SELECT person,'null-alt','Synthetischer Altwert',NULL
        FROM qualification_requests WHERE name='funk';
      ALTER TABLE qualification_requests ADD CONSTRAINT invalid_state_not_null NOT NULL state NOT VALID`);
    await ready(500);
    await pool.query(`DELETE FROM qualification_requests WHERE name='null-alt';
      ALTER TABLE qualification_requests VALIDATE CONSTRAINT invalid_state_not_null`);
    await ready(200);
  }

  await drop();
  await ready(500);
  for (const definition of [old, tooWide, current + ' NOT VALID', ...(database.version >= 180000 ? [current + ' NOT ENFORCED'] : [])]) {
    await add(definition);
    await ready(500);
    await drop();
  }
  await add("CHECK (state IN ('withdrawn','open','done','replacement_required','submitted'))");
  await ready(200);
  await drop();
  await add(current);
  await pool.query(`CREATE SCHEMA restore_probe;
    CREATE TABLE restore_probe.qualification_requests (LIKE public.qualification_requests INCLUDING CONSTRAINTS);
    ALTER TABLE restore_probe.qualification_requests DROP CONSTRAINT restored_state;
    ALTER TABLE restore_probe.qualification_requests ADD CONSTRAINT stale_state ${old}`);
  await ready(500);
  await pool.query('DROP TABLE restore_probe.qualification_requests');
  await ready(200);

  await drop();
  await add(old);
  await pool.query('ALTER TABLE shifts DROP COLUMN predecessor; DROP TABLE placement_decisions; DROP TABLE IF EXISTS actual_shift_times; ALTER TABLE shifts DROP COLUMN IF EXISTS locked_event_title; ALTER TABLE qualification_requests DROP COLUMN IF EXISTS pdf_required; DROP TABLE IF EXISTS unavailable_days; ALTER TABLE people DROP COLUMN IF EXISTS unavailable_revision; DROP TABLE public_advertisements; DROP TABLE advertisement_portals; DROP TABLE advertisement_approvals; DROP TABLE advertisement_drafts; ALTER TABLE shifts DROP COLUMN IF EXISTS calendar_uid, DROP COLUMN IF EXISTS calendar_updated_at; DELETE FROM crew_schema WHERE version>=10');
  await ready(503);
});
