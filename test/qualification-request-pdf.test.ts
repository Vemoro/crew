import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixturePdf } from '../scripts/browser-evidence';
import { createCrewHandler } from '../src/server/request';
import { migrate, schemaStatus } from '../src/server/schema';
import { webConfig } from '../src/server/web-config';
import { createTestDatabase, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

test('Eine neue PDF ist bis zur Prüfung verpflichtend und die Auswahl gilt je Nachforderung', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const password = 'synthetic-request-pdf-password';
  const owner = await seedPerson(pool, 'mira@example.test', 'Mira Nord', password);
  const other = await seedPerson(pool, 'noa@example.test', 'Noa West', password);
  await seedPerson(pool, 'dispo@example.test', 'Musterdispo', password, 'admin');
  const origin = 'http://127.0.0.1:8080';
  const config = webConfig({ CREW_ORIGIN: origin });
  function startHandler() {
    const saved = process.env.CREW_AUTH_SECRET;
    process.env.CREW_AUTH_SECRET = 'synthetic-crew-requested-pdf-auth-secret';
    try { return createCrewHandler(pool, pool, config); }
    finally {
      if (saved === undefined) delete process.env.CREW_AUTH_SECRET;
      else process.env.CREW_AUTH_SECRET = saved;
    }
  }
  let handler = startHandler();

  await pool.query(`ALTER TABLE shifts DROP COLUMN IF EXISTS locked_event_title; ALTER TABLE qualification_requests DROP COLUMN pdf_required;
    DROP TABLE public_advertisements; DROP TABLE advertisement_portals; DROP TABLE advertisement_approvals; DROP TABLE advertisement_drafts; ALTER TABLE shifts DROP COLUMN IF EXISTS calendar_uid, DROP COLUMN IF EXISTS calendar_updated_at; DELETE FROM crew_schema WHERE version>=15`);
  await pool.query(`INSERT INTO qualification_requests(person,name,note,state)
    VALUES ($1,'alt','Synthetische Altaufgabe','open')`, [owner.id]);
  assert.equal(await schemaStatus(pool), 'pending');
  await migrate(pool);
  await migrate(pool);
  assert.deepEqual((await pool.query('SELECT name,pdf_required FROM qualification_requests')).rows,
    [{ name:'alt', pdf_required:false }]);
  assert.equal(await schemaStatus(pool), 'ready');

  await pool.query(`INSERT INTO qualifications(id,person,name,valid_until,verified,evidence)
    VALUES (1,$1,'funk','2099-01-03',1,$2)`, [owner.id,Buffer.from('%PDF-1.7 Original')]);

  const visit = (path: string, cookie = '', data?: FormFields | FormData) => handler(new Request(origin + path, {
    method: data ? 'POST' : 'GET', headers: { Origin: origin, ...(cookie ? { Cookie: cookie } : {}) },
    body: data instanceof FormData || !data ? data : encodeForm(data),
  }));
  async function login(email: string) {
    const result = await visit('/anmelden', '', { email, password });
    assert.equal(result.status, 303);
    return result.headers.getSetCookie()[0].split(';')[0];
  }
  const staff = await login('mira@example.test');
  const foreign = await login('noa@example.test');
  const dispo = await login('dispo@example.test');
  const adminContext = profileFormContext(await (await visit('/dispo', dispo)).text());
  const oldForm = await (await visit('/?nachweis=1', staff)).text();
  const staffContext = profileFormContext(oldForm);
  assert.match(oldForm, /Vorhandene PDF behalten/);

  const request = (name: string, pdfRequired = '') => visit('/dispo/nachforderung', dispo,
    { person: owner.id, name, note: 'Synthetische Bescheinigung', formContext: adminContext, pdfRequired });
  assert.equal((await request('funk', 'yes')).status, 303);
  assert.equal((await request('erstversorgung', 'yes')).status, 303);
  assert.equal((await visit('/dispo/nachforderung', staff,
    { person: other.id, name:'funk', note:'Unerlaubte Anforderung', pdfRequired:'yes', formContext:staffContext })).status, 404);
  handler = startHandler();
  assert.match(await (await visit('/?nachweis=1', staff)).text(), /PDF erforderlich/);
  assert.doesNotMatch(await (await visit('/', foreign)).text(), /Synthetische Bescheinigung|PDF erforderlich/);

  const form = (data: FormFields, contents?: string) => {
    const result = new FormData();
    for (const [key, value] of Object.entries(data)) result.set(key, String(value));
    if (contents) result.set('evidence', new Blob([contents], {type:'application/pdf'}), 'neu.pdf');
    return result;
  };
  const draft = { name:'funk', qualification:1, revision:1, confirmReplacement:'yes', validUntil:'2099-09-01', formContext:staffContext };
  const readState = async () => ({
    data: (await pool.query('SELECT * FROM qualifications WHERE person=$1 ORDER BY id',[owner.id])).rows,
    requests: (await pool.query('SELECT * FROM qualification_requests WHERE person=$1 ORDER BY name',[owner.id])).rows,
  });
  const original = await readState();
  const missing = await visit('/qualifikation', staff, form({ ...draft, keepEvidence:'yes' }));
  assert.equal(missing.status, 422);
  assert.match(await missing.text(), /Reiche für diese Nachforderung eine neue PDF ein/);
  const invalid = await visit('/qualifikation', staff, form(draft, 'Keine PDF'));
  assert.equal(invalid.status, 422);
  assert.match(await invalid.text(), /Die Datei ist keine PDF-Datei/);
  const manual = await visit('/qualifikation', staff, form({ name:'Erstversorgung', formContext:staffContext }));
  assert.equal(manual.status,422);
  const retry = await manual.text();
  assert.match(retry,/Für diese Nachforderung ist eine neue PDF bis 2 MB erforderlich/);
  assert.doesNotMatch(retry,/Optional, bis 2 MB/);
  assert.deepEqual(await readState(), original);

  const newPdf = fixturePdf().toString();
  assert.equal((await visit('/qualifikation', staff, form(draft,newPdf))).status, 303);
  const submitted = await readState();
  assert.equal(submitted.data[0].evidence.toString(),newPdf);
  assert.equal(submitted.data[0].revision,2);
  assert.equal(submitted.requests.find(row => row.name === 'funk').state,'submitted');
  assert.equal((await visit('/qualifikation', staff, form({...draft, revision:2,keepEvidence:'yes'}))).status,422);
  assert.deepEqual(await readState(),submitted);
  const stale = await visit('/qualifikation', staff, form(draft, 'Keine PDF'));
  assert.equal(stale.status,422);
  const fallback = await stale.text();
  assert.match(fallback,/Der Nachweis hat sich geändert/);
  assert.doesNotMatch(fallback,/Für diese Nachforderung ist eine neue PDF bis 2 MB erforderlich/);
  assert.deepEqual(await readState(),submitted);

  const foreignContext = profileFormContext(await (await visit('/', foreign)).text());
  assert.equal((await visit('/qualifikation', foreign, form({name:'erstversorgung',formContext:foreignContext}))).status,303);
  assert.deepEqual(await readState(),submitted);
  assert.equal((await visit('/qualifikation',staff,form({name:'erstversorgung',formContext:staffContext},newPdf))).status,303);
  assert.equal((await visit('/qualifikation',staff,form({name:'alt',formContext:staffContext}))).status,303);
  assert.equal((await visit('/qualifikation',staff,form({name:'unabhängig',formContext:staffContext}))).status,303);

  assert.equal((await visit('/qualifikation',staff,form({...draft,revision:2,validUntil:'2000-09-01'},newPdf))).status,303);
  assert.equal((await visit('/dispo/nachweis',dispo,{qualification:1,revision:3,formContext:adminContext})).status,303);
  const expired = await readState();
  assert.equal(expired.requests.find(row => row.name === 'funk').state,'replacement_required');
  assert.equal((await visit('/qualifikation',staff,form({...draft,revision:4,keepEvidence:'yes'}))).status,422);
  assert.deepEqual(await readState(),expired);
  assert.equal((await visit('/qualifikation',staff,form({...draft,revision:4},newPdf))).status,303);
  assert.equal((await visit('/dispo/nachweis',dispo,{qualification:1,revision:5,formContext:adminContext})).status,303);
  assert.equal((await request('funk')).status,303);
  const reopened = await readState();
  assert.equal(reopened.requests.find(row => row.name === 'funk').pdf_required,false);
  assert.equal(reopened.requests.find(row => row.name === 'funk').state,'open');
  assert.equal((await visit('/qualifikation',staff,form({...draft,revision:6,keepEvidence:'yes'}))).status,303);

  assert.equal((await request('einweisung', 'yes')).status,303);
  const withdrawal = { person:owner.id, name:'einweisung', revision:1, formContext:adminContext };
  assert.equal((await visit('/dispo/nachforderung-zuruecknehmen',dispo,withdrawal)).status,303);
  assert.equal((await request('einweisung')).status,303);
  assert.equal((await visit('/qualifikation',staff,form({name:'einweisung',formContext:staffContext}))).status,303);
});
