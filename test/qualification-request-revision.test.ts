import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeTransaction } from '../src/server/db';
import { requestQualification, reviewQualification, withdrawQualificationRequest } from '../src/server/qualifications';
import { createHttpTest, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

for (const replacement of [false,true]) {
  test(`Aufgabenformular folgt der Nachforderungsrevision bei ${replacement ? 'Ersatz' : 'Anlage'}`, async t => {
    const { pool, start } = await createHttpTest(t);
    const password = 'synthetic-request-revision-test';
    const kim = await seedPerson(pool, 'kim@example.test', 'Kim Beispiel', password);
    const remi = await seedPerson(pool, 'remi@example.test', 'Remi Beispiel', password);
    await writeTransaction(pool, async db => {
      await requestQualification(db, kim.id, 'funk', 'Erster Auftrag');
      await requestQualification(db, remi.id, 'funk', 'Fremder Auftrag');
    });
    if (replacement) await pool.query(`INSERT INTO qualifications(id,person,name,valid_until,verified,evidence)
      VALUES (10,$1,'funk','2099-01-01',1,decode('255044462d312e37','hex'))`, [kim.id]);
    const origin = await start();

    function visit(path: string, cookie?: string, data?: FormFields | FormData) {
      return fetch(origin + path,{method:data ? 'POST' : 'GET',redirect:'manual',proxy:false,
        headers:{origin,...(cookie ? {Cookie:cookie} : {})},body:data instanceof FormData || !data ? data : encodeForm(data)});
    }
    async function login(email: string) {
      const result = await visit('/anmelden',undefined,{email,password});
      assert.equal(result.status,303);
      const cookie = result.headers.getSetCookie()[0]?.split(';')[0];
      assert.ok(cookie);
      return cookie;
    }
    async function prepared(cookie: string) {
      const html = await (await visit('/',cookie)).text();
      const task = /href="(\/\?nachforderung=[a-f0-9]{64}#qualifikation-einreichen)"/.exec(html)?.[1];
      assert.ok(task);
      const body = await (await visit(task,cookie)).text();
      const section = body.split('<section id="qualifikation-einreichen"')[1]?.split('</section>')[0] ?? '';
      const key = /name="requestKey" value="([^"]+)"/.exec(section)?.[1];
      const fields: FormFields = { formContext:profileFormContext(section) };
      if (key) fields.requestKey = key;
      return fields;
    }
    function submission(values: FormFields) {
      const form = new FormData();
      for (const [name,value] of Object.entries(values)) form.set(name,String(value));
      if (replacement) form.set('evidence',new Blob(['%PDF-1.7 Neu'],{type:'application/pdf'}),'beleg.pdf');
      return form;
    }
    async function snapshot() {
      return {
        qualifications:(await pool.query('SELECT * FROM qualifications ORDER BY id')).rows,
        requests:(await pool.query('SELECT * FROM qualification_requests ORDER BY person,name')).rows,
      };
    }
    async function neutral(cookie: string, data: FormData, returnLink = /href="\/#aufgaben">Zu den aktuellen Nachweisaufgaben/) {
      const before = await snapshot();
      const result = await visit('/qualifikation',cookie,data);
      assert.equal(result.status,422);
      const html = await result.text();
      assert.match(html,/Diese Nachforderung ist nicht mehr verfügbar\./);
      assert.match(html,returnLink);
      assert.deepEqual(await snapshot(),before);
    }

    const ownSession = await login(kim.email);
    const old = await prepared(ownSession);
    const input: FormFields = replacement ? {qualification:10,revision:1,confirmReplacement:'yes'} : {name:'Funk'};
    await writeTransaction(pool,async db => {
      await withdrawQualificationRequest(db,kim.id,'funk',1);
      await requestQualification(db,kim.id,'funk','Erster Auftrag');
    });
    await neutral(ownSession,submission({...old,...input}));
    const current = await prepared(ownSession);
    assert.ok(current.requestKey && current.requestKey !== old.requestKey);
    await neutral(ownSession,submission({...current,...input,requestKey:'kaputt'}));
    const invalidTarget: FormFields = replacement ? { qualification:'ungültig' } : { name:'' };
    await neutral(ownSession,submission({...current,...input,...invalidTarget}));
    const otherSession = await login(remi.email);
    const foreign = await prepared(otherSession);
    assert.ok(foreign.requestKey);
    await neutral(ownSession,submission({...current,...input,requestKey:foreign.requestKey}));
    await neutral(otherSession,submission({...current,...input}));
    await neutral(await login(kim.email),submission({...current,...input}));
    await pool.query("UPDATE people SET status='pending' WHERE id=$1",[remi.id]);
    await neutral(otherSession,submission({...current,...input}),/href="\/#bewerbungen">Zu meiner Bewerbung/);
    assert.match(await (await visit('/',otherSession)).text(),/id="bewerbungen"/);
    await writeTransaction(pool,db => withdrawQualificationRequest(db,kim.id,'funk',2));
    await neutral(ownSession,submission({...current,...input}));
    await writeTransaction(pool,db => requestQualification(db,kim.id,'funk','Dritter Auftrag'));
    const fresh = await prepared(ownSession);
    const badDate = await visit('/qualifikation',ownSession,submission({...fresh,...input,validUntil:'ungültig'}));
    assert.equal(badDate.status,422);
    assert.match(await badDate.text(),new RegExp(`name="requestKey" value="${fresh.requestKey}"`));
    const success = await visit('/qualifikation',ownSession,submission({...fresh,...input}));
    assert.equal(success.status,303);
    await neutral(ownSession,submission({...fresh,...input}));
    const after = await snapshot();
    assert.equal(after.requests.find(entry => entry.person === kim.id)?.state,'submitted');
    assert.equal(after.requests.find(entry => entry.person === remi.id)?.state,'open');
    if (replacement) {
      assert.equal(after.qualifications[0].id,10);
      assert.equal(after.qualifications[0].revision,2);
      assert.equal(after.qualifications[0].evidence.toString(),'%PDF-1.7 Neu');
    }
    const saved = after.qualifications.find(entry => entry.person === kim.id);
    await writeTransaction(pool,db => reviewQualification(db,saved.id,saved.revision,1,'2026-12-19'));
    await neutral(ownSession,submission({...fresh,...input}));
    const unattached = await visit('/qualifikation',ownSession,{name:'Hygiene',formContext:fresh.formContext});
    assert.equal(unattached.status,303);
  });
}
