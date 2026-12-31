import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeTransaction } from '../src/server/db';
import { createReadinessHandler } from '../src/server/readiness';
import { createCrewHandler } from '../src/server/request';
import { migrate } from '../src/server/schema';
import { webConfig } from '../src/server/web-config';
import { currentPlacementRevision, createTestDatabase, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

const route = '/dispo/nachfolgetermin';
const origin = 'http://127.0.0.1:41781';
const window = { starts: '2099-01-04T10:00', ends: '2099-01-04T14:00' };
const later = { starts: '2099-01-05T10:00', ends: '2099-01-05T14:00' };

function inputs(html: string) {
  const form = html.match(/<form\b[^>]*action="\/dispo\/nachfolgetermin"[^>]*>[\s\S]*?<\/form>/)?.[0];
  assert.ok(form, 'Gerendertes Nachfolgeformular');
  const entities: Record<string, string> = { '&amp;':'&', '&quot;':'"', '&#x27;':"'", '&lt;':'<', '&gt;':'>' };
  return Object.fromEntries([...form.matchAll(/<input\b[^>]*name="([^"]+)"[^>]*value="([^"]*)"/g)]
    .map(([, name, value]) => [name, value.replace(/&(?:amp|quot|#x27|lt|gt);/g, entity => entities[entity])]));
}

test('Nachfolgeschichten verbinden sichere Rücknahme, Bestätigung und getrennten Personalzugriff', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const previous = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = 'synthetic-shift-replacement-secret';
  t.after(() => {
    if (previous === undefined) delete process.env.CREW_AUTH_SECRET;
    else process.env.CREW_AUTH_SECRET = previous;
  });
  const handler = createCrewHandler(pool, pool, webConfig({ CREW_ORIGIN: origin }), 'Europe/Berlin');
  const password = 'synthetic-shift-replacement-password';
  const dispo = await seedPerson(pool, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
  const expiringAdmin = await seedPerson(pool, 'ablauf@example.test', 'Dispo Ablauf', password, 'admin');
  const mira = await seedPerson(pool, 'mira@example.test', 'Mira Nord', password);
  const kim = await seedPerson(pool, 'kim@example.test', 'Kim West', password);
  const noa = await seedPerson(pool, 'noa@example.test', 'Noa Ost', password);
  await pool.query(`
    INSERT INTO events(id,title,location) VALUES (10,'Stadtfest West','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at,anonymous_assigned) VALUES
    (11,10,'Aufbau','2099-01-03T08:00:00Z','2099-01-03T12:00:00Z',2,8000,'[]','["Tor?"]','pool',NULL,1),
    (12,10,'Technik','2099-01-03T08:00:00Z','2099-01-03T12:00:00Z',2,9500,'[]','[]','invite',NULL,0),
    (13,10,'Probe Fehler','2099-01-03T08:00:00Z','2099-01-03T12:00:00Z',2,9500,'[]','[]','pool',NULL,0),
    (14,10,'Entwurf','2099-01-03T08:00:00Z','2099-01-03T12:00:00Z',2,9500,'[]','[]','draft',NULL,0),
    (15,10,'Bereits begonnen',(clock_timestamp()-interval '10 minutes')::text,
      (clock_timestamp()+interval '10 minutes')::text,2,9500,'[]','[]','pool',NULL,0),
    (16,10,'Alte Rücknahme','2099-01-03T08:00:00Z','2099-01-03T12:00:00Z',2,9500,'[]','[]','pool','2029-01-01T10:00:00Z',0),
    (17,10,'Alte Anforderung','2099-01-03T08:00:00Z','2099-01-03T12:00:00Z',2,9500,
      '[{"timing":"assign","name":"funk dienst "}]','[]','pool',NULL,0),
    (18,10,'Zwei Terminvorschläge','2099-01-03T08:00:00Z','2099-01-03T12:00:00Z',2,9500,'[]','[]','pool',NULL,0),
    (19,10,'Belegung ändert sich','2099-01-03T08:00:00Z','2099-01-03T12:00:00Z',3,9500,'[]','[]','pool',NULL,0),
    (20,10,'Sitzung läuft ab','2099-01-03T08:00:00Z','2099-01-03T12:00:00Z',3,9500,'[]','[]','pool',NULL,0);`);
  const pretty = JSON.stringify([{ name: 'funk', timing: 'assign' }], null, 2);
  await pool.query('UPDATE shifts SET requirements=$1 WHERE id=20',[pretty]);
  await pool.query(`INSERT INTO responses(shift,person,status,answers) VALUES
    (11,$1,'assigned','["Tor 4"]'),(11,$2,'interested','["Tor 2"]'),
    (19,$1,'assigned','[]'),(19,$2,'interested','[]')`, [mira.id,kim.id]);
  await pool.query('INSERT INTO invitations(shift,person) VALUES(12,$1)', [kim.id]);

  async function visit(path: string, expected: number | number[], cookie = '', data?: FormFields) {
    const response = await handler(new Request(origin + path, { method: data ? 'POST' : 'GET',
      body: data && encodeForm(data), headers: { Origin: origin, Cookie: cookie } }));
    const html = await response.text();
    assert.ok([expected].flat().includes(response.status),
      `${path}: ${response.status} · ${response.headers.get('Location') ?? html.slice(-1500)}`);
    return { html, status: response.status, location: response.headers.get('Location'),
      cookie: response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ') };
  }
  const login = async (email: string) => (await visit('/anmelden',303,'',{ email,password })).cookie;
  const admin = await login(dispo.email);
  const oldMember = await login(mira.email);
  const invited = await login(kim.email);
  const other = await login(noa.email);
  const context = profileFormContext((await visit('/dispo',200,admin)).html);
  const row = async (id: number) => (await pool.query('SELECT * FROM shifts WHERE id=$1',[id])).rows[0];
  const offers = (id: number) => pool.query('SELECT * FROM shifts WHERE predecessor=$1',[id]);
  const prepare = async (shift: number, times = window) =>
    visit(route,200,admin,{ shift,formContext:context,...times });
  const save = (form: FormFields, expected: number | number[], cookie = admin) => visit(route,expected,cookie,form);
  async function publish(id: number, audience: 'pool' | 'invite') {
    const revision = (await row(id)).placement_revision;
    await visit('/dispo/sichtbarkeit',303,admin,{ shift:id,revision,publishAudience:audience,formContext:context });
  }

  const start = await visit(route + '?schicht=11',200,admin);
  assert.match(start.html, /Nachfolgetermin vorbereiten/);
  const before = await row(11);
  const planned = await prepare(11);
  assert.match(planned.html, /Nachfolgetermin anlegen\?/);
  assert.match(planned.html, /Bisheriger Termin: 03\.01\.2099[\s\S]+Neuer Termin: 04\.01\.2099/);
  assert.match(planned.html, /Aktiver Pool[\s\S]+Offene Interessen \(1\)[\s\S]+2 von 2 Plätzen · 1 anonymisiert/);
  const stale = inputs(planned.html);
  const otherContext = profileFormContext((await visit('/',200,other)).html);
  await visit('/interesse',303,other,{ shift:11,replyRevision:0,answer:'Tor 3',formContext:otherContext });
  assert.equal((await row(11)).placement_revision,before.placement_revision);
  const staleResult = await save(stale,422);
  assert.match(staleResult.html, /Rückmeldungen haben sich geändert[\s\S]+Offene Interessen \(2\)/);
  assert.equal((await row(11)).cancelled_at,null);
  assert.equal((await offers(11)).rowCount,0);

  const fresh = inputs((await prepare(11)).html);
  const competing = inputs((await prepare(11,later)).html);
  const tampered = await save({...fresh,ends:'2099-01-04T15:00'},422);
  assert.match(tampered.html, /aktuellen Stand erneut/);
  const newSession = await login(dispo.email);
  assert.match((await save(fresh,422,newSession)).html,/früheren Sitzung/);
  assert.doesNotMatch((await save(fresh,422,other)).html,/Aufbau|Neuer Beginn/);
  await visit(route+'?schicht=11',404,other);
  const result = await Promise.all([save(fresh,303),save(fresh,303)]);
  assert.ok(result[0].location);
  assert.equal(result[1].location,result[0].location);
  assert.match((await save(competing,422)).html,/Gespeicherte Nachfolgeschicht[\s\S]+04\.01\.2099/);
  const [next] = (await offers(11)).rows;
  assert.equal((await offers(11)).rowCount,1);
  assert.deepEqual([next.visibility,next.cents,next.slots,next.questions,next.starts,next.anonymous_assigned],
    ['draft',8000,2,'["Tor?"]','2099-01-04T09:00:00.000Z',0]);
  assert.equal((await row(11)).starts,before.starts);
  assert.equal((await pool.query('SELECT id FROM shifts WHERE id=11 AND cancelled_at IS NOT NULL')).rowCount,1);
  assert.equal((await pool.query('SELECT shift FROM responses WHERE shift=$1',[next.id])).rowCount,0);
  const adminHome = await visit('/dispo',200,admin);
  assert.match(adminHome.html,new RegExp(`href="/dispo/schichten/11#shift-11">Vorgängerschicht #11`));
  assert.match((await visit('/dispo/schichten/11',200,admin)).html,new RegExp(`href="/dispo/schichten/${next.id}#shift-${next.id}">Nachfolgeschicht #${next.id}`));
  assert.doesNotMatch((await visit('/schichten/11',200,oldMember)).html,/Nachfolgeschicht ansehen|04\.01\.2099/);
  await visit('/schichten/'+next.id,404,oldMember);
  assert.match((await visit('/interesse',422,other,{shift:11,replyRevision:0,formContext:otherContext})).html,/nicht verfügbar/);
  assert.match((await visit('/dispo/einteilen',422,admin,{shift:11, placementRevision: await currentPlacementRevision(pool, 11),person:kim.id,revision:1,formContext:context})).html,/nicht mehr zur Besetzung/);
  await publish(next.id,'pool');
  assert.match((await visit('/schichten/11',200,oldMember)).html,/04\.01\.2099[\s\S]+Nachfolgeschicht ansehen/);
  await visit('/schichten/'+next.id,200,oldMember);

  const firstInvite = await prepare(12);
  assert.match(firstInvite.html,/Nur eingeladene Personen[\s\S]+Einladungen \(1\)[\s\S]+Kim West/);
  await visit('/dispo/einladen',303,admin,{shift:12,person:noa.id,revision:(await row(12)).placement_revision,formContext:context});
  assert.match((await save(inputs(firstInvite.html),422)).html,/Rückmeldungen haben sich geändert[\s\S]+Einladungen \(2\)/);
  assert.equal((await row(12)).cancelled_at,null);
  await save(inputs((await prepare(12)).html),303);
  const [inviteNext] = (await offers(12)).rows;
  await publish(inviteNext.id,'invite');
  await visit('/schichten/12',404,oldMember);
  assert.doesNotMatch((await visit('/schichten/12',200,invited)).html,/Nachfolgeschicht ansehen|04\.01\.2099/);
  await visit('/schichten/'+inviteNext.id,404,invited);
  await visit('/dispo/einladen',303,admin,{shift:inviteNext.id,person:kim.id,
    revision:(await row(inviteNext.id)).placement_revision,formContext:context});
  assert.match((await visit('/schichten/12',200,invited)).html,/04\.01\.2099[\s\S]+Nachfolgeschicht ansehen/);
  await visit('/schichten/'+inviteNext.id,200,invited);
  const invitation = (await pool.query('SELECT attempt FROM invitations WHERE shift=$1 AND person=$2',[inviteNext.id,kim.id])).rows[0].attempt;
  await visit('/dispo/einladung-zuruecknehmen',303,admin,{shift:inviteNext.id,person:kim.id,invitation,formContext:context});
  assert.doesNotMatch((await visit('/schichten/12',200,invited)).html,/Nachfolgeschicht ansehen|04\.01\.2099/);
  await visit('/schichten/'+inviteNext.id,404,invited);
  await pool.query('UPDATE people SET access_suspended=1 WHERE id=$1',[mira.id]);
  await visit('/schichten/11',303,oldMember);

  const proposals = [inputs((await prepare(18)).html), inputs((await prepare(18,later)).html)];
  const alternatives = await Promise.all(proposals.map(form => save(form,[303,422])));
  assert.deepEqual(alternatives.map(result => result.status).sort(),[303,422]);
  const winner = alternatives.findIndex(result => result.status === 303);
  const finalDate = winner === 0 ? '04.01.2099' : '05.01.2099';
  const remaining = await offers(18);
  assert.equal(remaining.rowCount,1);
  assert.match(alternatives[1 - winner].html,/Gespeicherte Nachfolgeschicht/);
  assert.ok(alternatives[1 - winner].html.includes(finalDate));

  const beforeAssignment = inputs((await prepare(19)).html);
  await visit('/dispo/einteilen',303,admin,{shift:19, placementRevision: await currentPlacementRevision(pool, 19),person:kim.id,revision:1,formContext:context});
  assert.match((await save(beforeAssignment,422)).html,/Rückmeldungen haben sich geändert[\s\S]+2 von 3 Plätzen/);
  const beforeRelease = inputs((await prepare(19)).html);
  await visit('/dispo/platz-freigeben',303,admin,{shift:19,person:kim.id,revision:1,formContext:context});
  assert.match((await save(beforeRelease,422)).html,/Rückmeldungen haben sich geändert[\s\S]+1 von 3 Plätzen/);
  await save(inputs((await prepare(19)).html),303);
  await visit('/dispo/platz-freigeben',422,admin,{shift:19,person:mira.id,revision:1,formContext:context});
  const successor = (await offers(19)).rows[0].id;
  assert.deepEqual((await pool.query('SELECT shift,decision FROM placement_decisions WHERE shift IN (19,$1) ORDER BY id',[successor])).rows,
    [{ shift:19, decision:'assigned' }, { shift:19, decision:'released' }]);

  for (const shift of [14,15,16]) {
    const denied = await visit(route,422,admin,{shift,formContext:context,...window});
    assert.match(denied.html,/kein Nachfolgetermin/);
    assert.equal((await offers(shift)).rowCount,0);
  }
  const invalidWindow = await visit(route,422,admin,{shift:13,formContext:context,starts:window.ends,ends:window.starts});
  assert.match(invalidWindow.html,/Ende muss nach dem Beginn liegen/);
  const unchanged = await visit(route,422,admin,{shift:13,formContext:context,starts:'2099-01-03T09:00',ends:'2099-01-03T13:00'});
  assert.match(unchanged.html,/abweichenden Beginn oder ein abweichendes Ende/);
  assert.match((await visit(route,422,admin,{shift:17,formContext:context,...window})).html,/älteren Qualifikationsbezeichnungen/);
  const legacy = await row(17);
  const sameLegacy = await visit(route,422,admin,{shift:17,formContext:context,...window,apply:'',assign:'funk dienst '});
  assert.match(sameLegacy.html,/data-error-line="1"[\s\S]+Korrigiere diese ältere Qualifikationsbezeichnung/);
  const corrected = await visit(route,200,admin,{shift:17,formContext:context,...window,apply:'',assign:'Funkdienst'});
  assert.match(corrected.html,/Korrigierte Qualifikationen: funkdienst/);
  const correctedFields = inputs(corrected.html);
  await save({...correctedFields,replacementRequirements:'[]'},422);
  assert.equal((await offers(17)).rowCount,0);
  await save(correctedFields,303);
  assert.equal((await row(17)).requirements,legacy.requirements);
  assert.deepEqual(JSON.parse((await offers(17)).rows[0].requirements),[{name:'funkdienst',timing:'assign'}]);
  const valid = inputs((await prepare(13)).html);
  const original = await row(13);
  const eventBefore = (await pool.query('SELECT revision FROM events WHERE id=10')).rows[0].revision;
  await pool.query('ALTER TABLE shifts ADD CONSTRAINT replacement_test_fault CHECK (predecessor IS DISTINCT FROM 13)');
  await save(valid,500);
  assert.deepEqual(await row(13),original);
  assert.equal((await offers(13)).rowCount,0);
  assert.equal((await pool.query('SELECT revision FROM events WHERE id=10')).rows[0].revision,eventBefore);
  await pool.query('ALTER TABLE shifts DROP CONSTRAINT replacement_test_fault');
  await save(valid,303);
  assert.equal((await offers(13)).rowCount,1);

  const expiringCookie = await login(expiringAdmin.email);
  const sessionContext = profileFormContext((await visit('/dispo',200,expiringCookie)).html);
  const expiringPreview = await visit(route,200,expiringCookie,{shift:20,formContext:sessionContext,...window});
  const expiringForm = inputs(expiringPreview.html);
  assert.equal(expiringForm.replacementRequirements,JSON.stringify(JSON.parse(pretty)));
  let queued: ReturnType<typeof save> | undefined;
  await writeTransaction(pool, async db => {
    const { rows: [{ pid }] } = await db.query('SELECT pg_backend_pid() AS pid');
    queued = save(expiringForm,422,expiringCookie);
    void queued.catch(() => undefined);
    const deadline = Date.now() + 3000;
    for (;;) {
      const { rows: [{ blocked }] } = await db.query(`SELECT EXISTS (SELECT 1 FROM pg_stat_activity
        WHERE wait_event='advisory' AND $1=ANY(pg_blocking_pids(pid))) AS blocked`, [pid]);
      if (blocked) break;
      assert.ok(Date.now() < deadline, 'Die Bestätigung muss auf die gemeinsame Schreibsperre warten.');
      await Bun.sleep(20);
    }
    await db.query('UPDATE auth_sessions SET "expiresAt"=clock_timestamp() WHERE "userId"=$1', [expiringAdmin.auth_id]);
  });
  assert.ok(queued);
  assert.match((await queued).html,/erneut als Dispo an/);
  assert.equal((await row(20)).cancelled_at,null);
  assert.equal((await offers(20)).rowCount,0);
  const renewed = await login(expiringAdmin.email);
  const renewedContext = profileFormContext((await visit('/dispo',200,renewed)).html);
  const renewedPreview = await visit(route,200,renewed,{shift:20,formContext:renewedContext,...window});
  await save(inputs(renewedPreview.html),303,renewed);
  assert.deepEqual(JSON.parse((await offers(20)).rows[0].requirements),JSON.parse(pretty));
});

test('Schema 11 erhält bestehende Schichten ohne Vorgänger und kann erneut migriert werden', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  await pool.query(`ALTER TABLE shifts DROP COLUMN predecessor;
    DROP TABLE placement_decisions;
    DROP TABLE IF EXISTS actual_shift_times; ALTER TABLE shifts DROP COLUMN IF EXISTS locked_event_title; ALTER TABLE qualification_requests DROP COLUMN IF EXISTS pdf_required; DROP TABLE IF EXISTS unavailable_days; ALTER TABLE people DROP COLUMN IF EXISTS unavailable_revision; DROP TABLE public_advertisements; DROP TABLE advertisement_portals; DROP TABLE advertisement_approvals; DROP TABLE advertisement_drafts; ALTER TABLE shifts DROP COLUMN IF EXISTS calendar_uid, DROP COLUMN IF EXISTS calendar_updated_at; DELETE FROM crew_schema WHERE version>=11;
    INSERT INTO events(id,title,location) VALUES(10,'Stadtfest West','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
      VALUES(11,10,'Einlass','2099-01-03T08:00:00Z','2099-01-03T12:00:00Z',3,9500,'[]','[]','pool');`);
  await migrate(pool);
  await migrate(pool);
  assert.deepEqual((await pool.query('SELECT id,title,cents,visibility,predecessor FROM shifts')).rows,
    [{ id:11,title:'Einlass',cents:9500,visibility:'pool',predecessor:null }]);
  assert.equal((await pool.query('SELECT version FROM crew_schema WHERE version=11')).rowCount,1);
  const ready = createReadinessHandler(pool,pool,(body,status,headers) => new Response(body,{status,headers}));
  assert.equal((await ready('GET')).status,200);
  await pool.query('ALTER TABLE shifts DROP CONSTRAINT shifts_predecessor_key');
  assert.equal((await ready('GET')).status,500);
  await pool.query('ALTER TABLE shifts DROP COLUMN predecessor');
  assert.equal((await ready('GET')).status,500);
});
