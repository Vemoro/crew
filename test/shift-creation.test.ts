import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCrewHandler } from '../src/server/request';
import { migrate } from '../src/server/schema';
import { webConfig } from '../src/server/web-config';
import { createTestDatabase, encodeForm, seedPerson, type FormFields } from './runtime';

test('Schichtentwürfe werden pro ausgegebenem Versuch einmal gespeichert', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const origin = 'http://127.0.0.1:8080';
  const secret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = 'synthetic-crew-shift-attempt-secret';
  const handle = createCrewHandler(pool, pool, webConfig({ CREW_ORIGIN: origin }));
  if (secret === undefined) delete process.env.CREW_AUTH_SECRET;
  else process.env.CREW_AUTH_SECRET = secret;
  const password = 'synthetic-crew-shift-test-password';
  await seedPerson(pool, 'dispo-a@example.test', 'Dispo A', password, 'admin');
  await seedPerson(pool, 'dispo-b@example.test', 'Dispo B', password, 'admin');
  await seedPerson(pool, 'staff@example.test', 'Personal Muster', password);
  await pool.query(`INSERT INTO events (title,location) VALUES ('Einsatz A','Ort A'),('Einsatz B','Ort B')`);
  const visit = (path: string, cookie: string, data?: FormFields, source = origin) => handle(new Request(origin + path, {
    method: data ? 'POST' : 'GET', headers: { Origin: source, ...(cookie ? { Cookie: cookie } : {}) },
    body: data && encodeForm(data),
  }));
  async function login(email: string) {
    const response = await visit('/anmelden', '', { email, password });
    assert.equal(response.status, 303);
    return response.headers.getSetCookie()[0].split(';')[0];
  }
  const admin = await login('dispo-a@example.test');
  const peer = await login('dispo-b@example.test');
  const staff = await login('staff@example.test');
  const affectedEvent = (html: string) => /<article id="event-1"[\s\S]*?<\/article>/.exec(html)?.[0] ?? '';
  const formAttempt = (body: string) => {
    const attempt = /name="event" value="1"\/><input[^>]*name="shiftAttempt" value="([^"]+)"/.exec(body)?.[1];
    assert.ok(attempt);
    return attempt;
  };
  const sessionContext = (body: string) => {
    const form = /<form[^>]+action="\/dispo\/schicht"[^>]*>[\s\S]*?<\/form>/.exec(affectedEvent(body))?.[0] ?? '';
    const context = /name="formContext" value="([a-f0-9]+)"/.exec(form)?.[1];
    assert.ok(context);
    return context;
  };
  const reopen = async (cookie = admin) => {
    const body = await (await visit('/dispo', cookie)).text();
    return { shiftAttempt: formAttempt(body), formContext: sessionContext(body) };
  };
  const post = (fields: FormFields, cookie = admin, source = origin) => visit('/dispo/schicht', cookie, fields, source);
  const shifts = async () => (await pool.query('SELECT id,event,title,draft_request FROM shifts ORDER BY id')).rows;
  const revisions = async () => (await pool.query('SELECT revision FROM events ORDER BY id')).rows.map(row => row.revision);
  const draft = { event: 1, title: 'Muster Schicht', slots: 1, pay: '14,00',
    starts: '2099-05-09T12:00', ends: '2099-05-09T13:00' };
  const fields = { ...draft, ...await reopen() };
  const old = await post(draft);
  assert.equal(old.status, 422);
  assert.match(await old.text(), /Schichtformular ist nicht mehr aktuell/);
  assert.equal((await post(fields, peer)).status, 422);
  assert.equal((await post({ ...fields, event: 2 })).status, 422);
  assert.equal((await post(fields, staff)).status, 404);
  assert.equal((await post(fields, '')).status, 422);
  assert.equal((await post(fields, admin, 'https://other.example.test')).status, 422);
  const signedInAgain = await login('dispo-a@example.test');
  const stale = await post({ ...fields, questions: 'Alte synthetische Frage' }, signedInAgain);
  assert.equal(stale.status, 422);
  const staleBody = await stale.text();
  assert.match(staleBody, /früheren Sitzung/);
  assert.doesNotMatch(staleBody, /Alte synthetische Frage|Muster Schicht/);
  assert.notEqual(formAttempt(staleBody), fields.shiftAttempt);
  assert.notEqual(sessionContext(staleBody), fields.formContext);
  assert.equal((await post({ ...fields, formContext: '' })).status, 422);
  assert.deepEqual(await revisions(), [1, 1]);
  assert.deepEqual(await shifts(), []);
  const invalidTitle = await post({ ...fields, title: ' ', pay: 'ungültig' });
  assert.equal(invalidTitle.status, 422);
  const titleCard = await invalidTitle.text();
  const shiftForm = /<form action="\/dispo\/schicht"[^]*?<\/form>/.exec(affectedEvent(titleCard))?.[0] ?? '';
  const titleField = /<input\b[^>]*\bname="title"[^>]*>/.exec(shiftForm)?.[0] ?? '';
  assert.match(titleField, /aria-invalid="true"/);
  assert.match(titleField, /autofocus=""/);
  const invalid = await post({ ...fields, pay: 'ungültig' });
  assert.equal(invalid.status, 422);
  const invalidCard = await invalid.text();
  assert.equal(formAttempt(invalidCard), fields.shiftAttempt);
  const payField = /<input\b[^>]*\bname="pay"[^>]*>/.exec(affectedEvent(invalidCard))?.[0] ?? '';
  assert.match(payField, /aria-describedby="[^"]+-error"/);
  assert.match(payField, /aria-invalid="true"/);
  assert.match(payField, /autofocus=""/);
  assert.match(invalidCard, /Gib die Vergütung in Euro mit höchstens zwei Nachkommastellen ein/);
  for (const [name, value] of [['starts', ''], ['ends', '2099-02-31T12:00']] as const) {
    const invalidTime = await post({ ...fields, [name]: value });
    assert.equal(invalidTime.status, 422);
    const html = await invalidTime.text();
    assert.equal(formAttempt(html), fields.shiftAttempt);
    const input = new RegExp(`<input\\b[^>]*\\bname="${name}"[^>]*>`).exec(affectedEvent(html))?.[0] ?? '';
    assert.match(input, /aria-invalid="true"/);
    assert.match(input, /aria-describedby="[^"]+-error"/);
    assert.match(input, /autofocus=""/);
  }
  assert.deepEqual(await revisions(), [1, 1]);
  assert.deepEqual(await shifts(), []);

  const [first, second] = await Promise.all([post(fields), post(fields)]);
  assert.deepEqual([first.status, second.status], [303, 303]);
  const location = first.headers.get('location');
  assert.equal(second.headers.get('location'), location);
  assert.match(location ?? '', /^\/dispo#shift-\d+$/);
  const confirmed = await shifts();
  assert.equal(confirmed.length, 1);
  assert.equal((await post({ ...fields, title: 'Andere Eingabe', starts: '' }, signedInAgain)).headers.get('location'), location);
  assert.equal((await post(fields, peer)).status, 422);
  assert.equal((await post({ ...fields, event: 2 })).status, 422);
  assert.deepEqual(await shifts(), confirmed);
  assert.deepEqual(await revisions(), [2, 1]);

  const next = { ...draft, ...await reopen(signedInAgain) };
  await pool.query(`CREATE FUNCTION refuse_event_revision() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.id=1 THEN RAISE EXCEPTION 'Synthetische Unterbrechung'; END IF; RETURN NEW; END $$;
    CREATE TRIGGER refuse_event_revision AFTER UPDATE ON events FOR EACH ROW EXECUTE FUNCTION refuse_event_revision();`);
  assert.equal((await post(next, signedInAgain)).status, 500);
  assert.deepEqual(await shifts(), confirmed);
  assert.deepEqual(await revisions(), [2, 1]);
  await pool.query('DROP TRIGGER refuse_event_revision ON events; DROP FUNCTION refuse_event_revision();');
  const retried = await post(next, signedInAgain);
  assert.equal(retried.status, 303);
  assert.notEqual(retried.headers.get('location'), location);
  assert.equal((await shifts()).length, 2);
  assert.deepEqual(await revisions(), [3, 1]);
});

