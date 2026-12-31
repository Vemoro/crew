import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPool } from '../src/server/db';
import { createCrewHandler } from '../src/server/request';
import { migrate } from '../src/server/schema';
import { webConfig } from '../src/server/web-config';
import { createTestDatabase } from './runtime';

test('Readiness unterscheidet eine mögliche Migration von ungültigen Versionsfolgen', async t => {
  const { pool, url, close } = await createTestDatabase();
  const readOnlyUrl = new URL(url);
  readOnlyUrl.searchParams.set('options', '-c default_transaction_read_only=on');
  const readOnly = createPool(readOnlyUrl.href);
  t.after(async () => { try { await readOnly.end(); } finally { await close(); } });
  const origin = 'http://127.0.0.1:8080';
  const secret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = 'synthetic-migration-history-secret';
  const handler = createCrewHandler(readOnly, readOnly, webConfig({ CREW_ORIGIN: origin }));
  if (secret === undefined) delete process.env.CREW_AUTH_SECRET;
  else process.env.CREW_AUTH_SECRET = secret;
  const versions = async () => (await pool.query<{version: number}>('SELECT version FROM crew_schema ORDER BY version')).rows;
  const complete = await versions();
  const latest = complete.at(-1)!.version;

  async function check(status: number, message: string) {
    const before = await versions();
    for (const method of ['GET','HEAD']) {
      const result = await handler(new Request(origin + '/ready', { method }));
      assert.equal(result.status,status);
      assert.equal(await result.text(),method === 'HEAD' ? '' : message);
    }
    assert.deepEqual(await versions(),before);
  }

  await check(200,'OK');
  await pool.query('DELETE FROM crew_schema WHERE version=2');
  await check(500,'Die Anfrage konnte nicht abgeschlossen werden.');
  await assert.rejects(migrate(pool), /Unbekannte Version/);
  await pool.query('INSERT INTO crew_schema VALUES(2),($1)',[latest+1]);
  await check(500,'Die Anfrage konnte nicht abgeschlossen werden.');
  await assert.rejects(migrate(pool), /Unbekannte Version/);
  await pool.query('DELETE FROM crew_schema WHERE version=$1',[latest+1]);

  await pool.query('DROP TABLE event_desk_projects; ALTER TABLE shifts DROP COLUMN predecessor; DROP TABLE placement_decisions; DROP TABLE IF EXISTS actual_shift_times; ALTER TABLE shifts DROP COLUMN IF EXISTS locked_event_title; ALTER TABLE qualification_requests DROP COLUMN IF EXISTS pdf_required; DROP TABLE IF EXISTS unavailable_days; ALTER TABLE people DROP COLUMN IF EXISTS unavailable_revision; DROP TABLE public_advertisements; DROP TABLE advertisement_portals; DROP TABLE advertisement_approvals; DROP TABLE advertisement_drafts; ALTER TABLE shifts DROP COLUMN IF EXISTS calendar_uid, DROP COLUMN IF EXISTS calendar_updated_at; DELETE FROM crew_schema WHERE version>=9');
  await check(503,'Crew benötigt die aktuelle Datenbankmigration.');
  await migrate(pool);
  await check(200,'OK');
  assert.deepEqual(await versions(),complete);
});
