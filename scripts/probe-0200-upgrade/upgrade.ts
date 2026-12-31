import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const current = process.cwd();
const published = process.env.CREW_PUBLISHED_SOURCE!;
const fromCheckout = (checkout: string, file: string) => import(pathToFileURL(resolve(checkout, file)).href);
const runtime = await fromCheckout(current, 'test/runtime.ts');
const oldRuntime = await fromCheckout(published, 'test/runtime.ts');
const { createPool } = await fromCheckout(current, 'src/server/db.ts');
const root = new URL(process.env.CREW_TEST_DATABASE_URL!);
assert.equal(root.hostname, '127.0.0.1');
const container = process.env.CREW_UPGRADE_CONTAINER!;
assert.match(container, /^[a-f0-9]{64}$/);
const password = 'synthetic-crew-release-upgrade';
const pdf = Buffer.from('%PDF-1.4\nSynthetische Crew-Freigabe\n%%EOF');
const originDb = new URL('/crew_upgrade', root).href;
const restoreRoot = new URL(process.env.CREW_ROLLBACK_DATABASE_URL!);
const restoreContainer = process.env.CREW_ROLLBACK_CONTAINER!;
assert.equal(restoreRoot.hostname, '127.0.0.1');
assert.notEqual(restoreRoot.port, root.port);
assert.match(restoreContainer, /^[a-f0-9]{64}$/);
assert.notEqual(restoreContainer, container);
const restoreDb = new URL('/crew_rollback', restoreRoot).href;
const rootPool = createPool(root.href);
const restoreRootPool = createPool(restoreRoot.href);
const upgrade = createPool(originDb);
const rollback = createPool(restoreDb);

