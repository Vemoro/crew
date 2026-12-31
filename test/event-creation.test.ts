import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCrewHandler } from '../src/server/request';
import { migrate } from '../src/server/schema';
import { webConfig } from '../src/server/web-config';
import { createTestDatabase, encodeForm, seedPerson, type FormFields } from './runtime';

test('Ein wiederholter Anlageversuch erzeugt genau einen Einsatz und lässt sich nach Rollback wiederholen', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const previous = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = 'synthetic-event-creation-test-signing-secret';
  t.after(() => {
    if (previous === undefined) delete process.env.CREW_AUTH_SECRET;
    else process.env.CREW_AUTH_SECRET = previous;
  });
  const origin = 'http://127.0.0.1:41768';
  const config = webConfig({ CREW_ORIGIN: origin });
  const handle = createCrewHandler(pool, pool, config, 'Europe/Berlin');
  const password = 'synthetic-event-creation';
  await seedPerson(pool, 'dispo@example.test', 'Dispo', password, 'admin');
  await seedPerson(pool, 'second@example.test', 'Zweite Dispo', password, 'admin');
  await seedPerson(pool, 'mira@example.test', 'Mira Nord', password);
  const fields = { title: 'Stadtfest', location: 'Musterhalle', reference: 'Demo-17', instructions: 'Tor 4\r\nMaterial liegt bereit.' };
  const request = (path: string, cookie?: string, data?: FormFields, source = origin) => handle(new Request(origin + path, {
    method: data ? 'POST' : 'GET', headers: { Origin: source, ...(cookie ? { Cookie: cookie } : {}) },
    body: data && encodeForm(data),
  }));
  async function logIn(email: string) {
    const response = await request('/anmelden', undefined, { email, password });
    assert.equal(response.status, 303);
    return response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
  }
  const actor = await logIn('dispo@example.test');
  const other = await logIn('second@example.test');
  const staff = await logIn('mira@example.test');
  const token = (body: string) => {
    const matched = /name="creationRequest" value="([a-f0-9-]+)"/.exec(body);
    assert.ok(matched, 'Das Formular enthält die Kennung des Anlageversuchs.');
    return matched[1];
  };
  const formContext = (body: string) => {
    const form = /<form[^>]+action="\/dispo\/einsatz"[^>]*>[\s\S]*?<\/form>/.exec(body)?.[0] ?? '';
    const matched = /name="formContext" value="([a-f0-9]+)"/.exec(form);
    assert.ok(matched, 'Das Formular enthält den Stempel der aktuellen Sitzung.');
    return matched[1];
  };
  const open = async (cookie = actor) => {
    const body = await (await request('/dispo', cookie)).text();
    return { ...fields, creationRequest: token(body), formContext: formContext(body) };
  };
  const post = (data: FormFields, cookie = actor, source = origin) => request('/dispo/einsatz', cookie, data, source);
  const events = async () => (await pool.query('SELECT id,title,location,reference,instructions,revision FROM events ORDER BY id')).rows;
  const form = await open();
  assert.equal((await post(form, staff)).status, 404);
  assert.equal((await post(form, actor, 'https://other.example.test')).status, 422);
  assert.equal((await post(fields)).status, 422);
  const signedInAgain = await logIn('dispo@example.test');
  for (const [cookie, context] of [[actor, ''], [signedInAgain, form.formContext], [other, form.formContext]]) {
    const stale = await post({ ...form, formContext: context, title: 'Alter Anlageversuch' }, cookie);
    assert.equal(stale.status, 422);
    const html = await stale.text();
    assert.match(html, /früheren Sitzung/);
    assert.doesNotMatch(html, /Alter Anlageversuch|Musterhalle/);
    assert.notEqual(token(html), form.creationRequest);
    assert.equal(formContext(html), (await open(cookie)).formContext);
  }
  assert.deepEqual(await events(), []);

  const invalid = await post({ ...form, title: '' });
  assert.equal(invalid.status, 422);
  const invalidBody = await invalid.text();
  assert.equal(token(invalidBody), form.creationRequest);
  assert.match(invalidBody, /Musterhalle/);
  assert.match(invalidBody, /<input[^>]+aria-invalid="true"[^>]+name="title"/);

  const first = await Promise.all([post(form), post(form)]);
  assert.deepEqual(first.map(result => result.status), [303, 303]);
  const location = first[0].headers.get('location');
  assert.match(location ?? '', /^\/dispo#event-\d+$/);
  assert.equal(first[1].headers.get('location'), location);
  assert.equal((await post({ ...form, title: ' Stadtfest ' })).headers.get('location'), location);
  const normalizedInstructions = 'Tor 4\nMaterial liegt bereit.';
  const event = Number(location?.split('-').at(-1));
  assert.deepEqual(await events(), [{ id: event, ...fields, instructions: normalizedInstructions, revision: 1 }]);
  assert.equal((await post({ ...form, instructions: normalizedInstructions })).headers.get('location'), location);
  await pool.query('UPDATE events SET instructions=$1 WHERE id=$2', [fields.instructions, event]);
  assert.equal((await post({ ...form, instructions: normalizedInstructions })).headers.get('location'), location);
  for (const [field, label, value] of [
    ['title', /Name/, 'Andere Nutzlast'],
    ['location', /Ort/, 'Andere Nutzlast'],
    ['reference', /Referenz/, 'Andere Nutzlast'],
    ['instructions', /Hinweise/, 'Andere Nutzlast'],
    ['title', /Angaben sind unvollständig oder ungültig/, ''],
  ] as const) {
    const changed = await post({ ...form, [field]: value });
    assert.equal(changed.status, 422, field);
    assert.equal(changed.headers.get('location'), null);
    const html = await changed.text();
    const alert = /<p role="alert">([^<]+)<\/p>/.exec(html)?.[1] ?? '';
    assert.match(alert, /bereits angelegt/);
    assert.match(alert, label);
    assert.ok(html.includes('href="' + location + '">Zum vorhandenen Einsatz</a>'));
    assert.doesNotMatch(html, /Andere Nutzlast/);
  }
  assert.equal((await post({ ...form, title: 'Andere Nutzlast' }, signedInAgain)).headers.get('location'), location);
  assert.equal((await post(form, other)).status, 422);
  const anonymous = await request('/dispo/einsatz', undefined, form);
  assert.equal(anonymous.status, 422);
  assert.ok(!(await anonymous.text()).includes('Zum vorhandenen Einsatz'));
  const foreign = await post({ ...form, title: 'Fremder Anlageversuch', formContext: (await open(other)).formContext }, other);
  assert.equal(foreign.status, 422);
  assert.equal(foreign.headers.get('location'), null);
  const foreignHtml = await foreign.text();
  assert.doesNotMatch(foreignHtml, /Fremder Anlageversuch/);
  assert.notEqual(token(foreignHtml), form.creationRequest);
  const stored = await events();
  assert.deepEqual(stored, [{ id: event, ...fields, revision: 1 }]);

  const separate = await open();
  assert.notEqual(separate.creationRequest, form.creationRequest);
  await pool.query(`CREATE FUNCTION refuse_event() RETURNS trigger LANGUAGE plpgsql
    AS $$ BEGIN RAISE EXCEPTION 'synthetic rollback'; END; $$;
    CREATE TRIGGER refuse_event AFTER INSERT ON events FOR EACH ROW EXECUTE FUNCTION refuse_event();`);
  assert.equal((await post(separate)).status, 500);
  assert.deepEqual(await events(), stored);
  await pool.query('DROP TRIGGER refuse_event ON events; DROP FUNCTION refuse_event();');
  const retry = await post(separate);
  assert.equal(retry.status, 303);
  assert.notEqual(retry.headers.get('location'), location);
  assert.equal((await events()).length, 2);

  const atLimit = 'a'.repeat(1998) + '\nX';
  const longForm = { ...await open(), instructions: atLimit.replace('\n', '\r\n') };
  const longFirst = await post(longForm);
  assert.equal(longFirst.status, 303);
  assert.equal((await events())[2].instructions, atLimit);
  assert.equal((await post({ ...longForm, instructions: atLimit })).headers.get('location'), longFirst.headers.get('location'));
  assert.equal((await post({ ...longForm, instructions: atLimit + 'X' })).status, 422);
  assert.equal((await events())[2].instructions, atLimit);
  assert.equal((await events()).length, 3);

  const correctedTitle = 'Stadtfest Nord';
  assert.equal((await request('/dispo/einsatz-korrigieren', actor, {
    ...form, event, revision: 1, title: correctedTitle,
  })).status, 303);
  const oldName = await post(form);
  assert.equal(oldName.status,422);
  assert.match(await oldName.text(), /Abweichend vom aktuell gespeicherten Einsatz: Name/);
  assert.equal((await post({ ...form, title: correctedTitle })).headers.get('location'), location);
  assert.deepEqual((await events())[0], { id:event, ...fields, title:correctedTitle, instructions:normalizedInstructions, revision:2 });
});

