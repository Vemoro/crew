import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeTransaction } from '../src/server/db';
import { declineInvitation, respond, withdrawInvitation } from '../src/server/planning';
import { createCrewHandler } from '../src/server/request';
import { webConfig } from '../src/server/web-config';
import { createTestDatabase, encodeForm, seedPerson, type FormFields } from './runtime';

test('Dispo zeigt den Antwortstand je eingeladener Person und Schicht', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const origin = 'http://localhost:8080';
  const timezone = 'Europe/Berlin';
  const password = 'synthetic-invitation-status';
  const secret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = 'synthetic-invitation-status-signing-secret';
  t.after(() => {
    if (secret === undefined) delete process.env.CREW_AUTH_SECRET;
    else process.env.CREW_AUTH_SECRET = secret;
  });
  const adminUser = await seedPerson(pool, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
  const pending = await seedPerson(pool, 'kim@example.test', 'Kim Beispiel', password);
  const interested = await seedPerson(pool, 'kim-zwei@example.test', 'Kim Beispiel', password);
  const assigned = await seedPerson(pool, 'toni@example.test', 'Toni Nord', password);
  const withdrawn = await seedPerson(pool, 'jani@example.test', 'Jani West', password);
  const released = await seedPerson(pool, 'mira@example.test', 'Mira Süd', password);
  const declined = await seedPerson(pool, 'leni@example.test', 'Leni Ost', password);
  const removed = await seedPerson(pool, 'noa@example.test', 'Noa Mitte', password);
  await pool.query(`INSERT INTO events(id,title,location) VALUES (10,'Stadtfest','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility) VALUES
    (11,10,'Einlass','2099-06-15T10:00:00Z','2099-06-15T12:00:00Z',2,8000,'[]','[]','invite'),
    (12,10,'Abbau','2099-06-15T12:00:00Z','2099-06-15T14:00:00Z',2,8000,'[]','[]','invite'),
    (13,10,'Aufbau','2099-06-15T08:00:00Z','2099-06-15T10:00:00Z',2,8000,'[]','[]','pool');`);
  const invitations = (await pool.query<{shift:number; person:number; attempt:string}>(
    'INSERT INTO invitations(shift,person) VALUES (11,$1),(11,$2),(11,$3),(11,$4),(11,$5),(11,$6),(11,$7),(12,$1) RETURNING shift,person,attempt',
    [pending.id,interested.id,assigned.id,withdrawn.id,released.id,declined.id,removed.id])).rows;
  const attempt = (person: number) => invitations.find(invite => invite.shift === 11 && invite.person === person)!.attempt;
  await pool.query(`INSERT INTO responses(shift,person,status,released_by_dispo,answers) VALUES
    (11,$1,'interested',0,'[]'),(11,$2,'assigned',0,'[]'),(11,$3,'withdrawn',0,'[]'),(11,$4,'withdrawn',1,'[]'),
    (12,$5,'assigned',0,'[]'),(13,$5,'interested',0,'[]')`, [interested.id,assigned.id,withdrawn.id,released.id,pending.id]);
  await writeTransaction(pool, db => declineInvitation(db, 11, declined.id, attempt(declined.id)));
  await writeTransaction(pool, db => withdrawInvitation(db, 11, removed.id, attempt(removed.id)));
  const handle = createCrewHandler(pool, pool, webConfig({ CREW_ORIGIN:origin }), timezone);
  async function visit(path: string, expected: number, cookie = '', data?: FormFields) {
    const response = await handle(new Request(origin+path,{
      method:data ? 'POST' : 'GET', headers:{ Origin:origin, Cookie:cookie }, body:data && encodeForm(data),
    }));
    assert.equal(response.status,expected,path);
    return { html:await response.text(), cookie:response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ') };
  }
  const login = async (email: string) => (await visit('/anmelden',303,'',{ email,password })).cookie;
  const admin = await login(adminUser.email);
  const staff = await login(pending.email);
  const names = (html: string, shift: number) => new RegExp(`<ul[^>]+aria-labelledby="invitation-statuses-${shift}"[^>]*>[^]*?</ul>`).exec(html)?.[0] ?? '';
  const before = (await visit('/dispo',200,admin)).html;
  const first = names(before,11);
  assert.match(first,/Kim Beispiel \(kim@example\.test\) (?:<[^>]+>)*Keine Rückmeldung/);
  assert.match(first,/Kim Beispiel \(kim-zwei@example\.test\) (?:<[^>]+>)*Interesse gemeldet/);
  assert.match(first,/Toni Nord (?:<[^>]+>)*Eingeteilt/);
  assert.match(first,/Jani West (?:<[^>]+>)*Zurückgezogen/);
  assert.match(first,/Mira Süd (?:<[^>]+>)*Durch die Dispo freigegeben/);
  assert.match(first,/Leni Ost (?:<[^>]+>)*Einladung abgelehnt/);
  assert.doesNotMatch(first,/Noa Mitte/);
  assert.match(names(before,12),/Kim Beispiel \(kim@example\.test\) (?:<[^>]+>)*Eingeteilt/);
  assert.equal(names(before,13),'');
  assert.equal(before.match(/Durch die Dispo freigegeben/g)?.length,2);
  assert.equal(before.match(/Zurückgezogen/g)?.length,2);
  await writeTransaction(pool, db => respond(db, 11, pending.id, 0, [], timezone, attempt(pending.id)));
  const refreshed = names((await visit('/dispo',200,admin)).html,11);
  assert.match(refreshed,/Kim Beispiel \(kim@example\.test\) (?:<[^>]+>)*Interesse gemeldet/);
  assert.doesNotMatch(refreshed,/Keine Rückmeldung/);
  for (const cookie of ['',staff]) {
    assert.doesNotMatch((await visit('/dispo',303,cookie)).html,/invitation-statuses/);
    assert.doesNotMatch((await visit('/',200,cookie)).html,/invitation-statuses/);
  }
});
