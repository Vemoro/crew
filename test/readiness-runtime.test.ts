import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createPool } from '../src/server/db';
import { createCrewHandler } from '../src/server/request';
import { webConfig } from '../src/server/web-config';
import { createTestDatabase, encodeForm, seedPerson } from './runtime';

test('Readiness prüft Sitzungen über beide Laufzeitverbindungen und Rückmeldungen über die Fachverbindung', async t => {
  const { pool, url, close }=await createTestDatabase();
  const origin='http://localhost:8080';
  const password='synthetic-ready-runtime-password';
  const secret=process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET='synthetic-ready-runtime-signing-secret';
  const config=webConfig({CREW_ORIGIN:origin});
  const person=await seedPerson(pool,'mira@example.test','Mira Nord',password);
  const role=`runtime_${randomUUID().replaceAll('-','')}`;
  await pool.query(`CREATE ROLE ${role} LOGIN PASSWORD '${password}'`);
  const limitedUrl=new URL(url);
  limitedUrl.username=role;
  limitedUrl.password=password;
  const limited=createPool(limitedUrl.href);
  t.after(async () => {
    if (secret === undefined) delete process.env.CREW_AUTH_SECRET;
    else process.env.CREW_AUTH_SECRET=secret;
    try {
      await limited.end();
      await pool.query(`DROP OWNED BY ${role}; DROP ROLE ${role}`);
    } finally { await close(); }
  });
  await pool.query(`GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${role}`);
  const handle=createCrewHandler(pool,pool,config);
  const login=await handle(new Request(origin+'/anmelden',{
    method:'POST',body:encodeForm({email:person.email,password}),headers:{Origin:origin},
  }));
  assert.equal(login.status,303);
  const cookie=login.headers.getSetCookie()[0].split(';')[0];
  assert.equal((await handle(new Request(origin+'/',{headers:{Cookie:cookie}}))).status,200);
  const counts=async () => (await pool.query(`SELECT
    (SELECT count(*) FROM auth_sessions) AS sessions,(SELECT array_agg(version ORDER BY version) FROM crew_schema) AS versions`)).rows[0];
  const saved=await counts();

  async function check(handler: typeof handle, status: number) {
    const get=await handler(new Request(origin+'/ready'));
    const head=await handler(new Request(origin+'/ready',{method:'HEAD'}));
    assert.equal(get.status,status);
    assert.equal(head.status,status);
    assert.equal(await head.text(),'');
    const body=await get.text();
    if (status===500) {
      assert.match(body,/Die Anfrage konnte nicht abgeschlossen werden/);
      assert.doesNotMatch(body,/auth_sessions|responses|42501|42703|42P01|postgresql:|permission denied/i);
      assert.ok(!body.includes(cookie));
    }
  }
  await check(handle,200);
  for (const relation of ['auth_sessions','responses','unavailable_days']) {
    await pool.query(`ALTER TABLE ${relation} RENAME TO synthetic_hidden`);
    await check(handle,500);
    await pool.query(`ALTER TABLE synthetic_hidden RENAME TO ${relation}`);
  }
  for (const [relation,column] of [['auth_sessions','expiresAt'],['responses','released_by_dispo'],['responses','withdrawn_from'],['people','unavailable_revision']]) {
    await pool.query(`ALTER TABLE ${relation} RENAME COLUMN "${column}" TO synthetic_hidden`);
    await check(handle,500);
    await pool.query(`ALTER TABLE ${relation} RENAME COLUMN synthetic_hidden TO "${column}"`);
  }
  await pool.query('ALTER TABLE unavailable_days DROP CONSTRAINT unavailable_days_person_day_key');
  await check(handle,500);
  await pool.query('ALTER TABLE unavailable_days ADD UNIQUE(person,day)');
  await check(handle,200);
  await pool.query('ALTER TABLE unavailable_days ADD CONSTRAINT unavailable_days_deferred UNIQUE(person,day) DEFERRABLE');
  await check(handle,500);
  await pool.query('ALTER TABLE unavailable_days DROP CONSTRAINT unavailable_days_deferred');
  await pool.query('ALTER TABLE unavailable_days DROP CONSTRAINT unavailable_days_person_fkey');
  await pool.query('ALTER TABLE unavailable_days ADD FOREIGN KEY (person) REFERENCES people(id)');
  await check(handle,500);
  await pool.query('ALTER TABLE unavailable_days DROP CONSTRAINT unavailable_days_person_fkey');
  await pool.query('ALTER TABLE unavailable_days ADD FOREIGN KEY (person) REFERENCES people(id) ON DELETE CASCADE');
  await check(handle,200);
  const limitedAuth=createCrewHandler(pool,limited,config);
  const limitedBusiness=createCrewHandler(limited,pool,config);
  await check(limitedAuth,200);
  await check(limitedBusiness,200);
  await pool.query(`REVOKE SELECT ON auth_sessions FROM ${role}`);
  const errors: unknown[][]=[];
  const logError=console.error;
  console.error=(...args: unknown[]) => { errors.push(args); };
  try {
    await check(limitedAuth,500);
    await check(limitedBusiness,500);
  } finally { console.error=logError; }
  assert.deepEqual(errors,[
    ['Crew-Bereitschaft fehlgeschlagen: datenbankabfrage.'],
    ['Crew-Bereitschaft fehlgeschlagen: datenbankabfrage.'],
  ]);
  assert.doesNotMatch(JSON.stringify(errors),/auth_sessions|42501|postgresql:|permission denied|synthetic-ready-runtime/i);
  await pool.query(`GRANT SELECT ON auth_sessions TO ${role}; REVOKE SELECT ON responses FROM ${role}`);
  await check(limitedAuth,200);
  await check(limitedBusiness,500);
  assert.deepEqual(await counts(),saved);

  await pool.query(`DROP TABLE event_desk_projects;
    ALTER TABLE invitations DROP COLUMN declined_at;
    ALTER TABLE responses DROP COLUMN withdrawn_from;
    ALTER TABLE shifts DROP COLUMN predecessor;
    DROP TABLE placement_decisions;
    DROP TABLE IF EXISTS actual_shift_times; ALTER TABLE shifts DROP COLUMN IF EXISTS locked_event_title; ALTER TABLE qualification_requests DROP COLUMN IF EXISTS pdf_required; DROP TABLE IF EXISTS unavailable_days; ALTER TABLE people DROP COLUMN IF EXISTS unavailable_revision; DROP TABLE public_advertisements; DROP TABLE advertisement_portals; DROP TABLE advertisement_approvals; DROP TABLE advertisement_drafts; ALTER TABLE shifts DROP COLUMN IF EXISTS calendar_uid, DROP COLUMN IF EXISTS calendar_updated_at; DELETE FROM crew_schema WHERE version>=7`);
  await check(limitedBusiness,503);
});
