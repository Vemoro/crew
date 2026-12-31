import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createPool, writeTransaction } from '../src/server/db';
import { createHttpTest, createTestDatabase, seedPerson } from './runtime';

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

test('Ein Profil-Export erscheint erst vollständig und ersetzt auch bei Konkurrenz kein vorhandenes Ziel', async t => {
  const { pool, url, close } = await createTestDatabase();
  t.after(close);
  const mira = await seedPerson(pool, 'mira@example.test', 'Mira Nord', 'synthetic-atomic-export');
  const leni = await seedPerson(pool, 'leni@example.test', 'Leni Nord', 'synthetic-atomic-export');
  const firstPdf = Buffer.from('%PDF-1.7\nSynthetic Mira');
  const secondPdf = Buffer.from('%PDF-1.7\nSynthetic Leni');
  await pool.query(`INSERT INTO qualifications (id,person,name,valid_until,verified,evidence)
    VALUES (1,$1,'Erste Hilfe','2099-12-31',1,$2),(2,$3,'Funk','2099-12-31',1,$4)`,
  [mira.id, firstPdf, leni.id, secondPdf]);

  const parent = mkdtempSync(join(tmpdir(), 'crew-export-publikation-'));
  const cli = fileURLToPath(new URL('../src/cli/people.ts', import.meta.url));
  const preload = fileURLToPath(new URL('./fixtures/people-export-pauses.ts', import.meta.url));
  const children: ReturnType<typeof spawn>[] = [];
  function spawn(address: string, destination: string, pauseDirectory?: string) {
    const child = Bun.spawn([process.execPath, ...(pauseDirectory ? ['--preload', preload] : []), cli, 'export', address, destination], {
      env: { ...process.env, DATABASE_URL: url, CREW_TEST_EXPORT_PAUSE_DIRECTORY: pauseDirectory,
        CREW_TEST_EXPORT_DESTINATION: destination, CREW_TEST_EXPORT_PAUSE_AFTER_PDF: '1' },
      stdout: 'pipe', stderr: 'pipe',
    });
    return { child, stderr: new Response(child.stderr).text() };
  }
  function launch(address: string, destination: string, pauseDirectory?: string) {
    const process = spawn(address, destination, pauseDirectory);
    children.push(process);
    return process;
  }
  t.after(async () => {
    for (const { child } of children) if (child.exitCode === null) child.kill();
    await Promise.all(children.map(({ child }) => child.exited));
    rmSync(parent, { recursive: true, force: true });
  });

  async function pauseAfterPdf(directory: string, destination: string) {
    mkdirSync(directory);
    for (const marker of ['profile.continue', 'files.continue']) writeFileSync(join(directory, marker), '');
    const running = launch(mira.email, destination, directory);
    const deadline = Date.now() + 5000;
    while (!existsSync(join(directory, 'pdf.ready'))) {
      if (running.child.exitCode !== null) assert.fail(await running.stderr);
      assert.ok(Date.now() < deadline, 'Der Export muss nach dem ersten PDF anhalten.');
      await Bun.sleep(20);
    }
    return running;
  }

  function assertComplete(destination: string, owner: string, id: number, pdf: Buffer) {
    const manifest = JSON.parse(readFileSync(join(destination, 'profil.json'), 'utf8'));
    assert.equal(manifest.person.email, owner);
    assert.deepEqual(manifest.qualifications.map((entry: { file: string }) => entry.file), [`nachweis-${id}.pdf`]);
    assert.deepEqual(readdirSync(destination).sort(), [`nachweis-${id}.pdf`, 'profil.json']);
    assert.deepEqual(readFileSync(join(destination, `nachweis-${id}.pdf`)), pdf);
    if (process.platform !== 'win32') {
      assert.equal(statSync(destination).mode & 0o777, 0o700);
      assert.equal(statSync(join(destination, 'profil.json')).mode & 0o777, 0o600);
      assert.equal(statSync(join(destination, `nachweis-${id}.pdf`)).mode & 0o777, 0o600);
    }
  }

  const interruptedTarget = join(parent, '.CREW-PROFILEXPORT-ABC123');
  const interrupted = await pauseAfterPdf(join(parent, 'abbruch-signale'), interruptedTarget);
  assert.equal(existsSync(interruptedTarget), false);
  const staging = readdirSync(parent).filter(name => name.startsWith('.crew-profilexport_'));
  assert.equal(staging.length, 1);
  assert.deepEqual(readdirSync(join(parent, staging[0])), ['nachweis-1.pdf']);
  if (process.platform !== 'win32') assert.equal(statSync(join(parent, staging[0])).mode & 0o777, 0o700);
  interrupted.child.kill('SIGKILL');
  assert.notEqual(await interrupted.child.exited, 0);
  assert.equal(existsSync(interruptedTarget), false);
  const retry = launch(mira.email, interruptedTarget);
  assert.equal(await retry.child.exited, 0, await retry.stderr);
  assertComplete(interruptedTarget, mira.email, 1, firstPdf);

  const alreadyEmpty = join(parent, 'schon-leer');
  mkdirSync(alreadyEmpty);
  const existing = launch(mira.email, alreadyEmpty);
  assert.equal(await existing.child.exited, 1);
  assert.deepEqual(readdirSync(alreadyEmpty), []);

  const competingTarget = join(parent, 'spaeter-leer');
  const delayed = await pauseAfterPdf(join(parent, 'ziel-signale'), competingTarget);
  mkdirSync(competingTarget);
  writeFileSync(join(parent, 'ziel-signale', 'pdf.continue'), '');
  assert.equal(await delayed.child.exited, 1);
  assert.match(await delayed.stderr, /Zielpfad ist bereits vorhanden/);
  assert.deepEqual(readdirSync(competingTarget), []);

  const sharedTarget = join(parent, 'Gemeinsamer Export für Köln');
  const contenders = [launch(mira.email, sharedTarget), launch(leni.email, sharedTarget)];
  const states = await Promise.all(contenders.map(({ child }) => child.exited));
  assert.deepEqual([...states].sort(), [0, 1]);
  if (states[0] === 0) assertComplete(sharedTarget, mira.email, 1, firstPdf);
  else assertComplete(sharedTarget, leni.email, 2, secondPdf);
  if (process.platform !== 'win32') {
    mkdirSync(join(parent, 'sichtbar'));
    mkdirSync(join(parent, 'tatsaechlich', 'tief'), { recursive: true });
    symlinkSync(join(parent, 'tatsaechlich', 'tief'), join(parent, 'sichtbar', 'link'), 'dir');
    const alias = join(parent, 'sichtbar', 'link') + '/../Export';
    const resolved = launch(mira.email, alias);
    assert.equal(await resolved.child.exited, 0, await resolved.stderr);
    assertComplete(join(parent, 'tatsaechlich', 'Export'), mira.email, 1, firstPdf);
    assert.equal(existsSync(join(parent, 'sichtbar', 'Export')), false);
  }
  assert.deepEqual(readdirSync(parent).filter(name => /^\.crew-profilexport[-_]/.test(name)), staging);
});
