import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createPool } from '../src/server/db';
import { createCrewHandler } from '../src/server/request';
import { webConfig } from '../src/server/web-config';
import { createTestDatabase } from './runtime';

test('Readiness kategorisiert Betriebsfehler und protokolliert nur Zustandswechsel', async t => {
  const { pool, url, close } = await createTestDatabase();
  const origin = 'http://localhost:8080';
  const config = webConfig({ CREW_ORIGIN:origin });
  const password = 'synthetic-readiness-logging';
  const role = 'ready_' + randomUUID().replaceAll('-', '');
  const authRole = role + '_auth';
  await pool.query(`CREATE ROLE ${role} LOGIN PASSWORD '${password}';
    CREATE ROLE ${authRole} LOGIN PASSWORD '${password}';
    GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${role}, ${authRole}`);
  const runtimeUrl = new URL(url);
  runtimeUrl.username = role;
  runtimeUrl.password = password;
  const reader = createPool(runtimeUrl.href);
  runtimeUrl.username = authRole;
  const authReader = createPool(runtimeUrl.href);
  runtimeUrl.username = role;
  runtimeUrl.searchParams.set('options', '-c search_path=synthetic_missing_schema');
  const noSchema = createPool(runtimeUrl.href);
  const secret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = 'synthetic-readiness-log-signing-secret';
  const errors: unknown[][] = [];
  const infos: unknown[][] = [];
  const logError = console.error;
  const logInfo = console.info;
  console.error = (...args) => { errors.push(args); };
  console.info = (...args) => { infos.push(args); };
  t.after(async () => {
    console.error = logError;
    console.info = logInfo;
    if (secret === undefined) delete process.env.CREW_AUTH_SECRET;
    else process.env.CREW_AUTH_SECRET = secret;
    try {
      await Promise.all([reader.end(), authReader.end(), noSchema.end()]);
      await pool.query(`DROP OWNED BY ${role}, ${authRole}; DROP ROLE ${role}, ${authRole}`);
    } finally { await close(); }
  });

  const handle = createCrewHandler(reader, reader, config);
  const inaccessible = createCrewHandler(noSchema, reader, config);
  const database = ['Crew-Bereitschaft fehlgeschlagen: datenbankabfrage.'];
  const history = ['Crew-Bereitschaft fehlgeschlagen: versionshistorie.'];
  const contract = ['Crew-Bereitschaft fehlgeschlagen: fachvertrag.'];
  const recovery = ['Crew-Bereitschaft wiederhergestellt.'];

  async function check(handler: typeof handle, status: number, body: string) {
    for (const method of ['GET', 'HEAD']) {
      const result = await handler(new Request(origin + '/ready', { method }));
      assert.equal(result.status,status,method);
      assert.equal(await result.text(),method === 'HEAD' ? '' : body);
    }
  }

  const failed = (handler = handle) => check(handler, 500, 'Die Anfrage konnte nicht abgeschlossen werden.');
  const ready = () => check(handle, 200, 'OK');
  const pending = () => check(handle, 503, 'Crew benötigt die aktuelle Datenbankmigration.');
  await ready();
  assert.deepEqual(errors,[]);
  assert.deepEqual(infos,[]);

  const snapshot = async () => (await pool.query(`SELECT
    (SELECT count(*) FROM people) AS people, (SELECT count(*) FROM auth_sessions) AS sessions,
    (SELECT array_agg(version ORDER BY version) FROM crew_schema) AS versions`)).rows[0];
  const saved = await snapshot();
  const latest = saved.versions.at(-1);

  await pool.query(`REVOKE SELECT ON crew_schema FROM ${role}`);
  await failed();
  await failed();
  assert.deepEqual(errors,[database]);
  await pool.query(`GRANT SELECT ON crew_schema TO ${role}`);

  await pool.query('ALTER TABLE crew_schema RENAME TO synthetic_history');
  await failed();
  await pool.query('ALTER TABLE synthetic_history RENAME TO crew_schema');
  await pool.query('DELETE FROM crew_schema WHERE version=2');
  await failed();
  assert.deepEqual(errors,[database,history]);
  await pool.query('INSERT INTO crew_schema VALUES (2)');

  await pool.query('ALTER TABLE shifts RENAME TO synthetic_shifts');
  await failed();
  await pool.query('ALTER TABLE synthetic_shifts RENAME TO shifts');
  await failed(inaccessible);
  assert.deepEqual(errors,[database,history,database,database]);

  await pool.query('ALTER TABLE qualification_requests DROP CONSTRAINT qualification_requests_state_check');
  await failed();
  assert.deepEqual(errors,[database,history,database,database,contract]);

  await pool.query(`ALTER TABLE qualification_requests ADD CONSTRAINT qualification_requests_state_check
    CHECK (state IN ('open','submitted','replacement_required','done','withdrawn'))`);
  // A separate auth connection fails even though the business connection only detects a missing key.
  await pool.query('ALTER TABLE invitations DROP CONSTRAINT invitations_pkey');
  await pool.query(`REVOKE SELECT ON auth_sessions FROM ${authRole}`);
  const split = createCrewHandler(reader, authReader, config);
  await failed(split);
  assert.deepEqual(errors,[database,history,database,database,contract,database]);
  await pool.query(`GRANT SELECT ON auth_sessions TO ${authRole}`);

  await pool.query('DELETE FROM crew_schema WHERE version=$1',[latest]);
  await pending();
  assert.deepEqual(infos,[]);
  await pool.query('INSERT INTO crew_schema VALUES ($1)',[latest]);
  await failed();
  assert.deepEqual(errors,[database,history,database,database,contract,database]);

  await pool.query('ALTER TABLE invitations ADD PRIMARY KEY (shift,person)');
  await ready();
  await ready();
  assert.deepEqual(infos,[recovery]);
  await pool.query(`REVOKE SELECT ON crew_schema FROM ${role}`);
  await failed();
  assert.deepEqual(errors,[database,history,database,database,contract,database,database]);
  assert.deepEqual(infos,[recovery]);
  assert.deepEqual(await snapshot(), saved);
});
