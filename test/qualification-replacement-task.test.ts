import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeTransaction } from '../src/server/db';
import { requestQualification, reviewQualification, withdrawQualificationRequest } from '../src/server/qualifications';
import { createHttpTest, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

test('Ersatznachforderung bindet Formular, Nachweis und Aufgabe an ihren aktuellen Stand', async t => {
  const { pool, start } = await createHttpTest(t);
  const password = 'synthetic-replacement-task-password';
  const own = await seedPerson(pool, 'mira@example.test', 'Mira Beispiel', password);
  const other = await seedPerson(pool, 'kim@example.test', 'Kim Beispiel', password);
  await writeTransaction(pool, db => requestQualification(db, own.id, 'funk', 'Aktueller Nachweis'));
  await pool.query(`INSERT INTO qualifications(id,person,name,valid_until,evidence)
    VALUES (10,$1,'funk','2000-01-01',decode('255044462d312e37','hex')),
    (11,$2,'funk','2000-01-01',decode('255044462d312e37','hex'))`, [own.id, other.id]);
  const origin = await start();

  const visit = (path: string, cookie?: string, data?: FormFields) => fetch(origin + path, {
    method: data ? 'POST' : 'GET', redirect: 'manual', proxy: false,
    headers: { origin, ...(cookie ? { Cookie: cookie } : {}) }, body: data ? encodeForm(data) : undefined,
  });
  async function login(email: string) {
    const response = await visit('/anmelden', undefined, { email, password });
    assert.equal(response.status, 303);
    const cookie = response.headers.getSetCookie()[0]?.split(';')[0];
    assert.ok(cookie);
    return cookie;
  }
  async function taskLink(cookie: string) {
    const html = await (await visit('/', cookie)).text();
    const link = /href="(\/\?nachforderung=(?:ersatz-)?[a-f0-9]{64}#qualifikation-einreichen)"/.exec(html)?.[1];
    assert.ok(link);
    return link;
  }
  async function prepare(link: string, cookie: string) {
    const html = await (await visit(link, cookie)).text();
    const section = html.split('<section id="qualifikation-einreichen"')[1]?.split('</section>')[0] ?? '';
    assert.match(section, /Nachweis bearbeiten: funk/);
    function value(name: string) {
      const field = new RegExp(`name="${name}" value="([^"]+)"`).exec(section)?.[1];
      assert.ok(field, name);
      return field;
    }
    return { formContext: profileFormContext(section), requestKey: value('requestKey'),
      qualification: value('qualification'), revision: value('revision'), confirmReplacement: 'yes', keepEvidence: 'yes' };
  }
  const request = async () => (await pool.query(
    "SELECT state,revision FROM qualification_requests WHERE person=$1 AND name='funk'", [own.id])).rows[0];
  const snapshot = async () => ({
    task: await request(),
    proofs: (await pool.query('SELECT id,person,revision,valid_until,verified,evidence FROM qualifications ORDER BY id')).rows,
  });
  async function reject(cookie: string, fields: FormFields, message = /Diese Nachforderung ist nicht mehr verfügbar/) {
    const before = await snapshot();
    const response = await visit('/qualifikation', cookie, fields);
    assert.equal(response.status, 422);
    const html = await response.text();
    assert.match(html, message);
    assert.deepEqual(await snapshot(), before);
    return html;
  }
  async function unavailable(link: string, cookie: string) {
    const html = await (await visit(link, cookie)).text();
    const section = html.split('<section id="qualifikation-einreichen"')[1]?.split('</section>')[0] ?? '';
    assert.match(section, /Diese Nachforderung ist nicht verfügbar/);
    if (link.includes('=ersatz-')) {
      assert.match(section, /href="\/#profil"/);
      assert.doesNotMatch(section, /<form|name="requestKey"/);
    } else assert.match(section, /name="name" value=""/);
  }
  const session = await login(own.email);
  const openLink = await taskLink(session);
  const openForm = await prepare(openLink, session);
  assert.equal((await visit('/qualifikation', session, { ...openForm, validUntil: '2000-01-01' })).status, 303);
  await writeTransaction(pool, db => reviewQualification(db, 10, 2, 1, '2026-12-19'));
  await unavailable(openLink, session);
  await reject(session, openForm);
  const firstLink = await taskLink(session);
  const beforeGet = await snapshot();
  const first = await prepare(firstLink, session);
  assert.deepEqual(await snapshot(), beforeGet);
  assert.equal(first.qualification, '10');
  await unavailable(firstLink, await login(other.email));
  await unavailable(firstLink, await login(own.email));
  await reject(session, { ...first, qualification: 11 });
  await reject(session, { name: 'Funk', formContext: first.formContext, requestKey: first.requestKey });

  await writeTransaction(pool, db => reviewQualification(db, 10, 3, 0, '2026-12-19'));
  const fresh = await prepare(firstLink, session);
  assert.equal(fresh.requestKey, first.requestKey);
  assert.notEqual(fresh.revision, first.revision);
  await reject(session, first, /Der Nachweis hat sich geändert/);
  assert.equal((await visit('/qualifikation', session, { ...fresh, validUntil: '2001-01-01' })).status, 303);
  assert.equal((await request()).state, 'submitted');
  assert.equal((await snapshot()).proofs[0].id, 10);
  await writeTransaction(pool, db => reviewQualification(db, 10, 5, 1, '2026-12-19'));
  await unavailable(firstLink, session);
  await reject(session, fresh);

  const nextLink = await taskLink(session);
  const next = await prepare(nextLink, session);
  const revision = (await request()).revision;
  await writeTransaction(pool, db => withdrawQualificationRequest(db, own.id, 'funk', revision));
  await unavailable(nextLink, session);
  await reject(session, next);
  await writeTransaction(pool, db => requestQualification(db, own.id, 'funk', 'Neue Aufgabe'));
  await reject(session, next);
  const recreated = await prepare(await taskLink(session), session);
  assert.equal((await visit('/qualifikation', session, { ...recreated, validUntil: '2002-01-01' })).status, 303);
  await writeTransaction(pool, db => reviewQualification(db, 10, 7, 1, '2026-12-19'));

  const removedLink = await taskLink(session);
  const removed = await prepare(removedLink, session);
  await pool.query('DELETE FROM qualifications WHERE id=10');
  await unavailable(removedLink, session);
  assert.match(await reject(session, removed), /href="\/#profil">Zum aktuellen Profil<\/a>/);
  await reject(session, { name: 'funk', formContext: removed.formContext });
  await reject(session, { name: 'Funk', formContext: removed.formContext, requestKey: removed.requestKey });
  await pool.query("INSERT INTO qualifications(id,person,name,valid_until) VALUES (12,$1,'funk','2099-01-01')", [own.id]);
  await unavailable(removedLink, session);
  const restored = await prepare(await taskLink(session), session);
  assert.equal(restored.qualification, '12');
  assert.equal((await visit('/qualifikation', session, { ...restored, keepEvidence: 'no', validUntil: '2099-01-01' })).status, 303);
  assert.equal((await request()).state, 'submitted');
  assert.equal((await snapshot()).proofs.find(entry => entry.person === own.id)?.id, 12);
});