function command(args: string[], cwd = current, env: Record<string, string> = {}) {
  const result = Bun.spawnSync(args, { cwd, env: { ...process.env, ...env }, stdout: 'pipe', stderr: 'pipe' });
  assert.equal(result.exitCode, 0, result.stderr.toString());
  return result.stdout.toString();
}
function migrate(cwd: string, database: string) {
  return command([process.execPath, 'run', 'migrate'], cwd, { DATABASE_URL: database });
}
async function withServer(cwd: string, database: string, test: (origin: string) => Promise<void>) {
  process.chdir(cwd);
  let server;
  try {
    server = await (cwd === published ? oldRuntime : runtime).startDynamicTestServer(database);
    await test(server.origin);
  } finally {
    await runtime.stopTestServer(server?.app);
    process.chdir(current);
  }
}
function client(origin: string, cookie?: string) {
  return async (path: string, expected = 200, values?: Record<string, string | number>) => {
    const response = await fetch(origin + path, { method: values ? 'POST' : 'GET', redirect: 'manual', proxy: false,
      headers: { Origin: origin, ...(cookie ? { Cookie: cookie } : {}) },
      body: values ? runtime.encodeForm(values) : undefined });
    assert.equal(response.status, expected, path);
    if (response.headers.getSetCookie().length) cookie = response.headers.getSetCookie()[0].split(';')[0];
    return { content: Buffer.from(await response.arrayBuffer()), cookie };
  };
}
async function login(origin: string, email: string) {
  const result = await client(origin)('/anmelden', 303, { email, password });
  assert.ok(result.cookie);
  return result.cookie;
}
const version = async (pool: typeof upgrade) => (await pool.query('SELECT max(version) AS version FROM crew_schema')).rows[0].version;
async function businessSnapshot(pool: typeof upgrade) {
  return {
    people: (await pool.query('SELECT id,email,role,status,availability FROM people ORDER BY id')).rows,
    qualifications: (await pool.query('SELECT id,person,name,valid_until,verified,evidence,revision FROM qualifications')).rows,
    requests: (await pool.query('SELECT person,name,note,state FROM qualification_requests ORDER BY person,name')).rows,
    responses: (await pool.query('SELECT shift,person,status,answers,revision FROM responses ORDER BY shift,person')).rows,
    shifts: (await pool.query('SELECT id,event,title,slots,cents,placement_revision FROM shifts ORDER BY id')).rows,
    invitations: (await pool.query('SELECT shift,person,attempt,declined_at FROM invitations ORDER BY shift,person')).rows,
  };
}
try {
  await rootPool.query('CREATE DATABASE crew_upgrade');
  await restoreRootPool.query('CREATE DATABASE crew_rollback');
  migrate(published, originDb);
  assert.equal(await version(upgrade), 14);
  const admin = await oldRuntime.seedPerson(upgrade, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
  const staff = await oldRuntime.seedPerson(upgrade, 'mira@example.test', 'Mira Beispiel', password);
  const third = await oldRuntime.seedPerson(upgrade, 'leni@example.test', 'Leni Beispiel', password);
  await upgrade.query("UPDATE people SET availability='Samstags nach Vereinbarung' WHERE id=$1", [staff.id]);
  await upgrade.query("INSERT INTO qualifications(id,person,name,valid_until,verified,evidence,revision) VALUES(10,$1,'funk','2099-12-01',1,$2,3)", [staff.id,pdf]);
  await upgrade.query(`INSERT INTO events(id,title,location) VALUES (10,'Stadtfest','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility) VALUES
      (11,10,'Aufbau','2099-12-01T10:00:00Z','2099-12-01T12:00:00Z',2,8000,'[]','[]','pool'),
      (12,10,'Abbau','2099-12-01T14:00:00Z','2099-12-01T16:00:00Z',1,8500,'[]','[]','invite'),
      (13,10,'Einlass','2099-12-01T07:00:00Z','2099-12-01T08:30:00Z',1,7500,'[]','[]','invite');`);
  await upgrade.query("INSERT INTO responses(shift,person,status,answers) VALUES(11,$1,'assigned','[]')", [staff.id]);
  await upgrade.query("INSERT INTO invitations(shift,person) VALUES(12,$1),(13,$2)", [staff.id,third.id]);
  await upgrade.query("INSERT INTO qualification_requests(person,name,note,state) VALUES($1,'funk','Synthetische Altanforderung','open')", [staff.id]);
  const original = await businessSnapshot(upgrade);
  let oldStaffCookie = '';
  async function checkExisting(origin: string, expectedCommit: string, existingInvitation = true) {
    await client(origin)('/ready');
    const scheduler = client(origin, await login(origin, admin.email));
    const member = client(origin, await login(origin, staff.email));
    const foreign = client(origin, await login(origin, third.email));
    const dispo = (await scheduler('/dispo')).content.toString();
    const profile = (await member('/')).content.toString();
    assert.ok(dispo.includes('Crew 0.2.0.0') && profile.includes('Crew 0.2.0.0'));
    for (const role of [scheduler, member]) {
      const versionPage = (await role('/konto/version')).content.toString();
      assert.ok(versionPage.includes(expectedCommit));
    }
    assert.match(profile, /Aufbau/);
    assert.match(profile, /80,00/);
    assert.deepEqual((await member('/nachweis/10')).content, pdf);
    await foreign('/nachweis/10', 404);
    await foreign('/schichten/12', 404);
    await member('/schichten/12', existingInvitation ? 200 : 404);
    return { scheduler, member, cookie: (await member('/')).cookie! };
  }
  await withServer(published, originDb, async origin => {
    const checked = await checkExisting(origin, 'cb550d4bfbb6587f06c5aa338eb2e3b628c20db6');
    oldStaffCookie = checked.cookie;
  });
  const pg = (...args: string[]) => command(['docker', 'exec', container, ...args]);
  pg('pg_dump', '-U', 'postgres', '-d', 'crew_upgrade', '-Fc', '--no-owner', '--no-acl', '-f', '/tmp/crew0200-before.dump');
  console.log('0.2.0.0 / Schema 14 geprüft, Webdienst beendet, Vorupdate-Dump erstellt.');

  migrate(current, originDb);
  migrate(current, originDb);
  assert.equal(await version(upgrade), 16);
  assert.deepEqual((await upgrade.query('SELECT pdf_required FROM qualification_requests')).rows, [{ pdf_required: false }]);
  assert.deepEqual((await upgrade.query('SELECT DISTINCT locked_event_title FROM shifts')).rows, [{ locked_event_title: null }]);
  assert.deepEqual(await businessSnapshot(upgrade), original);
  await withServer(current, originDb, async origin => {
    const { scheduler, member } = await checkExisting(origin, 'f25424a35dbdd28ae7044f76e3dbba68ebda4561');
    const page = (await member('/')).content.toString();
    const revision = /name="unavailableRevision" value="(\d+)"/.exec(page)?.[1];
    assert.ok(revision);
    await member('/nicht-verfuegbar', 303, { day: '2099-12-01', unavailableRevision: revision, formContext: runtime.profileFormContext(page) });
    assert.match((await member('/')).content.toString(), /datetime="2099-12-01"/i);
    const schedulerPage = (await scheduler('/dispo')).content.toString();
    await scheduler('/dispo/einladung-zuruecknehmen', 303, { shift: 12, person: staff.id,
      invitation: original.invitations[0].attempt, formContext: runtime.profileFormContext(schedulerPage) });
    await member('/schichten/12', 404);
    console.log('main / Schema 16: zweimalige Migration, Bestandsdaten, Rechte, neuer Tag und Einladungsrücknahme.');
  });

  const backup = Bun.spawnSync(['docker', 'exec', container, 'cat', '/tmp/crew0200-before.dump']);
  assert.equal(backup.exitCode, 0, backup.stderr.toString());
  const restored = Bun.spawnSync(['docker', 'exec', '-i', restoreContainer, 'pg_restore', '-U', 'postgres',
    '-d', 'crew_rollback', '--single-transaction', '--exit-on-error'], { stdin: backup.stdout });
  assert.equal(restored.exitCode, 0, restored.stderr.toString());
  migrate(published, restoreDb);
  assert.equal(await version(rollback), 14);
  assert.deepEqual(await businessSnapshot(rollback), original);
  const restoredSessionCount = (await rollback.query('SELECT count(*)::int AS count FROM auth_sessions')).rows[0].count;
  assert.ok(restoredSessionCount > 0);
  await withServer(published, restoreDb, async origin => {
    assert.deepEqual((await client(origin, oldStaffCookie)('/nachweis/10')).content, pdf);
  });
  command([process.execPath, 'run', 'admin', 'invalidate-sessions'], published, { DATABASE_URL: restoreDb });
  assert.equal((await rollback.query('SELECT count(*)::int AS count FROM auth_sessions')).rows[0].count, 0);
  const compare = JSON.parse(command([process.execPath, 'run', 'compare-invitations', '--gemeinsamen-dump-bestaetigen'], current,
    { CREW_COMPARE_SOURCE_DATABASE_URL: originDb, CREW_COMPARE_TARGET_DATABASE_URL: restoreDb }));
  assert.deepEqual(compare, { uebereinstimmend: 1, abweichungen: [{ schicht: 12, profil: staff.id, status: 'nur im Ziel' }] });
  await withServer(published, restoreDb, async origin => {
    await client(origin, oldStaffCookie)('/nachweis/10', 404);
    const { scheduler, member } = await checkExisting(origin, 'cb550d4bfbb6587f06c5aa338eb2e3b628c20db6');
    const schedulerPage = (await scheduler('/dispo')).content.toString();
    await scheduler('/dispo/einladung-zuruecknehmen', 303, { shift: 12, person: staff.id,
      invitation: original.invitations[0].attempt, formContext: runtime.profileFormContext(schedulerPage) });
    await member('/schichten/12', 404);
    assert.deepEqual((await member('/nachweis/10')).content, pdf);
  });
  assert.equal((await upgrade.query('SELECT count(*)::int AS count FROM unavailable_days')).rows[0].count, 1);
  console.log('Getrennter Schema-14-Restore grün: Sitzung widerrufen, alte App anmeldbar, Einladungsabweichung erkannt und vor Freigabe auf der Kopie nachvollzogen.');
} finally {
  await Promise.all([rootPool.end(), restoreRootPool.end(), upgrade.end(), rollback.end()]);
}
