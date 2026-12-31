import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { Query } from '../src/server/db';
import { migrate } from '../src/server/schema';
import { createTestDatabase, seedPerson } from './runtime';

const confirmation='--gemeinsamen-dump-bestaetigen';
const rolePassword='synthetic-invitation-compare-secret';

async function fixtures(db: Query) {
  const mira=await seedPerson(db,'mira@example.test','Mira Nord',rolePassword);
  const noa=await seedPerson(db,'noa@example.test','Noa West',rolePassword);
  await db.query(`INSERT INTO events(id,title,location) VALUES (10,'Stadtfest','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    SELECT id,10,'Aufbau','2099-01-03T11:00:00.000Z','2099-01-03T13:00:00.000Z',2,8000,'[]','[]','invite'
    FROM generate_series(11,17) AS shifts(id)`);
  await db.query(`INSERT INTO invitations(shift,person,attempt)
    SELECT id,CASE WHEN id=16 THEN $2::integer ELSE $1::integer END,md5(id::text)::uuid
    FROM generate_series(11,16) AS shifts(id)`,[mira.id,noa.id]);
  return {mira,noa};
}

function command(source: string, target: string, confirmed=true) {
  return Bun.spawnSync([process.execPath,'src/cli/compare-invitations.ts',...(confirmed ? [confirmation] : [])],{
    env:{...process.env,CREW_COMPARE_SOURCE_DATABASE_URL:source,CREW_COMPARE_TARGET_DATABASE_URL:target},
  });
}

function output(result: ReturnType<typeof command>) {
  return result.stdout.toString();
}

function restricted(url: string, role: string) {
  const result=new URL(url);
  result.username=role;
  result.password=rolePassword;
  return result.href;
}

