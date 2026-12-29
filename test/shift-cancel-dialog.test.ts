import assert from 'node:assert/strict';
import { test } from 'node:test';
import { currentPlacementRevision, createHttpTest, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

test('Schichtrücknahme zeigt den bestätigten Platzstand und lehnt veraltete Bestätigungen ab', async t => {
  const { pool, start } = await createHttpTest(t);
  const password = 'synthetic-shift-cancel-confirmation';
  const adminUser = await seedPerson(pool,'dispo@example.test','Dispo Beispiel',password,'admin');
  const mira = await seedPerson(pool,'mira@example.test','Mira Beispiel',password);
  const kim = await seedPerson(pool,'kim@example.test','Kim Beispiel',password);
  await pool.query(`INSERT INTO events(id,title,location) VALUES (10,'Stadtfest Nord','Musterhalle'),(20,'Stadtfest Süd','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,anonymous_assigned,cents,requirements,questions,visibility) VALUES
      (11,10,'Einlass','2099-06-15T10:00:00Z','2099-06-15T12:00:00Z',3,1,8000,'[]','[]','pool'),
      (12,20,'Einlass','2099-06-16T10:00:00Z','2099-06-16T12:00:00Z',3,0,8000,'[]','[]','pool'),
      (13,10,'Einlass','2099-06-15T10:00:00Z','2099-06-15T12:00:00Z',2,1,0,'[]','[]','pool'),
      (14,10,'Einlass (Schicht #11)','2099-06-15T10:00:00Z','2099-06-15T12:00:00Z',2,0,0,'[]','[]','pool');`);
  await pool.query("INSERT INTO responses(shift,person,status,answers) VALUES (11,$1,'assigned','[]'),(11,$2,'interested','[]')",[mira.id,kim.id]);
  const origin = await start();
  async function visit(path: string, expected: number, cookie?: string, data?: FormFields) {
    const response = await fetch(origin+path, { method:data ? 'POST' : 'GET', redirect:'manual', proxy:false,
      headers:{ origin, ...(cookie ? { Cookie:cookie } : {}) }, body:data ? encodeForm(data) : undefined });
    const html = await response.text();
    assert.equal(response.status,expected,path);
    return { html, cookie:response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ') };
  }
  const login = async (email: string) => (await visit('/anmelden',303,undefined,{ email,password })).cookie;
  const admin = await login(adminUser.email);
  const nextSession = await login(adminUser.email);
  const staff = await login(kim.email);
  const cancelPath = '/dispo/schicht-zuruecknehmen';
  function dialog(html: string, id: number, count: string) {
    const found = new RegExp(`<dialog id="cancel-dispo-${id}"[^]*?</dialog>`).exec(html)?.[0];
    assert.ok(found);
    assert.match(found,new RegExp(count+' Plätzen besetzt'));
    assert.doesNotMatch(found,/Mira Beispiel|Kim Beispiel/);
    assert.match(html,new RegExp(`data-open-dialog="cancel-dispo-${id}" aria-label="Schicht zurücknehmen: [^"]+ · Schicht #${id}"`));
    const revision = /name="revision" value="([^"]+)"/.exec(found)?.[1];
    assert.ok(revision);
    return { html:found, fields:{ shift:id,revision,formContext:profileFormContext(found) } };
  }
  const page = (await visit('/dispo',200,admin)).html;
  const initial = dialog(page,11,'2 von 3');
  assert.match(initial.html,/Stadtfest Nord · Einlass · 15\.06\.2099, 12:00/);
  assert.match(initial.html,/bis 15\.06\.2099, 14:00/);
  assert.match(dialog(page,12,'0 von 3').html,/Stadtfest Süd · Einlass · 16\.06\.2099/);
  assert.match(dialog(page,13,'1 von 2').html,/Schicht #13/);
  assert.match(dialog(page,14,'0 von 2').html,/Einlass \(Schicht #11\)[^]*Schicht #14/);
  assert.match((await visit(cancelPath,422,nextSession,initial.fields)).html,/früheren Sitzung/);
  const reject = await visit(cancelPath,404,staff,initial.fields);
  assert.doesNotMatch(reject.html,/cancel-dispo-/);
  assert.doesNotMatch((await visit('/dispo',303,undefined)).html,/cancel-dispo-/);

  const context = initial.fields.formContext;
  await visit('/dispo/einteilen',303,admin,{ shift:11, placementRevision: await currentPlacementRevision(pool, 11),person:kim.id,revision:1,formContext:context });
  const increased = await visit(cancelPath,422,admin,initial.fields);
  assert.match(increased.html,/Die Schicht hat sich geändert/);
  assert.match(increased.html,/href="#shift-11">Zur Schicht mit der Fehlermeldung/);
  const higher = dialog(increased.html,11,'3 von 3');
  assert.notEqual(higher.fields.revision,initial.fields.revision);
  await visit('/dispo/platz-freigeben',303,admin,{ shift:11,person:mira.id,revision:1,formContext:context });
  const reduced = await visit(cancelPath,422,admin,higher.fields);
  assert.match(reduced.html,/href="#shift-11">Zur Schicht mit der Fehlermeldung/);
  const lower = dialog(reduced.html,11,'2 von 3');
  assert.notEqual(lower.fields.revision,higher.fields.revision);
  assert.equal((await pool.query('SELECT cancelled_at FROM shifts WHERE id=11')).rows[0].cancelled_at,null);
  assert.match((await visit('/',200,staff)).html,/Erwartete Vergütung<\/span><strong>80,00\s€/);
  await visit(cancelPath,303,admin,lower.fields);
  const results = (await pool.query("SELECT id,cancelled_at IS NOT NULL AS cancelled FROM shifts ORDER BY id")).rows;
  assert.deepEqual(results,[{id:11,cancelled:true},{id:12,cancelled:false},{id:13,cancelled:false},{id:14,cancelled:false}]);
  assert.match((await visit('/',200,staff)).html,/Erwartete Vergütung<\/span><strong>0,00\s€/);
});
