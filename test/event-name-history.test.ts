import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createCrewHandler } from '../src/server/request';
import { shiftQuery } from '../src/server/planning';
import { migrate, schemaStatus } from '../src/server/schema';
import { webConfig } from '../src/server/web-config';
import { createTestDatabase, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

test('Zwei Einsatzkorrekturen erhalten die früheren Namen in Dispo, Personalportal und Export', async t => {
  const { pool, close, url } = await createTestDatabase();
  t.after(close);
  const admin = await seedPerson(pool, 'dispo@example.test', 'Dispo Beispiel', 'synthetic-event-name', 'admin');
  const owner = await seedPerson(pool, 'personal@example.test', 'Musterpersonal', 'synthetic-event-name');
  await pool.query(`INSERT INTO events(id,title,location,instructions,reference)
    VALUES (10,'Stadtfest West','Halle West','Tor 1','MUSTER-001')`);
  await pool.query(`INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at,locked_location,locked_instructions) VALUES
    (11,10,'Vorbereitung','2020-06-02T10:00:00Z','2020-06-02T12:00:00Z',1,8000,'[]','[]','pool',NULL,'Archivhalle','Archivtür'),
    (12,10,'Aufbau','2099-06-02T10:00:00Z','2099-06-02T12:00:00Z',1,8100,'[]','[]','pool',NULL,NULL,NULL),
    (13,10,'Infostand','2099-06-02T13:00:00Z','2099-06-02T15:00:00Z',1,8200,'[]','[]','invite','2020-06-01T10:00:00Z',NULL,NULL),
    (14,10,'Abbau','2099-06-02T16:00:00Z','2099-06-02T18:00:00Z',1,8300,'[]','[]','pool',NULL,NULL,NULL)`);
  await pool.query("INSERT INTO responses(shift,person,status,answers) SELECT id,$1,'assigned','[]' FROM shifts WHERE id<>13", [owner.id]);
  await pool.query("INSERT INTO invitations(shift,person) VALUES (13,$1)",[owner.id]);
  await pool.query('ALTER TABLE shifts DROP COLUMN locked_event_title; DROP TABLE public_advertisements; DROP TABLE advertisement_portals; DROP TABLE advertisement_approvals; DROP TABLE advertisement_drafts; ALTER TABLE shifts DROP COLUMN IF EXISTS calendar_uid, DROP COLUMN IF EXISTS calendar_updated_at; DELETE FROM crew_schema WHERE version>=16');
  assert.equal(await schemaStatus(pool),'pending');
  await migrate(pool);
  await migrate(pool);

  const origin = 'http://127.0.0.1:8080';
  const config = webConfig({ CREW_ORIGIN: origin });
  function startHandler() {
    const saved = process.env.CREW_AUTH_SECRET;
    process.env.CREW_AUTH_SECRET = 'synthetic-event-name-history-session-secret';
    try { return createCrewHandler(pool, pool, config); }
    finally {
      if (saved === undefined) delete process.env.CREW_AUTH_SECRET;
      else process.env.CREW_AUTH_SECRET = saved;
    }
  }
  let handler = startHandler();
  const visit = (path: string, cookie = '', data?: FormFields) => handler(new Request(origin + path, {
    method: data ? 'POST' : 'GET', headers: { Origin: origin, ...(cookie ? { Cookie: cookie } : {}) },
    body: data && encodeForm(data),
  }));
  async function login(email: string) {
    const result = await visit('/anmelden', '', { email, password:'synthetic-event-name' });
    assert.equal(result.status, 303);
    return result.headers.getSetCookie()[0].split(';')[0];
  }
  const dispo = await login(admin.email);
  const staff = await login(owner.email);
  const formContext = profileFormContext(await (await visit('/dispo', dispo)).text());
  const form = { event:10, revision:1, title:'Stadtfest Nord', location:'Halle Nord', instructions:'Tor 2', formContext };
  const path = '/dispo/einsatz-korrigieren';
  const labels = async () => (await pool.query(`${shiftQuery} ORDER BY s.id`)).rows
    .map(row => [row.id, row.event_title, row.location, row.instructions]);
  const before = await labels();
  const originalAssignments = (await pool.query('SELECT * FROM responses ORDER BY shift,person')).rows;

  assert.equal((await visit(path, dispo, form)).status,303);
  assert.deepEqual(await labels(), [
    [11,'Stadtfest West','Archivhalle','Archivtür'], [12,'Stadtfest Nord','Halle Nord','Tor 2'],
    [13,'Stadtfest West','Halle West','Tor 1'], [14,'Stadtfest Nord','Halle Nord','Tor 2'],
  ]);
  assert.equal(before[0][1],'Stadtfest West');
  await pool.query("UPDATE shifts SET starts='2020-07-02T10:00:00Z',ends='2020-07-02T12:00:00Z' WHERE id=12");
  assert.equal((await visit(path, dispo, {...form, revision:2, title:'Stadtfest Mitte', location:'Halle Mitte', instructions:'Tor 3'})).status,303);
  const corrected = await labels();
  assert.deepEqual(corrected, [
    [11,'Stadtfest West','Archivhalle','Archivtür'], [12,'Stadtfest Nord','Halle Nord','Tor 2'],
    [13,'Stadtfest West','Halle West','Tor 1'], [14,'Stadtfest Mitte','Halle Mitte','Tor 3'],
  ]);
  const beforeFailures = (await pool.query('SELECT * FROM events')).rows;
  for (const draft of [{revision:3,title:' '},{revision:3,title:'a'.repeat(121)},{revision:2,title:'Veraltet'}]) {
    const refused = await visit(path, dispo, {...form,...draft});
    assert.equal(refused.status,422);
    assert.match(await refused.text(), draft.revision === 2 ? /Der Einsatz hat sich geändert/ : /<input(?=[^>]*name="title")(?=[^>]*aria-invalid="true")[^>]*>/);
  }
  assert.equal((await visit(path, staff, {...form,revision:3,title:'Fremder Entwurf'})).status,404);
  assert.deepEqual((await pool.query('SELECT * FROM events')).rows,beforeFailures);
  assert.deepEqual(await labels(),corrected);
  assert.deepEqual((await pool.query('SELECT id,title,cents FROM shifts ORDER BY id')).rows, [
    {id:11,title:'Vorbereitung',cents:8000},{id:12,title:'Aufbau',cents:8100},
    {id:13,title:'Infostand',cents:8200},{id:14,title:'Abbau',cents:8300}]);
  assert.deepEqual((await pool.query('SELECT * FROM responses ORDER BY shift,person')).rows,originalAssignments);
  assert.equal(beforeFailures[0].reference,'MUSTER-001');

  handler = startHandler();
  assert.deepEqual(await labels(),corrected);
  const list = await (await visit('/dispo/verlauf/10', dispo)).text();
  assert.match(list,/Stadtfest Mitte/);
  assert.match(list,/Damals unter „Stadtfest West“/);
  assert.match(list,/Damals unter „Stadtfest Nord“/);
  const history = await (await visit('/rueckmeldungen/verlauf', staff)).text();
  assert.match(history,/Stadtfest West · Vorbereitung/);
  assert.match(history,/Stadtfest Nord · Aufbau/);
  const cancelled = await (await visit('/schichten/13', staff)).text();
  assert.match(cancelled,/Stadtfest West/);
  const upcoming = await (await visit('/schichten/14', staff)).text();
  assert.match(upcoming,/Stadtfest Mitte/);

  const temp = await mkdtemp(join(tmpdir(),'crew-event-name-'));
  t.after(async () => rm(temp,{recursive:true,force:true}));
  const output = join(temp,'export');
  const result = Bun.spawnSync([process.execPath,'run','people','export',owner.email,output], {
    env:{ ...process.env, DATABASE_URL:url }, stdout:'pipe', stderr:'pipe',
  });
  assert.equal(result.exitCode,0,result.stderr.toString());
  const profile = JSON.parse(await readFile(join(output,'profil.json'),'utf8'));
  assert.deepEqual(profile.responses.map((row: {shift_id:number;event_title:string}) => [row.shift_id,row.event_title]),
    [[11,'Stadtfest West'],[12,'Stadtfest Nord'],[14,'Stadtfest Mitte']]);
  assert.equal(profile.invitations[0].event_title,'Stadtfest West');
});