test('Lesender Einladungsvergleich hält Vorgangskennung, Profilbereinigung und fehlende Ablehnung auseinander', async t => {
  const source=await createTestDatabase();
  const target=await createTestDatabase();
  const role=`compare_${randomUUID().replaceAll('-','')}`;
  await source.pool.query(`CREATE ROLE ${role} LOGIN PASSWORD '${rolePassword}'`);
  t.after(async () => {
    try {
      for (const pool of [source.pool,target.pool]) await pool.query(`DROP OWNED BY ${role}`);
      await source.pool.query(`DROP ROLE ${role}`);
    } finally { await Promise.all([source.close(),target.close()]); }
  });
  const {mira,noa}=await fixtures(source.pool);
  const mirror=await fixtures(target.pool);
  assert.equal(mirror.mira.id,mira.id);
  assert.equal(mirror.noa.id,noa.id);
  await source.pool.query(`DELETE FROM invitations WHERE shift IN (12,16);
    UPDATE invitations SET declined_at='2030-01-03T11:00:00.012345Z' WHERE shift=13;
    UPDATE invitations SET attempt=gen_random_uuid() WHERE shift=14;
    DELETE FROM people WHERE email='noa@example.test'`);
  await source.pool.query('INSERT INTO invitations (shift,person) VALUES (17,$1)',[mira.id]);
  await source.pool.query(`INSERT INTO responses (shift,person,status,answers,withdrawn_from)
    VALUES (11,$1,'withdrawn','[]','assigned')`,[mira.id]);
  for (const pool of [source.pool,target.pool]) await pool.query(`GRANT SELECT ON crew_schema,invitations TO ${role}`);
  await source.pool.query(`GRANT SELECT (id) ON people TO ${role}`);
  const sourceUrl=restricted(source.url,role);
  const targetUrl=restricted(target.url,role);
  const stored=async (db: Query) => (await db.query('SELECT * FROM invitations ORDER BY shift,person')).rows;
  const original=await Promise.all([stored(source.pool),stored(target.pool)]);
  const expected={
    uebereinstimmend:2,
    abweichungen:[
      {schicht:12,profil:mira.id,status:'nur im Ziel'},
      {schicht:13,profil:mira.id,status:'Ablehnung fehlt im Ziel'},
      {schicht:14,profil:mira.id,status:'anderer Einladungsversuch'},
      {schicht:16,profil:noa.id,status:'Profil fehlt in der Quelle, Bereinigung separat prüfen'},
      {schicht:17,profil:mira.id,status:'nur in der Quelle'},
    ],
  };
  const success=command(sourceUrl,targetUrl);
  assert.equal(success.exitCode,0,success.stderr.toString());
  assert.deepEqual(JSON.parse(output(success)),expected);
  assert.equal(output(command(sourceUrl,targetUrl)),output(success));
  assert.deepEqual(await Promise.all([stored(source.pool),stored(target.pool)]),original);
  assert.doesNotMatch(output(success),/mira@example.test|Mira Nord|Noa West|attempt|declined_at/);

  const schemaNine = 'DROP TABLE placement_decisions; ALTER TABLE shifts DROP COLUMN predecessor; DROP TABLE IF EXISTS actual_shift_times; ALTER TABLE shifts DROP COLUMN IF EXISTS locked_event_title; ALTER TABLE qualification_requests DROP COLUMN IF EXISTS pdf_required; DROP TABLE IF EXISTS unavailable_days; ALTER TABLE people DROP COLUMN IF EXISTS unavailable_revision; DROP TABLE IF EXISTS public_advertisements; DROP TABLE IF EXISTS advertisement_portals; DROP TABLE IF EXISTS advertisement_approvals; DROP TABLE IF EXISTS advertisement_drafts; ALTER TABLE shifts DROP COLUMN IF EXISTS calendar_uid, DROP COLUMN IF EXISTS calendar_updated_at; DELETE FROM crew_schema WHERE version>=10';
  await source.pool.query(schemaNine);
  const targetCurrent=command(sourceUrl,targetUrl);
  assert.equal(targetCurrent.exitCode,1);
  assert.equal(output(targetCurrent),'');
  assert.match(targetCurrent.stderr.toString(),/Schema 6 bis 9/);
  await target.pool.query(schemaNine);
  assert.equal(output(command(sourceUrl,targetUrl)),output(success));

  const schemaEight = 'DROP TABLE event_desk_projects; ALTER TABLE shifts DROP COLUMN IF EXISTS predecessor; DROP TABLE IF EXISTS placement_decisions; DROP TABLE IF EXISTS actual_shift_times; ALTER TABLE shifts DROP COLUMN IF EXISTS locked_event_title; ALTER TABLE qualification_requests DROP COLUMN IF EXISTS pdf_required; DROP TABLE IF EXISTS unavailable_days; ALTER TABLE people DROP COLUMN IF EXISTS unavailable_revision; DROP TABLE IF EXISTS public_advertisements; DROP TABLE IF EXISTS advertisement_portals; DROP TABLE IF EXISTS advertisement_approvals; DROP TABLE IF EXISTS advertisement_drafts; ALTER TABLE shifts DROP COLUMN IF EXISTS calendar_uid, DROP COLUMN IF EXISTS calendar_updated_at; DELETE FROM crew_schema WHERE version>=9';
  const schemaSeven = 'ALTER TABLE responses DROP COLUMN withdrawn_from; DELETE FROM crew_schema WHERE version=8';
  await source.pool.query(schemaEight);
  const targetNine=command(sourceUrl,targetUrl);
  assert.equal(targetNine.exitCode,1);
  assert.equal(output(targetNine),'');
  assert.match(targetNine.stderr.toString(),/Schema 6 bis 8/);
  await target.pool.query(schemaEight);
  assert.equal(output(command(sourceUrl,targetUrl)),output(success));

  await source.pool.query(schemaSeven);
  const newerTarget=command(sourceUrl,targetUrl);
  assert.equal(newerTarget.exitCode,1);
  assert.equal(output(newerTarget),'');
  assert.match(newerTarget.stderr.toString(),/Schema 6 bis 7/);

  await target.pool.query(schemaSeven);
  assert.equal(output(command(sourceUrl,targetUrl)),output(success));
  await migrate(source.pool);
  await source.pool.query(`UPDATE responses SET withdrawn_from='assigned' WHERE shift=11`);
  assert.equal(output(command(sourceUrl,targetUrl)),output(success));

  await target.pool.query('ALTER TABLE invitations DROP COLUMN declined_at; DELETE FROM crew_schema WHERE version=7');
  const older=command(sourceUrl,targetUrl);
  assert.equal(older.exitCode,0,older.stderr.toString());
  assert.deepEqual(JSON.parse(output(older)),expected);
  const olderSnapshot=await stored(target.pool);
  await source.pool.query(schemaEight);
  await source.pool.query(schemaSeven);
  assert.equal(output(command(sourceUrl,targetUrl)),output(success));
  await source.pool.query('INSERT INTO crew_schema VALUES(22)');
  const unknownSource=command(sourceUrl,targetUrl);
  assert.equal(unknownSource.exitCode,1);
  assert.equal(output(unknownSource),'');
  assert.match(unknownSource.stderr.toString(),/Crew-Schema 7 bis 21/);
  await source.pool.query('DELETE FROM crew_schema WHERE version=22');

  const duplicate=new URL(source.url);
  duplicate.searchParams.set('application_name','comparison');
  const aliases=command(sourceUrl,duplicate.href);
  assert.equal(aliases.exitCode,1);
  assert.match(aliases.stderr.toString(),/getrennte Datenbanken/);
  assert.equal(output(aliases),'');
  const encodedHost=duplicate.href.replace(duplicate.host,'%'+duplicate.hostname.charCodeAt(0).toString(16)+duplicate.host.slice(1));
  const encoded=command(sourceUrl,encodedHost);
  assert.equal(encoded.exitCode,1);
  assert.match(encoded.stderr.toString(),/getrennte Datenbanken/);
  assert.match(command(sourceUrl,targetUrl,false).stderr.toString(),/gemeinsamen Dump und die unveränderte Fachkopie/);
  await target.pool.query('DELETE FROM crew_schema WHERE version=6');
  const wrongVersion=command(sourceUrl,targetUrl);
  assert.equal(wrongVersion.exitCode,1);
  assert.equal(output(wrongVersion),'');
  assert.match(wrongVersion.stderr.toString(),/Schema 6 bis 7/);
  await target.pool.query('INSERT INTO crew_schema VALUES (6)');
  await target.pool.query(`REVOKE SELECT ON invitations FROM ${role}`);
  const denied=command(sourceUrl,targetUrl);
  assert.equal(denied.exitCode,1);
  assert.equal(output(denied),'');
  assert.match(denied.stderr.toString(),/fehlgeschlagen.*Leserechte/);
  assert.doesNotMatch(denied.stderr.toString(),/42501|permission denied|postgresql:|synthetic-invitation-compare-secret/);
  assert.deepEqual(await stored(source.pool),original[0]);
  assert.deepEqual(await stored(target.pool),olderSnapshot);
});
