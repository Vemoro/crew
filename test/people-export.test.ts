import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createPool, writeTransaction } from '../src/server/db';
import { createHttpTest, seedPerson } from './runtime';

test('Der laufende Crew-Dienst kann während des konsistenten Profil-Exports schreiben', async t => {
  const { pool, url, start } = await createHttpTest(t);
  const mira = await seedPerson(pool, 'mira@example.test', 'Mira Nord', 'synthetic-online-export');
  const initialPdf = Buffer.from('%PDF-1.7\nSynthetic first version');
  const changedPdf = Buffer.from('%PDF-1.7\nSynthetic second version');
  await pool.query(`INSERT INTO qualifications (id,person,name,valid_until,verified,evidence)
    VALUES (1,$1,'Erste Hilfe','2099-12-31',1,$2)`, [mira.id, initialPdf]);
  const origin = await start();
  assert.equal((await fetch(origin + '/anmelden')).status, 200);
  const writerUrl = new URL(url);
  writerUrl.searchParams.set('options', '-c statement_timeout=2000');

  async function writeWhilePaused(change: Parameters<typeof writeTransaction>[1]) {
    const writer = createPool(writerUrl.href);
    try { await writeTransaction(writer, change); } finally { await writer.end(); }
  }

  const directory = mkdtempSync(join(tmpdir(), 'crew-online-export-'));
  const destination = join(directory, 'export');
  const preload = fileURLToPath(new URL('./fixtures/people-export-pauses.ts', import.meta.url));
  const cli = fileURLToPath(new URL('../src/cli/people.ts', import.meta.url));
  const child = Bun.spawn([process.execPath, '--preload', preload, cli, 'export', mira.email, destination], {
    env: { ...process.env, DATABASE_URL: url, PGAPPNAME: 'crew-online-export-probe',
      CREW_TEST_EXPORT_PAUSE_DIRECTORY: directory, CREW_TEST_EXPORT_DESTINATION: destination },
    stdout: 'pipe', stderr: 'pipe',
  });
  const stderr = new Response(child.stderr).text();
  t.after(async () => {
    if (child.exitCode === null) child.kill();
    await child.exited;
    rmSync(directory, { recursive: true, force: true });
  });

  async function waitForPause(stage: string) {
    const deadline = Date.now() + 5000;
    while (!existsSync(join(directory, `${stage}.ready`))) {
      if (child.exitCode !== null) assert.fail(`Export vor ${stage} beendet: ${await stderr}`);
      assert.ok(Date.now() < deadline, `Export wurde vor ${stage} nicht angehalten.`);
      await Bun.sleep(20);
    }
  }

  const activeTransaction = async () => (await pool.query<{ active: boolean }>(`SELECT EXISTS (
    SELECT 1 FROM pg_stat_activity WHERE datname=current_database()
      AND application_name='crew-online-export-probe' AND xact_start IS NOT NULL
  ) AS active`)).rows[0].active;
  await waitForPause('profile');
  assert.equal(await activeTransaction(), true);
  await writeWhilePaused(async db => {
    await db.query('UPDATE people SET name=$1 WHERE id=$2', ['Mira West', mira.id]);
    await db.query('UPDATE qualifications SET name=$1,evidence=$2 WHERE id=1', ['Funk', changedPdf]);
  });
  writeFileSync(join(directory, 'profile.continue'), '');

  await waitForPause('files');
  assert.equal(await activeTransaction(), false);
  assert.equal(existsSync(destination), false);
  await writeWhilePaused(db => db.query('UPDATE people SET name=$1 WHERE id=$2', ['Mira Süd', mira.id]));
  assert.equal((await fetch(origin + '/anmelden')).status, 200);
  writeFileSync(join(directory, 'files.continue'), '');

  assert.equal(await child.exited, 0, await stderr);
  const result = JSON.parse(readFileSync(join(destination, 'profil.json'), 'utf8'));
  assert.equal(result.person.name, 'Mira Nord');
  assert.deepEqual(result.qualifications, [
    { id: 1, name: 'Erste Hilfe', valid_until: '2099-12-31', verified: 1, file: 'nachweis-1.pdf' },
  ]);
  assert.deepEqual(readFileSync(join(destination, result.qualifications[0].file)), initialPdf);
});
