import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCrewHandler } from '../src/server/request';
import { migrate } from '../src/server/schema';
import { webConfig } from '../src/server/web-config';
import { createTestDatabase, encodeForm, seedPerson, type FormFields } from './runtime';

test('Migration 9 ergänzt den Desk-Bezug und erhält Einladungen, Rücknahmen und Einsatzreferenzen', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const person = await seedPerson(pool, 'mira@example.test', 'Mira Muster', 'synthetic-desk-migration-password');
  await pool.query(`DROP TABLE event_desk_projects;
    ALTER TABLE shifts DROP COLUMN predecessor;
    DROP TABLE placement_decisions;
    DROP TABLE IF EXISTS actual_shift_times; ALTER TABLE shifts DROP COLUMN IF EXISTS locked_event_title; ALTER TABLE qualification_requests DROP COLUMN IF EXISTS pdf_required; DROP TABLE IF EXISTS unavailable_days; ALTER TABLE people DROP COLUMN IF EXISTS unavailable_revision; DROP TABLE public_advertisements; DROP TABLE advertisement_portals; DROP TABLE advertisement_approvals; DROP TABLE advertisement_drafts; ALTER TABLE shifts DROP COLUMN IF EXISTS calendar_uid, DROP COLUMN IF EXISTS calendar_updated_at; DELETE FROM crew_schema WHERE version>=9;
    INSERT INTO events(id,title,location,reference) VALUES (10,'Aufbau','Halle','Alt-10');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    VALUES (11,10,'Aufbau','2099-01-03T11:00:00.000Z','2099-01-03T12:00:00.000Z',2,8000,'[]','[]','invite'),
      (12,10,'Einlass','2099-01-03T12:00:00.000Z','2099-01-03T13:00:00.000Z',2,8000,'[]','[]','pool');`);
  await pool.query(`INSERT INTO invitations(shift,person,declined_at) VALUES (11,$1,'2098-12-01T10:00:00.000Z')`, [person.id]);
  await pool.query(`INSERT INTO responses (shift,person,status,answers,withdrawn_from)
    VALUES (12,$1,'withdrawn','[]','assigned')`, [person.id]);
  const invitations = (await pool.query('SELECT * FROM invitations')).rows;
  const replies = (await pool.query('SELECT * FROM responses')).rows;
  await migrate(pool);
  await migrate(pool);
  assert.deepEqual((await pool.query('SELECT version FROM crew_schema ORDER BY version')).rows.map(row => row.version),
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21]);
  assert.deepEqual((await pool.query('SELECT * FROM invitations')).rows, invitations);
  assert.deepEqual((await pool.query('SELECT * FROM responses')).rows, replies);
  assert.deepEqual((await pool.query('SELECT reference FROM events WHERE id=10')).rows, [{ reference: 'Alt-10' }]);
  assert.equal((await pool.query('SELECT event FROM event_desk_projects')).rowCount, 0);
});

