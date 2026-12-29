import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shiftQuery } from '../src/server/planning';
import { createCrewHandler } from '../src/server/request';
import { webConfig } from '../src/server/web-config';
import { createTestDatabase, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

function renderedForm(html: string, action: string) {
  const form = [...html.matchAll(/<form\b[^>]*action="([^"]+)"[^>]*>[\s\S]*?<\/form>/g)]
    .find(([, target]) => target === action)?.[0];
  assert.ok(form, 'Gerendertes Formular ' + action);
  return form;
}

function inputValues(form: string) {
  return Object.fromEntries([...form.matchAll(/<input\b[^>]*name="([^"]+)"[^>]*value="([^"]*)"/g)]
    .map(([, name, value]) => [name, value]));
}

test('Terminwechsel per Rücknahme und neuer Schicht hält alte Zuordnungen getrennt', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const secret = 'synthetic-replacement-workflow-signing-secret';
  const previous = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = secret;
  t.after(() => {
    if (previous === undefined) delete process.env.CREW_AUTH_SECRET;
    else process.env.CREW_AUTH_SECRET = previous;
  });
  const origin = 'http://127.0.0.1:41778';
  const handler = createCrewHandler(pool, pool, webConfig({ CREW_ORIGIN: origin }), 'Europe/Berlin');
  const password = 'synthetic-replacement-workflow-password';
  await seedPerson(pool, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
  const mira = await seedPerson(pool, 'mira@example.test', 'Mira Nord', password);
  const kim = await seedPerson(pool, 'kim@example.test', 'Kim West', password);
  const noa = await seedPerson(pool, 'noa@example.test', 'Noa Ost', password);
  await pool.query(`
    INSERT INTO events (id,title,location,instructions) VALUES (10,'Stadtfest West','Musterhalle','Treffpunkt West');
    INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility,anonymous_assigned) VALUES
      (11,10,'Aufbau vorher','2099-01-03T11:00:00Z','2099-01-03T13:00:00Z',3,8000,
        '[{"name":"staplerschein","timing":"assign"}]','[]','pool',1),
      (12,10,'Einlass','2099-01-04T11:00:00Z','2099-01-04T13:00:00Z',1,6000,'[]','[]','pool',0),
      (13,10,'Technik vorher','2099-01-05T07:00:00Z','2099-01-05T09:00:00Z',2,8000,'[]','[]','invite',0),
      (14,10,'Bereits begonnen',(clock_timestamp()-interval '10 minutes')::text,
        (clock_timestamp()+interval '10 minutes')::text,1,0,'[]','[]','pool',0);`);
  await pool.query(`INSERT INTO responses (shift,person,status,answers) VALUES
    (11,$1,'assigned','[]'),(11,$2,'interested','[]'),(12,$1,'assigned','[]')`, [mira.id, kim.id]);
  await pool.query("INSERT INTO invitations (shift,person) VALUES (13,$1)", [kim.id]);
  await pool.query(`INSERT INTO qualifications (id,person,name,valid_until,verified)
    VALUES (1,$1,'staplerschein','2099-01-03',1),(2,$2,'staplerschein','2099-01-03',1)`, [mira.id, kim.id]);

  async function visit(path: string, expected: number, cookie = '', data?: FormFields) {
    const response = await handler(new Request(origin + path, { method: data ? 'POST' : 'GET',
      headers: { Origin: origin, Cookie: cookie }, body: data && encodeForm(data) }));
    const text = await response.text();
    assert.equal(response.status, expected, path);
    return { text, location: response.headers.get('Location'),
      cookie: response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ') };
  }
  const login = async (email: string) => (await visit('/anmelden', 303, '', { email, password })).cookie;
  const admin = await login('dispo@example.test');
  const miraCookie = await login(mira.email);
  const employee = await login(kim.email);
  const outsider = await login(noa.email);
  const adminHome = await visit('/dispo', 200, admin);
  const formContext = profileFormContext(adminHome.text);
  const planning = (action: string, expected: number, data: FormFields) =>
    visit('/dispo/' + action, expected, admin, { ...data, formContext });
  const staffPage = (cookie: string) => visit('/', 200, cookie);
  const shiftDetails = (shift: number, cookie: string, expected = 200) =>
    visit('/schichten/' + shift, expected, cookie);
  const byId = async (id: number) => (await pool.query(shiftQuery + ' WHERE s.id=$1', [id])).rows[0];
  const assign = async (shift: number, person: number, revision: number, expected: number) =>
    planning('einteilen', expected, { shift, person, revision, placementRevision: (await byId(shift)).placement_revision });
  async function addFromTemplate(source: number, title: string, starts: string, ends: string, audience: 'pool' | 'invite') {
    const sourceShift = await byId(source);
    const { text } = await visit('/dispo?einsatz=10&schichtvorlage=' + source, 200, admin);
    const form = renderedForm(text, '/dispo/schicht');
    const { event, title: sourceTitle, shiftAttempt, slots, pay } = inputValues(form);
    const requirement = /<textarea[^>]*name="assign"[^>]*>([^<]*)<\/textarea>/.exec(form)?.[1];
    assert.ok(shiftAttempt && requirement !== undefined);
    assert.equal(sourceTitle, sourceShift.title);
    assert.equal(Number(slots), sourceShift.slots);
    const draft = await planning('schicht', 303, { event, title, starts, ends, slots, pay, assign: requirement, shiftAttempt });
    const id = Number(draft.location?.split('#shift-')[1]);
    assert.ok(id && id !== source);
    const newShift = await byId(id);
    assert.equal(newShift.requirements, sourceShift.requirements);
    assert.equal(newShift.cents, sourceShift.cents);
    assert.equal(newShift.visibility, 'draft');
    const revision = newShift.placement_revision;
    const preview = await planning('sichtbarkeit', 200, { shift: id, revision, audience });
    assert.match(preview.text, /Schicht veröffentlichen\?/);
    await planning('sichtbarkeit', 303, { shift: id, revision, publishAudience: audience });
    return id;
  }

  assert.match(adminHome.text, /<dialog id="cancel-dispo-11"[\s\S]+?2 von 3 Plätzen besetzt[\s\S]+?<\/dialog>/);
  assert.match((await staffPage(miraCookie)).text, /Erwartete Vergütung<\/span><strong>140,00/);
  assert.match((await shiftDetails(13, employee)).text, /Technik vorher[\s\S]+05\.01\.2099, 08:00 bis 05\.01\.2099, 10:00/);
  assert.match((await staffPage(employee)).text, /Technik vorher/);
  await shiftDetails(13, outsider, 404);
  const preopened = await shiftDetails(11, outsider);
  const oldInterest = inputValues(renderedForm(preopened.text, '/interesse'));
  const oldPlacement = inputValues(renderedForm(adminHome.text, '/dispo/einteilen'));
  assert.equal(oldInterest.shift, '11');
  assert.equal(oldPlacement.shift, '11');
  assert.equal(oldPlacement.person, String(kim.id));
  const running = await planning('schicht-zuruecknehmen', 422, { shift: 14, revision: 1 });
  assert.match(running.text, /bereits begonnen/);
  await planning('schicht-zuruecknehmen', 303, { shift: 11, revision: 1 });
  assert.match((await visit('/dispo/einteilen', 422, admin, oldPlacement)).text, /nicht mehr zur Besetzung/);
  assert.match((await visit('/interesse', 422, outsider, oldInterest)).text, /Einsatz ist nicht verfügbar/);
  assert.match((await shiftDetails(11, miraCookie)).text, /Schicht zurückgenommen[\s\S]+03\.01\.2099/);
  assert.match((await shiftDetails(11, employee)).text, /Schicht zurückgenommen/);
  await shiftDetails(11, outsider, 404);
  assert.match((await staffPage(miraCookie)).text, /Erwartete Vergütung<\/span><strong>60,00/);

  const replacement = await addFromTemplate(11, 'Aufbau danach', '2099-01-04T12:00', '2099-01-04T14:00', 'pool');
  assert.equal((await byId(replacement)).filled, 0);
  assert.equal((await byId(11)).anonymous_assigned, 1);
  const history = (await visit('/dispo/verlauf/10', 200, admin)).text;
  assert.match(history, /Frühere und zurückgenommene Schichten[\s\S]+Aufbau vorher[\s\S]+Kim West/);
  const mine = await shiftDetails(replacement, miraCookie);
  await visit('/interesse', 303, miraCookie, inputValues(renderedForm(mine.text, '/interesse')));
  assert.match((await assign(replacement, mira.id, 1, 422)).text, /Fehlende geprüfte Qualifikationen: staplerschein/);
  const revision = (await pool.query('SELECT revision FROM qualifications WHERE id=1')).rows[0].revision;
  await visit('/qualifikation', 303, miraCookie, { qualification: 1, revision, validUntil: '2099-01-04',
    confirmReplacement: 'yes', formContext: profileFormContext(mine.text) });
  await planning('nachweis', 303, { qualification: 1, revision: revision + 1 });
  assert.match((await assign(replacement, mira.id, 1, 422)).text, /zeitgleich bereits eingeteilt/);
  await planning('platz-freigeben', 303, { shift: 12, person: mira.id, revision: 1 });
  await assign(replacement, mira.id, 1, 303);
  assert.match((await staffPage(miraCookie)).text, /Erwartete Vergütung<\/span><strong>80,00/);
  assert.deepEqual((await pool.query('SELECT person,status FROM responses WHERE shift=11 ORDER BY person')).rows,
    [{ person: mira.id, status: 'assigned' }, { person: kim.id, status: 'interested' }]);

  await planning('schicht-zuruecknehmen', 303, { shift: 13, revision: 1 });
  assert.match((await shiftDetails(13, employee)).text, /Schicht zurückgenommen[\s\S]+05\.01\.2099, 08:00 bis 05\.01\.2099, 10:00/);
  assert.match((await staffPage(employee)).text, /Technik vorher[\s\S]+Schicht zurückgenommen/);
  await shiftDetails(13, outsider, 404);
  const nextInvite = await addFromTemplate(13, 'Technik danach', '2099-01-05T14:00', '2099-01-05T16:00', 'invite');
  await shiftDetails(nextInvite, employee, 404);
  await planning('einladen', 303, { shift: nextInvite, person: kim.id, revision: (await byId(nextInvite)).placement_revision });
  assert.match((await shiftDetails(nextInvite, employee)).text, /Technik danach[\s\S]+05\.01\.2099, 14:00 bis 05\.01\.2099, 16:00/);
  await shiftDetails(nextInvite, outsider, 404);
  assert.doesNotMatch((await staffPage(outsider)).text, /Technik danach/);
  assert.deepEqual((await pool.query('SELECT shift,person FROM invitations ORDER BY shift')).rows,
    [nextInvite, 13].sort((a, b) => a - b).map(shift => ({ shift, person: kim.id })));
});
