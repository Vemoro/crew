import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createPool } from '../src/server/db';
import { createCrewHandler } from '../src/server/request';
import { migrate } from '../src/server/schema';
import { webConfig } from '../src/server/web-config';
import { createTestDatabase } from './runtime';

test('Readiness unterscheidet leere, migrationsbedürftige und fehlerhafte PostgreSQL-Bestände', async t => {
  const { pool, url, close } = await createTestDatabase({ initialize:false });
  t.after(close);
  const origin = 'http://localhost:8080';
  const config = webConfig({ CREW_ORIGIN:origin });
  const secret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = 'synthetic-readiness-empty-secret';
  t.after(() => {
    if (secret === undefined) delete process.env.CREW_AUTH_SECRET;
    else process.env.CREW_AUTH_SECRET = secret;
  });
  const handle = createCrewHandler(pool,pool,config);
  async function check(handler: typeof handle, status: number) {
    const get = await handler(new Request(origin + '/ready'));
    const head = await handler(new Request(origin + '/ready',{method:'HEAD'}));
    assert.equal(get.status,status);
    assert.equal(head.status,status);
    const body = await get.text();
    if (status === 503) assert.match(body,/aktuelle Datenbankmigration/);
    if (status === 500) {
      assert.match(body,/Die Anfrage konnte nicht abgeschlossen werden/);
      assert.doesNotMatch(body,/crew_schema|42501|draft_request|postgresql:|permission denied/i);
    } else {
      assert.equal(await head.text(),'');
    }
  }
  const tables = `SELECT tablename FROM pg_tables WHERE schemaname=current_schema() ORDER BY tablename`;
  assert.deepEqual((await pool.query(tables)).rows,[]);
  await check(handle,503);
  assert.deepEqual((await pool.query(tables)).rows,[]);
  await pool.query('CREATE TABLE tester_note (message text)');
  await check(handle,503);
  assert.deepEqual((await pool.query(tables)).rows,[{tablename:'tester_note'}]);
  await pool.query('CREATE TABLE auth_sessions (synthetic integer)');
  await check(handle,500);
  await pool.query('DROP TABLE auth_sessions');
  await pool.query('CREATE VIEW auth_users AS SELECT 1 AS id');
  await check(handle,500);
  await pool.query('DROP VIEW auth_users');
  await pool.query('CREATE INDEX responses_person_status ON tester_note(message)');
  await check(handle,500);
  await pool.query('DROP INDEX responses_person_status');
  await pool.query(`CREATE TABLE invitations (shift integer NOT NULL, person integer NOT NULL,
    attempt uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(), PRIMARY KEY (shift,person));
    INSERT INTO invitations (shift,person) VALUES (10,20);
    ALTER TABLE invitations RENAME TO tester_invitation_remainder`);
  await check(handle,500);
  await pool.query('ALTER TABLE tester_invitation_remainder DROP CONSTRAINT invitations_pkey');
  await check(handle,500);
  await pool.query('DROP TABLE tester_invitation_remainder');
  await check(handle,503);
  await pool.query(`CREATE TABLE event_desk_projects (event integer PRIMARY KEY, origin text NOT NULL, project uuid NOT NULL);
    ALTER TABLE event_desk_projects RENAME TO tester_desk_remainder`);
  await check(handle,500);
  await pool.query('DROP TABLE tester_desk_remainder');
  await check(handle,503);

  await migrate(pool);
  await check(handle,200);
  await pool.query('ALTER TABLE crew_schema RENAME TO renamed_history');
  await check(handle,500);
  await pool.query('ALTER TABLE renamed_history RENAME TO crew_schema');
  await pool.query('ALTER TABLE shifts DROP COLUMN draft_request');
  await check(handle,500);
  await pool.query(`DROP TABLE event_desk_projects;
    ALTER TABLE invitations DROP COLUMN attempt, DROP COLUMN declined_at;
    ALTER TABLE responses DROP COLUMN withdrawn_from;
    ALTER TABLE shifts DROP COLUMN predecessor;
    DROP TABLE placement_decisions;
    DROP TABLE IF EXISTS actual_shift_times; ALTER TABLE shifts DROP COLUMN IF EXISTS locked_event_title; ALTER TABLE qualification_requests DROP COLUMN IF EXISTS pdf_required; DROP TABLE IF EXISTS unavailable_days; ALTER TABLE people DROP COLUMN IF EXISTS unavailable_revision; DROP TABLE public_advertisements; DROP TABLE advertisement_portals; DROP TABLE advertisement_approvals; DROP TABLE advertisement_drafts; ALTER TABLE shifts DROP COLUMN IF EXISTS calendar_uid, DROP COLUMN IF EXISTS calendar_updated_at; DELETE FROM crew_schema WHERE version>=5`);
  await check(handle,503);
  await migrate(pool);
  await check(handle,200);

  await pool.query('CREATE SCHEMA crew_synthetic_empty');
  const separateUrl = new URL(url);
  separateUrl.searchParams.set('options','-c search_path=crew_synthetic_empty');
  const separate = createPool(separateUrl.toString());
  try {
    await check(createCrewHandler(separate,separate,config),503);
    assert.deepEqual((await separate.query(tables)).rows,[]);
  } finally {
    await separate.end();
  }

  const role = `ready_${randomUUID().replaceAll('-','')}`;
  const password = 'synthetic-readiness-role-password';
  await pool.query(`CREATE ROLE ${role} LOGIN PASSWORD '${password}'`);
  const restrictedUrl = new URL(url);
  restrictedUrl.username = role;
  restrictedUrl.password = password;
  const restricted = createPool(restrictedUrl.toString());
  try {
    await check(createCrewHandler(restricted,restricted,config),500);
    restrictedUrl.searchParams.set('options','-c search_path=crew_synthetic_empty');
    const inaccessible = createPool(restrictedUrl.toString());
    try {
      await check(createCrewHandler(inaccessible,inaccessible,config),500);
    } finally {
      await inaccessible.end();
    }
  } finally {
    await restricted.end();
    await pool.query(`DROP ROLE ${role}`);
  }
});
