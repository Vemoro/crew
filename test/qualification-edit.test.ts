import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCrewHandler } from '../src/server/request';
import { webConfig } from '../src/server/web-config';
import { createTestDatabase, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

test('Vorhandene Nachweise werden nur nach Bestätigung ihres aktuellen Stands ersetzt', async t => {
  const { pool, close, url } = await createTestDatabase();
  t.after(close);
  const origin = 'http://127.0.0.1:8080';
  const secret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = 'synthetic-crew-evidence-replacement-secret';
  const handler = createCrewHandler(pool, pool, webConfig({ CREW_ORIGIN: origin }));
  if (secret === undefined) delete process.env.CREW_AUTH_SECRET;
  else process.env.CREW_AUTH_SECRET = secret;
  const password = 'synthetic-qualification-edit-password';
  const mira = await seedPerson(pool, 'mira@example.test', 'Mira Nord', password);
  await seedPerson(pool, 'leni@example.test', 'Leni West', password);
  await seedPerson(pool, 'dispo@example.test', 'Muster Dispo', password, 'admin');
  await pool.query(`INSERT INTO qualifications (id,person,name,valid_until,verified,evidence)
    VALUES (1,$1,'funk','2099-01-03',1,$2)`, [mira.id, Buffer.from('%PDF-1.7 Original')]);
  await pool.query(`INSERT INTO qualification_requests (person,name,note,state)
    VALUES ($1,'funk','Neuen Nachweis einreichen','open')`, [mira.id]);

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
  const other = await login('leni@example.test');
  const dispo = await login('dispo@example.test');
  async function snapshot() {
    return {
      qualifications: (await pool.query('SELECT * FROM qualifications ORDER BY id')).rows,
      requests: (await pool.query('SELECT * FROM qualification_requests ORDER BY person,name')).rows,
    };
  }
  const before = await snapshot();
  const profile = await (await visit('/', staff)).text();
  const formContext = profileFormContext(profile);
  assert.match(profile, /href="\/\?nachweis=1#nachweis-ersetzen"/);
  const upload = (values: FormFields, contents?: string) => {
    const form = new FormData();
    for (const [field, value] of Object.entries(values)) form.set(field, String(value));
    if (contents) form.set('evidence', new Blob([contents], { type: 'application/pdf' }), 'neu.pdf');
    return form;
  };
  const draft = { name: 'FuNk', validUntil: '2099-09-01', formContext };
  const duplicate = await visit('/qualifikation', staff, upload(draft, '%PDF-1.7 Neue Datei'));
  assert.equal(duplicate.status, 422);
  assert.match(await duplicate.text(), /Diese Qualifikation ist vorhanden/);
  assert.deepEqual(await snapshot(), before);

  const initial = await (await visit('/?nachweis=1', staff)).text();
  assert.match(initial, /Nachweis bearbeiten: funk/);
  assert.match(initial, /name="revision" value="1"/);
  assert.match(initial, /2099-01-03/);
  assert.match(initial, /Abbrechen/);
  assert.doesNotMatch(await (await visit('/?nachweis=1', other)).text(), /Nachweis bearbeiten: funk/);
  assert.equal((await visit('/qualifikation', staff, upload({ ...draft, qualification: 1, revision: 1 }, '%PDF-1.7 Keine Bestätigung'))).status, 422);
  const replacement = { ...draft, qualification: 1, revision: 1, confirmReplacement: 'yes' };
  const otherContext = profileFormContext(await (await visit('/', other)).text());
  assert.equal((await visit('/qualifikation', other, upload({ ...replacement, formContext: otherContext }, '%PDF-1.7 Fremde Datei'))).status, 422);
  assert.equal((await visit('/qualifikation', staff, upload(replacement))).status, 422);
  const invalid = await visit('/qualifikation', staff, upload(replacement, 'keine PDF'));
  assert.equal(invalid.status, 422);
  assert.match(await invalid.text(), /Die Datei ist keine PDF-Datei/);
  await visit('/', staff);
  assert.deepEqual(await snapshot(), before);

  const [a, b] = await Promise.all(['%PDF-1.7 Datei A', '%PDF-1.7 Datei B']
    .map(contents => visit('/qualifikation', staff, upload(replacement, contents))));
  assert.deepEqual([a.status, b.status].sort(), [303, 422]);
  const winner = a.status === 303 ? '%PDF-1.7 Datei A' : '%PDF-1.7 Datei B';
  const reviewed = await snapshot();
  assert.equal(reviewed.qualifications[0].revision, 2);
  assert.equal(reviewed.qualifications[0].verified, 0);
  assert.equal(reviewed.qualifications[0].valid_until, '2099-09-01');
  assert.equal(reviewed.qualifications[0].evidence.toString(), winner);
  assert.equal(reviewed.requests[0].state, 'submitted');
  const approveFunk = async (revision: number) => {
    const page = await (await visit(`/dispo?profil=${mira.id}`, dispo)).text();
    const form = Array.from(page.matchAll(/<form action="\/dispo\/nachweis"[^>]*>(.*?)<\/form>/gs))
      .find(([, fields]) => fields.includes('name="qualification" value="1"'));
    assert.ok(form);
    const context = profileFormContext(form[1]);
    return visit('/dispo/nachweis', dispo, { qualification: 1, revision, formContext: context });
  };
  assert.equal((await approveFunk(2)).status, 303);
  const latest = await snapshot();
  assert.equal(latest.requests[0].state, 'done');
  assert.equal((await visit('/qualifikation', staff, upload({ ...replacement, revision: 2 }, '%PDF-1.7 Alt'))).status, 422);
  assert.deepEqual(await snapshot(), latest);
  assert.equal((await visit('/qualifikation', staff, { name: 'Neue Qualifikation', formContext })).status, 303);
  assert.equal(await (await visit('/nachweis/1', staff)).text(), winner);
  const keep = { ...replacement, revision: 3, validUntil: '2099-12-01', keepEvidence: 'yes' };
  assert.equal((await visit('/qualifikation', staff, upload(keep, '%PDF-1.7 Andere Datei'))).status, 422);
  const dispoPage = await (await visit(`/dispo?profil=${mira.id}`, dispo)).text();
  const requestForm = /<form action="\/dispo\/nachforderung"[^>]*>(.*?)<\/form>/s.exec(dispoPage);
  assert.ok(requestForm);
  assert.equal((await visit('/dispo/nachforderung', dispo, {
    person: mira.id, name: 'Funk', note: 'Neues Ablaufdatum', formContext: profileFormContext(requestForm[1]),
  })).status, 303);
  assert.equal((await visit('/qualifikation', staff, keep)).status, 303);
  const retained = await snapshot();
  assert.equal(retained.qualifications[0].valid_until, '2099-12-01');
  assert.equal(retained.qualifications[0].revision, 4);
  assert.equal(retained.qualifications[0].verified, 0);
  assert.equal(retained.qualifications[0].evidence.toString(), winner);
  assert.equal(retained.requests[0].state, 'submitted');
  assert.equal((await visit('/qualifikation', staff, keep)).status, 422);
  assert.equal((await visit('/qualifikation', staff, upload({ ...replacement, revision: 3 }, '%PDF-1.7 Alt'))).status, 422);
  assert.equal((await approveFunk(4)).status, 303);
  assert.equal((await visit('/qualifikation', staff, { ...keep, revision: 4 })).status, 422);
  assert.equal(await (await visit('/nachweis/1', staff)).text(), winner);
  assert.equal(await (await visit('/nachweis/1', dispo)).text(), winner);
  assert.equal((await visit('/nachweis/1', other)).status, 404);
  const directory = await mkdtemp(join(tmpdir(), 'crew-pdf-behalten-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const output = join(directory, 'export');
  const exportResult = Bun.spawnSync([process.execPath, 'src/cli/people.ts', 'export', 'mira@example.test', output],
    { env: { ...process.env, DATABASE_URL: url } });
  assert.equal(exportResult.exitCode, 0);
  assert.equal(await readFile(join(output, 'nachweis-1.pdf'), 'utf8'), winner);
  const ligatures = 'ﬃ'.repeat(34);
  assert.equal((await visit('/qualifikation', staff, { name: ligatures, formContext })).status, 422);
  const legacy = (await pool.query(`INSERT INTO qualifications(id,person,name,valid_until)
    VALUES ((SELECT max(id)+1 FROM qualifications),$1,$2,'') RETURNING id,name`, [mira.id, 'ffi'.repeat(34)])).rows[0];
  assert.equal(legacy.name.length, 102);
  assert.match(await (await visit(`/?nachweis=${legacy.id}`, staff)).text(), /Nachweis bearbeiten: ffi/);
  assert.equal((await visit('/qualifikation', staff, {
    qualification: legacy.id, revision: 1, formContext, validUntil: '2099-12-01', confirmReplacement: 'yes',
  })).status, 303);
});