test('Migration 4 erhält bestehende Einsatz- und Schichtdaten und ist wiederholbar', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  await pool.query(`ALTER TABLE events DROP COLUMN creation_request, DROP COLUMN creator_auth_id;
    DROP TABLE event_desk_projects;
    ALTER TABLE shifts DROP COLUMN draft_request, DROP COLUMN predecessor;
    ALTER TABLE invitations DROP COLUMN attempt, DROP COLUMN declined_at;
    ALTER TABLE responses DROP COLUMN withdrawn_from;
    DROP TABLE placement_decisions;
    DROP TABLE IF EXISTS actual_shift_times; ALTER TABLE shifts DROP COLUMN IF EXISTS locked_event_title; ALTER TABLE qualification_requests DROP COLUMN IF EXISTS pdf_required; DROP TABLE IF EXISTS unavailable_days; ALTER TABLE people DROP COLUMN IF EXISTS unavailable_revision; DROP TABLE public_advertisements; DROP TABLE advertisement_portals; DROP TABLE advertisement_approvals; DROP TABLE advertisement_drafts; ALTER TABLE shifts DROP COLUMN IF EXISTS calendar_uid, DROP COLUMN IF EXISTS calendar_updated_at; DELETE FROM crew_schema WHERE version>=4;
    INSERT INTO events (id,title,location,reference,instructions,revision)
      VALUES (1,'Altbestand','Musterhalle','Alt-21','Tor 8',4);
    INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
      VALUES (1,1,'Abbau','2031-02-01T10:00:00.000Z','2031-02-01T12:00:00.000Z',1,2200,'[]','[]','pool');`);
  const before = (await pool.query('SELECT * FROM events JOIN shifts ON shifts.event=events.id')).rows;
  const origin = 'http://127.0.0.1:41768';
  const previous = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = 'synthetic-event-migration-test-signing-secret';
  t.after(() => {
    if (previous === undefined) delete process.env.CREW_AUTH_SECRET;
    else process.env.CREW_AUTH_SECRET = previous;
  });
  const handle = createCrewHandler(pool, pool, webConfig({ CREW_ORIGIN: origin }));
  const ready = (method: 'GET' | 'HEAD') => handle(new Request(origin + '/ready', { method }));
  assert.equal((await ready('GET')).status, 503);
  const oldHead = await ready('HEAD');
  assert.equal(oldHead.status, 503);
  assert.equal(await oldHead.text(), '');
  await migrate(pool);
  await migrate(pool);
  assert.equal((await ready('GET')).status, 200);
  assert.equal((await ready('HEAD')).status, 200);
  const migrated = (await pool.query('SELECT * FROM events JOIN shifts ON shifts.event=events.id')).rows
    .map(({ calendar_uid, calendar_updated_at, ...stored }) => stored);
  assert.deepEqual(migrated, before.map(event => ({ ...event, creation_request: null, creator_auth_id: null, draft_request: null, predecessor: null, locked_event_title: null })));
  assert.deepEqual((await pool.query('SELECT version FROM crew_schema ORDER BY version')).rows.map(row => row.version), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21]);
  await pool.query('ALTER TABLE events DROP COLUMN creator_auth_id');
  assert.equal((await ready('GET')).status, 500);
});
