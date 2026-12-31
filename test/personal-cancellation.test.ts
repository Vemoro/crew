import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHttpTest, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

test('Skriptlose Absagerückfrage liest ausschließlich den eigenen bevorstehenden Platz', async t => {
  const { pool, start } = await createHttpTest(t);
  const password = 'synthetic-personal-cancellation';
  const owner = await seedPerson(pool, 'mira@example.test', 'Mira Beispiel', password);
  const other = await seedPerson(pool, 'leni@example.test', 'Leni Beispiel', password);
  const origin = await start();

  await pool.query(`INSERT INTO events(id,title,location) VALUES (10,'Stadtfest','Musterhalle'),(20,'Fremder Einsatz','Musterort');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    VALUES (11,10,'Aufbau','2099-06-15T21:00:00Z','2099-06-16T00:00:00Z',1,8000,'[]','[]','pool'),
           (12,10,'Aufbau','2099-06-15T21:00:00Z','2099-06-16T00:00:00Z',1,6000,'[]','[]','invite'),
           (21,20,'Zusätzliche Schicht','2099-07-01T10:00:00Z','2099-07-01T12:00:00Z',1,4800,'[]','[]','pool')`);
  await pool.query("INSERT INTO responses (shift,person,status,answers) VALUES (11,$1,'assigned','[]'),(12,$1,'assigned','[]'),(21,$2,'assigned','[]')",
    [owner.id,other.id]);
  await pool.query('INSERT INTO invitations (shift,person) VALUES (12,$1)', [owner.id]);

  async function visit(path: string, cookie = '', data?: FormFields, expected = 200) {
    const response = await fetch(origin + path, { method: data ? 'POST' : 'GET', redirect: 'manual', proxy: false,
      headers: { origin, Cookie: cookie }, body: data && encodeForm(data) });
    assert.equal(response.status, expected, path);
    return { body: await response.text(), cookie: response.headers.getSetCookie()[0]?.split(';')[0] };
  }
  async function login(email: string, prior = '') {
    const { cookie } = await visit('/anmelden', prior, { email, password }, 303);
    assert.ok(cookie);
    return cookie;
  }
  const main = await login(owner.email);
  const stranger = await login(other.email);
  const details = '/schichten/12/absage';
  const snapshots = async () => (await pool.query('SELECT shift,person,status,revision FROM responses ORDER BY shift')).rows;
  const before = await snapshots();

  const portal = await visit('/', main);
  const forms = portal.body.match(/<form\b[^>]*>/g) ?? [];
  assert.ok(forms.some(form => form.includes('method="get"') && form.includes('action="/schichten/12/absage"')),
    'Die zweite Einteilung bietet einen nativen GET-Auslöser.');
  const page = await visit(details, main);
  assert.match(page.body, /15\.06\.2099, 23:00 bis 16\.06\.2099, 02:00 · Zeitzone: Europe\/Berlin · Schicht #12/);
  assert.ok((page.body.match(/<form\b[^>]*>/g) ?? []).some(form =>
    form.includes('method="get"') && form.includes('action="/#einteilungen"')));
  assert.match(page.body, /name="shift" value="12"/);
  assert.match(page.body, /name="status" value="assigned"/);
  assert.match(page.body, /name="revision" value="1"/);
  for (const [path, cookie] of [[details, stranger], [details, ''], ['/schichten/21/absage', main]] as const) {
    const refusal = await visit(path, cookie, undefined, 404);
    assert.doesNotMatch(refusal.body, /Stadtfest|Fremder Einsatz|Absage bestätigen/);
  }
  await pool.query('UPDATE people SET access_suspended=1 WHERE id=$1', [owner.id]);
  assert.doesNotMatch((await visit(details, main, undefined, 404)).body, /Stadtfest|Absage bestätigen/);
  await pool.query('UPDATE people SET access_suspended=0 WHERE id=$1', [owner.id]);
  assert.deepEqual(await snapshots(), before);

  const changed = await login(other.email, main);
  const original = { shift: 12, status: 'assigned', revision: 1, formContext: profileFormContext(page.body) };
  await visit('/absagen', changed, original, 422);
  const current = await login(owner.email, changed);
  const staleSession = await visit('/absagen', current, original, 422);
  assert.match(staleSession.body, /früheren Sitzung/);
  assert.deepEqual(await snapshots(), before);
  const scoped = { ...original, formContext: profileFormContext((await visit(details, current)).body) };
  await pool.query('UPDATE responses SET revision=2 WHERE shift=12 AND person=$1', [owner.id]);
  await visit('/absagen', current, scoped, 422);
  const fresh = await visit(details, current);
  assert.match(fresh.body, /name="revision" value="2"/);
  const currentForm = { ...scoped, revision: 2, formContext: profileFormContext(fresh.body) };
  await pool.query("UPDATE shifts SET starts='2000-01-01T00:00:00Z' WHERE id=12");
  await visit(details, current, undefined, 404);
  await visit('/absagen', current, currentForm, 422);
  assert.deepEqual((await snapshots()).map(r => [r.shift,r.status]), [[11,'assigned'],[12,'assigned'],[21,'assigned']]);

  await pool.query("UPDATE shifts SET starts='2099-06-15T21:00:00Z' WHERE id=12");
  await visit('/schichten/12/kalender.ics', current);
  await visit('/absagen', current, currentForm, 303);
  await visit(details, current, undefined, 404);
  await visit('/schichten/12/kalender.ics', current, undefined, 404);
  assert.deepEqual((await snapshots()).map(r => [r.shift,r.status]), [[11,'assigned'],[12,'withdrawn'],[21,'assigned']]);
  assert.match((await visit('/', current)).body, /Erwartete Vergütung<\/span><strong>80,00\s€/);
});