test('Migration 5 erhält vorhandene Schichten aus Schema 4 und ist wiederholbar', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  await pool.query(`DROP TABLE event_desk_projects;
    ALTER TABLE shifts DROP COLUMN draft_request, DROP COLUMN predecessor;
    ALTER TABLE invitations DROP COLUMN attempt, DROP COLUMN declined_at;
    ALTER TABLE responses DROP COLUMN withdrawn_from;
    DROP TABLE placement_decisions;
    DROP TABLE IF EXISTS actual_shift_times; ALTER TABLE shifts DROP COLUMN IF EXISTS locked_event_title; ALTER TABLE qualification_requests DROP COLUMN IF EXISTS pdf_required; DROP TABLE IF EXISTS unavailable_days; ALTER TABLE people DROP COLUMN IF EXISTS unavailable_revision; DELETE FROM crew_schema WHERE version>=5;
    INSERT INTO events (title,location,revision) VALUES ('Synthetischer Einsatz','Musterhalle',7);
    INSERT INTO shifts (event,title,starts,ends,slots,cents,requirements,questions,visibility)
      VALUES (1,'Alter Entwurf','2099-05-09T10:00:00.000Z','2099-05-09T12:00:00.000Z',2,1800,'[]','[]','draft');`);
  const previous = (await pool.query('SELECT * FROM shifts')).rows;
  await migrate(pool);
  await migrate(pool);
  assert.deepEqual((await pool.query('SELECT * FROM shifts')).rows, previous.map(row => ({ ...row, draft_request: null, predecessor: null, locked_event_title: null })));
  assert.equal((await pool.query('SELECT revision FROM events')).rows[0].revision, 7);
});
