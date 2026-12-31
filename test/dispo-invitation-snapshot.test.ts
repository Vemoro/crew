import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeTransaction } from '../src/server/db';
import { declineInvitation, respond } from '../src/server/planning';
import { createCrewHandler } from '../src/server/request';
import { webConfig } from '../src/server/web-config';
import { createTestDatabase, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

test('Dispo liest Einladungen und Rückmeldungen am selben Stand', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const origin = 'http://localhost:8080';
  const timezone = 'Europe/Berlin';
  const password = 'synthetic-invitation-snapshot-password';
  const secret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = 'synthetic-invitation-snapshot-signing-secret';
  t.after(() => {
    if (secret === undefined) delete process.env.CREW_AUTH_SECRET;
    else process.env.CREW_AUTH_SECRET = secret;
  });
  const config = webConfig({ CREW_ORIGIN:origin });
  const adminUser = await seedPerson(pool,'dispo@example.test','Dispo Beispiel',password,'admin');
  const first = await seedPerson(pool,'kim@example.test','Kim Beispiel',password);
  const second = await seedPerson(pool,'mira@example.test','Mira Beispiel',password);
  const third = await seedPerson(pool,'kim-zwei@example.test','Kim Beispiel',password);
  await pool.query(`INSERT INTO events(id,title,location) VALUES (10,'Stadtfest','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    VALUES (11,10,'Einlass','2099-06-15T10:00:00Z','2099-06-15T12:00:00Z',2,8000,'[]','[]','invite');`);
  const invitations = (await pool.query<{person:number; attempt:string}>(
    'INSERT INTO invitations(shift,person) VALUES (11,$1),(11,$2),(11,$3) RETURNING person,attempt',
    [first.id,second.id,third.id])).rows;
  const attempt = (person: number) => invitations.find(invite => invite.person === person)!.attempt;

  const handle = createCrewHandler(pool,pool,config,timezone);
  async function visit(path: string, expected: number, cookie?: string, data?: FormFields, handler = handle) {
    const response = await handler(new Request(origin+path,{
      method:data ? 'POST' : 'GET', headers:{ Origin:origin, Cookie:cookie ?? '' }, body:data && encodeForm(data),
    }));
    const html = await response.text();
    assert.equal(response.status,expected,path);
    return { html, cookie:response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ') };
  }
  const login = async (email: string) => (await visit('/anmelden',303,undefined,{ email,password })).cookie;
  const admin = await login(adminUser.email);
  const staff = await login(first.email);
  const initial = (await visit('/dispo',200,admin)).html;
  const withdrawal = (person: number) => new RegExp(`<dialog id="invitation-withdraw-11-${person}"[^]*?</dialog>`);
  function getForm(html: string, person: number) {
    const dialog = withdrawal(person).exec(html)?.[0];
    assert.ok(dialog);
    const invitation = /name="invitation" value="([^"]+)"/.exec(dialog)?.[1];
    assert.equal(invitation,attempt(person));
    return { shift:11,person,invitation:invitation!,formContext:profileFormContext(dialog) };
  }
  const firstOld = getForm(initial,first.id);
  const secondOld = getForm(initial,second.id);
  assert.match(initial,/Kim Beispiel \(kim@example\.test\)/);
  assert.match(initial,/Kim Beispiel \(kim-zwei@example\.test\)/);

  let committed = false;
  const overlapping: typeof pool = Object.create(pool);
  overlapping.query = (async (sql: string, values: unknown[] = []) => {
    const result = await pool.query(sql,values);
    if (!committed && sql.includes('AS replies')) {
      await writeTransaction(pool,async db => {
        await respond(db,11,first.id,0,[],timezone,attempt(first.id));
        await declineInvitation(db,11,second.id,attempt(second.id));
      });
      committed = true;
    }
    return result;
  }) as typeof pool.query;
  const during = (await visit('/dispo',200,admin,undefined,createCrewHandler(overlapping,pool,config,timezone))).html;
  assert.equal(committed,true,'Beide Antworten müssen während des Abrufs gespeichert werden');
  assert.match(during,/Mira Beispiel (?:<[^>]+>)*Keine Rückmeldung/);
  assert.doesNotMatch(during,/Einladung abgelehnt|Interesse gemeldet/);
  getForm(during,first.id);
  getForm(during,second.id);
  getForm(during,third.id);

  const fresh = (await visit('/dispo',200,admin)).html;
  assert.match(fresh,/Mira Beispiel (?:<[^>]+>)*Einladung abgelehnt/);
  assert.match(fresh,/Kim Beispiel \(kim@example\.test\) (?:<[^>]+>)*Interesse gemeldet/);
  assert.match(fresh,/Interesse gemeldet/);
  assert.doesNotMatch(fresh,withdrawal(first.id));
  assert.doesNotMatch(fresh,withdrawal(second.id));
  const unaffected = getForm(fresh,third.id);
  assert.match(withdrawal(third.id).exec(fresh)![0],/Kim Beispiel \(kim-zwei@example\.test\)/);
  for (const cookie of [staff,undefined]) {
    assert.doesNotMatch((await visit('/dispo',303,cookie)).html,/invitation-withdraw/);
  }
  const snapshot = async () => (await pool.query("SELECT person,attempt,declined_at FROM invitations WHERE shift=11 ORDER BY person")).rows;
  const before = await snapshot();
  const path = '/dispo/einladung-zuruecknehmen';
  for (const stale of [firstOld,secondOld]) {
    assert.match((await visit(path,422,admin,stale)).html,/Einladung.*(geändert|offen|beantwortet)/);
  }
  assert.deepEqual(await snapshot(),before);
  assert.deepEqual((await pool.query('SELECT person,status FROM responses WHERE shift=11')).rows,
    [{ person:first.id,status:'interested' }]);
  await visit(path,303,admin,unaffected);
  assert.deepEqual(await snapshot(),before.filter(invite => invite.person !== third.id));
});
