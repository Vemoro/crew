import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planningShiftPath } from '../src/planning-links';
import { createCrewHandler } from '../src/server/request';
import { webConfig } from '../src/server/web-config';
import { createTestDatabase, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

test('Einladungsoptionen werden pro Schicht und Person gefiltert', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const secret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = 'synthetic-invitation-options-signing-secret';
  t.after(() => {
    if (secret === undefined) delete process.env.CREW_AUTH_SECRET;
    else process.env.CREW_AUTH_SECRET = secret;
  });
  const origin = 'http://127.0.0.1:8080';
  const handle = createCrewHandler(pool, pool, webConfig({ CREW_ORIGIN: origin }));
  const password = 'synthetic-invitation-options';
  await seedPerson(pool, 'dispo@example.test', 'Dispo', password, 'admin');
  const first = await seedPerson(pool, 'mira.1@example.test', 'Mira Nörd', password);
  const second = await seedPerson(pool, 'mira.2@example.test', 'Mira  No\u0308rd', password);
  const suspended = await seedPerson(pool, 'gesperrt@example.test', 'Leni Süd', password);
  const pending = await seedPerson(pool, 'offen@example.test', 'Offene Bewerbung', password);
  await pool.query('UPDATE people SET access_suspended=1 WHERE id=$1', [suspended.id]);
  await pool.query("UPDATE people SET status='pending' WHERE id=$1", [pending.id]);
  await pool.query(`INSERT INTO events (id,title,location) VALUES (10,'Stadtfest','Musterhalle');
    INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at) VALUES
    (11,10,'Abenddienst','2099-01-03T11:00:00.000Z','2099-01-03T13:00:00.000Z',2,8000,'[]','[]','invite',NULL),
    (12,10,'Einlass','2099-01-04T11:00:00.000Z','2099-01-04T13:00:00.000Z',2,8000,'[]','[]','invite',NULL),
    (13,10,'Pool','2099-01-05T11:00:00.000Z','2099-01-05T13:00:00.000Z',2,8000,'[]','[]','pool',NULL),
    (14,10,'Laufend','2020-01-03T11:00:00.000Z','2099-01-03T13:00:00.000Z',2,8000,'[]','[]','invite',NULL),
    (15,10,'Zurückgenommen','2099-01-06T11:00:00.000Z','2099-01-06T13:00:00.000Z',2,8000,'[]','[]','invite','2020-01-03T11:00:00.000Z')`);
  await pool.query("INSERT INTO responses (shift,person,status,answers) VALUES (11,$1,'assigned','[]')", [first.id]);
  const visit = (path: string, cookie = '', data?: FormFields) => handle(new Request(origin + path, {
    method: data ? 'POST' : 'GET', headers: { Origin: origin, Cookie: cookie }, body: data && encodeForm(data),
  }));
  async function logIn(email: string) {
    const reply = await visit('/anmelden', '', { email, password });
    assert.equal(reply.status, 303);
    return reply.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
  }
  const admin = await logIn('dispo@example.test');
  const staff = await logIn('mira.1@example.test');
  const formContext = profileFormContext(await (await visit('/dispo', admin)).text());
  const invite = (person: number, cookie = admin, revision = 1) => visit('/dispo/einladen', cookie, { shift: 11, person, formContext, revision });
  const panel = (body: string, shift: number) => body.split(`id="shift-${shift}"`)[1].split('class="shift"')[0];
  const invitationRow = (html: string) => /<ul[^>]+aria-labelledby="invitation-statuses-\d+"[^>]*>[^]*?<\/ul>/.exec(html)?.[0] ?? '';
  const options = (html: string) => /<select[^>]+name="person"[^>]*>[^]*?<\/select>/.exec(html)?.[0] ?? '';
  assert.equal((await invite(first.id, staff)).status, 404);
  assert.deepEqual((await Promise.all([invite(first.id), invite(first.id)])).map(reply => reply.status), [303, 303]);
  const after = await (await visit('/dispo', admin)).text();
  assert.match(invitationRow(panel(after, 11)), /<li>Mira Nörd \(mira\.1@example\.test\) (?:<[^>]+>)*Eingeteilt<\/span><\/li>/);
  assert.match(panel(after, 11), /data-invitation-search/);
  assert.doesNotMatch(options(panel(after, 11)), /mira\.1@example\.test/);
  assert.match(options(panel(after, 11)), /mira\.2@example\.test/);
  const detail = await (await visit(planningShiftPath(11), admin)).text();
  assert.equal(invitationRow(panel(detail, 11)), invitationRow(panel(after, 11)));
  await pool.query('UPDATE people SET access_suspended=1 WHERE id=$1', [second.id]);
  const whileSuspended = await (await visit('/dispo', admin)).text();
  assert.match(invitationRow(panel(whileSuspended, 11)), /<li>Mira Nörd (?:<[^>]+>)*Eingeteilt<\/span><\/li>/);
  await pool.query('UPDATE people SET access_suspended=0 WHERE id=$1', [second.id]);
  assert.match(panel(after, 12), /mira\.1@example\.test/);
  assert.match(panel(after, 12), /mira\.2@example\.test/);
  for (const id of [11,12]) assert.doesNotMatch(panel(after, id), /gesperrt@example|offen@example|dispo@example/);
  for (const id of [13,14]) assert.doesNotMatch(panel(after, id), /Poolmitglied einladen/);
  assert.doesNotMatch(after,/id="shift-15"/);
  const history = await (await visit('/dispo/verlauf/10', admin)).text();
  assert.doesNotMatch(panel(history, 15), /Poolmitglied einladen/);
  assert.deepEqual((await pool.query(`SELECT placement_revision, (SELECT count(*)::integer FROM invitations WHERE shift=11) AS invites,
    (SELECT count(*)::integer FROM responses WHERE shift=11 AND status='assigned') AS places FROM shifts WHERE id=11`)).rows,
  [{ placement_revision: 2, invites: 1, places: 1 }]);
  assert.equal((await invite(second.id, admin, 2)).status, 303);
  const full = panel(await (await visit('/dispo', admin)).text(), 11);
  assert.match(invitationRow(full), /Mira Nörd \(mira\.1@example\.test\)/);
  assert.match(invitationRow(full), /Mira {2}No\u0308rd \(mira\.2@example\.test\)/);
  assert.match(full, /Alle einladbaren Poolmitglieder sind bereits eingeladen/);
  assert.doesNotMatch(full, /action="\/dispo\/einladen"/);
  await pool.query('INSERT INTO invitations (shift,person) VALUES (14,$1),(14,$2),(15,$1)', [first.id, second.id]);
  const unique = await seedPerson(pool, 'leni@example.test', 'Leni Süd', password);
  await pool.query('INSERT INTO invitations (shift,person) VALUES (12,$1)', [unique.id]);
  const updated = await (await visit('/dispo', admin)).text();
  assert.match(invitationRow(panel(updated, 12)), /<li>Leni Süd (?:<[^>]+>)*Keine Rückmeldung<\/span><\/li>/);
  assert.match(invitationRow(panel(updated, 14)), /mira\.1@example\.test/);
  assert.match(invitationRow(panel(updated, 14)), /mira\.2@example\.test/);
  const updatedHistory = await (await visit('/dispo/verlauf/10', admin)).text();
  assert.match(invitationRow(panel(updatedHistory, 15)), /<li>Mira Nörd (?:<[^>]+>)*Keine Rückmeldung<\/span><\/li>/);
  for (const cookie of ['', staff]) {
    for (const path of ['/dispo', planningShiftPath(11), '/dispo/verlauf/10']) {
      const response = await visit(path, cookie);
      assert.equal(response.status, path === '/dispo' ? 303 : 404, path);
      assert.doesNotMatch(await response.text(), /data-invitation-search|Eingeladen:|mira\.2@example\.test/);
    }
    assert.doesNotMatch(await (await visit('/', cookie)).text(), /data-invitation-search|Eingeladen:|mira\.2@example\.test/);
  }
  await pool.query("UPDATE people SET access_suspended=1 WHERE role='staff'");
  const empty = panel(await (await visit('/dispo', admin)).text(), 12);
  assert.match(empty, /Zurzeit kann kein Poolmitglied eingeladen werden/);
  assert.doesNotMatch(empty, /bereits eingeladen/);
});