test('Dispo übernimmt einen geprüften Desk-Bezug über die wiederholbare Einsatzanlage', async t => {
  const {pool,close}=await createTestDatabase();
  t.after(close);
  const old=process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET='synthetic-desk-preview-signing-secret';
  t.after(() => {
    if (old===undefined) delete process.env.CREW_AUTH_SECRET;
    else process.env.CREW_AUTH_SECRET=old;
  });
  const id='9e3dc115-8c95-4b2f-a248-83d0c2d7adce';
  const missingId='9e3dc115-8c95-4b2f-a248-83d0c2d7adcf';
  const token='synthetic-desk-read-token';
  const origin='http://127.0.0.1:41768';
  const password='synthetic-desk-project-login';
  let escaped=0;
  let calls=0;
  let mode='project';
  const other=Bun.serve({hostname:'127.0.0.1',port:0,fetch() {
    escaped++;
    return Response.json({});
  }});
  t.after(() => other.stop(true));
  const desk=Bun.serve({hostname:'127.0.0.1',port:0,fetch(request) {
    calls++;
    assert.equal(request.method,'GET');
    assert.equal(request.headers.get('authorization'),'Bearer '+token);
    const path=new URL(request.url).pathname;
    if (path==='/api/v1/projects/'+missingId) return new Response(null,{status:503});
    assert.equal(path,'/api/v1/projects/'+id);
    if (mode==='redirect') return Response.redirect(other.url.href);
    if (mode==='missing') return new Response(null,{status:404});
    if (mode==='unauthorized') return new Response(null,{status:403});
    if (mode==='offline') return new Response(null,{status:503});
    return Response.json({id,name:mode==='long' ? 'Überlanger Desk-Name '.repeat(8).trim() : 'Büroinstallation',
      due:mode==='long' ? null : '2032-05-17T00:00:00.000Z',notes:'Nicht übernehmen'});
  }});
  t.after(() => desk.stop(true));
  const handle=createCrewHandler(pool,pool,webConfig({
    CREW_ORIGIN:origin,CREW_DESK_ORIGIN:desk.url.origin,CREW_DESK_READ_TOKEN:token,
  }));
  function visit(path: string,cookie?: string,data?: FormFields) {
    return handle(new Request(origin+path,{
      method:data ? 'POST' : 'GET',body:data && encodeForm(data),headers:{Origin:origin,Cookie:cookie ?? ''},
    }));
  }
  async function account(email: string,role: 'admin' | 'staff') {
    await seedPerson(pool,email,'Musterkonto',password,role);
    const signed=await visit('/anmelden',undefined,{email,password});
    assert.equal(signed.status,303);
    return signed.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
  }
  const admin=await account('dispo@example.test','admin');
  const staff=await account('personal@example.test','staff');
  function formFrom(html: string) {
    const form=/<form[^>]+action="\/dispo\/einsatz"[^>]*>[^]*?<\/form>/.exec(html)?.[0];
    assert.ok(form);
    const fields: FormFields={};
    for (const key of ['formContext','creationRequest','deskOrigin','deskProject','deskTitle','deskProof']) {
      const match=new RegExp('name="'+key+'" value="([^"]*)"').exec(form);
      if (match) fields[key]=match[1];
    }
    assert.ok(fields.formContext);
    return fields;
  }
  const initial=formFrom(await (await visit('/dispo',admin)).text());
  const preview=(link: string,cookie=admin) => visit('/dispo/desk-projekt',cookie,{deskLink:link,formContext:initial.formContext});
  const link=desk.url.origin+'/#projects/'+id;
  assert.equal((await preview(link,staff)).status,422);
  assert.equal((await preview(other.url.origin+'/#projects/'+id)).status,422);
  assert.equal((await visit('/dispo/desk-projekt',admin,{deskLink:link,formContext:'stale'})).status,422);
  const tooLong=await preview(link+'a'.repeat(601));
  assert.equal(tooLong.status,422);
  const tooLongHtml=await tooLong.text();
  assert.match(tooLongHtml,/aria-invalid="true"[^>]+name="deskLink"/);
  assert.match(tooLongHtml,/Erlaubt sind bis zu 600 Zeichen/);
  assert.equal(calls,0);
  for (const [failure,expected] of [['redirect',/nicht abgerufen/],['missing',/nicht gefunden/],
    ['unauthorized',/keinen Lesezugriff/],['offline',/nicht abgerufen/]] as const) {
    mode=failure;
    const response=await preview(link);
    assert.equal(response.status,422);
    const html=await response.text();
    assert.match(html,expected);
    assert.doesNotMatch(html,new RegExp(token));
  }
  assert.equal(escaped,0);
  mode='project';
  const first=await preview(link);
  assert.equal(first.status,200);
  const firstHtml=await first.text();
  assert.match(firstHtml,/data-entry-focus="true">Desk-Projekt <strong>Büroinstallation/);
  assert.match(firstHtml,/<input\b(?=[^>]*\bname="title")(?=[^>]*\bvalue="Büroinstallation")[^>]*>/);
  assert.doesNotMatch(firstHtml,/Nicht übernehmen|2032-05-17|synthetic-desk-read-token/);
  const draftInput={title:'Einsatz vor Ort',location:'Musterhalle',reference:'Lokal-17',instructions:'Treffpunkt Tor 4\nMaterial liegt bereit.'};
  const filledPreview=await visit('/dispo/desk-projekt',admin,{...draftInput,deskLink:link,formContext:initial.formContext});
  assert.equal(filledPreview.status,200);
  function assertDraft(html: string) {
    assert.match(html,/<input\b(?=[^>]*\bname="title")(?=[^>]*\bvalue="Einsatz vor Ort")[^>]*>/);
    assert.match(html,/<input\b(?=[^>]*\bname="location")(?=[^>]*\bvalue="Musterhalle")[^>]*>/);
    assert.match(html,/<input\b(?=[^>]*\bname="reference")(?=[^>]*\bvalue="Lokal-17")[^>]*>/);
    assert.match(html,/<textarea\b[^>]*\bname="instructions"[^>]*>Treffpunkt Tor 4\nMaterial liegt bereit\.<\/textarea>/);
  }
  const filledHtml=await filledPreview.text();
  assertDraft(filledHtml);
  const form=formFrom(filledHtml);
  const data={...form,...draftInput};
  const failedPreview=await visit('/dispo/desk-projekt',admin,{...data,deskLink:desk.url.origin+'/#projects/'+missingId});
  assert.equal(failedPreview.status,422);
  const failedHtml=await failedPreview.text();
  assertDraft(failedHtml);
  assert.match(failedHtml,/Das Desk-Projekt konnte nicht abgerufen werden/);
  const manual=formFrom(failedHtml);
  assert.equal(manual.deskProof,undefined);
  assert.equal(manual.deskProject,undefined);
  assert.notEqual(manual.creationRequest,form.creationRequest);
  assert.equal((await pool.query('SELECT id FROM events')).rowCount,0);
  assert.equal((await visit('/dispo/einsatz',admin,{...data,deskProject:'0'.repeat(36)})).status,422);
  const invalid=await visit('/dispo/einsatz',admin,{...data,location:''});
  assert.equal(invalid.status,422);
  assert.equal(formFrom(await invalid.text()).deskProof,form.deskProof);
  assert.equal((await pool.query('SELECT id FROM events')).rowCount,0);
  const stored=await visit('/dispo/einsatz',admin,data);
  assert.equal(stored.status,303);
  mode='offline';
  const previousCalls=calls;
  assert.equal((await visit('/dispo/einsatz',admin,data)).headers.get('location'),stored.headers.get('location'));
  for (const [key, value] of [['deskProof', undefined], ['deskProject', '0'.repeat(36)]] as const) {
    const changed: FormFields = { ...data };
    if (value === undefined) delete changed[key];
    else changed[key] = value;
    const failure = await visit('/dispo/einsatz', admin, changed);
    assert.equal(failure.status, 422);
    const html = await failure.text();
    assert.match(html, /bereits angelegt/);
    assert.ok(html.includes('href="' + stored.headers.get('location') + '">Zum vorhandenen Einsatz</a>'));
  }
  assert.equal(calls,previousCalls);
  const event=Number(stored.headers.get('location')!.split('-').at(-1));
  assert.equal((await visit('/dispo/einsatz-referenz',admin,{event,revision:1,reference:'Korrigiert',formContext:initial.formContext})).status,303);
  const changedSince = await visit('/dispo/einsatz', admin, data);
  assert.equal(changedSince.status, 422);
  assert.match(await changedSince.text(), /Abweichend vom aktuell gespeicherten Einsatz: Referenz/);
  const sameAsCurrent = await visit('/dispo/einsatz', admin, { ...data, reference: 'Korrigiert' });
  assert.equal(sameAsCurrent.headers.get('location'), stored.headers.get('location'));
  assert.equal(calls, previousCalls);
  assert.deepEqual((await pool.query('SELECT title,location,reference,origin,project FROM events JOIN event_desk_projects ON event=id')).rows,
    [{title:'Einsatz vor Ort',location:'Musterhalle',reference:'Korrigiert',origin:desk.url.origin,project:id}]);
  mode='long';
  const second=await preview(link+'/planning');
  assert.equal(second.status,200);
  const secondHtml=await second.text();
  assert.match(secondHtml,/länger als 120 Zeichen/);
  assert.match(secondHtml,/Bereits verknüpft mit/);
  assert.notEqual(formFrom(secondHtml).creationRequest, form.creationRequest);
  assert.equal((await visit('/dispo/einsatz',admin,{...formFrom(secondHtml),title:'Zweiter Einsatz',location:'Musterhalle'})).status,303);
  mode='offline';
  const manualStored=await visit('/dispo/einsatz',admin,{...manual,...draftInput});
  assert.equal(manualStored.status,303);
  assert.notEqual(manualStored.headers.get('location'),stored.headers.get('location'));
  assert.equal((await visit('/dispo/einsatz',admin,{...manual,...draftInput})).headers.get('location'),manualStored.headers.get('location'));
  assert.equal((await pool.query('SELECT id FROM events')).rowCount,3);
  assert.equal((await pool.query('SELECT event FROM event_desk_projects')).rowCount,2);
  assert.equal((await pool.query('SELECT id FROM shifts')).rowCount,0);
});
