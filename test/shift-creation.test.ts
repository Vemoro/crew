import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planningShiftPath } from '../src/planning-links';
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
  const handle = createCrewHandler(pool, pool, webConfig({ CREW_ORIGIN: origin }), 'Europe/Berlin');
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
  const shifts = async () => (await pool.query('SELECT * FROM shifts ORDER BY id')).rows;
  const revisions = async () => (await pool.query('SELECT revision FROM events ORDER BY id')).rows.map(row => row.revision);
  const draft = { event: 1, title: 'Muster Schicht', slots: 1, pay: '14,00',
    starts: '2099-05-09T12:00', ends: '2099-05-09T13:00', apply: 'Funk\nErste Hilfe', assign: 'Ausweis',
    questions: 'Tor?\nTreffpunkt?' };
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
  const equivalent = await post({ ...fields, pay: '14', title: ' Muster Schicht ', apply: '  ERSTE HILFE\r\nFunk',
    questions: 'Tor?\r\nTreffpunkt?' });
  assert.equal(equivalent.headers.get('location'), location);

  const changedFields = [
    [{ title: 'Andere Eingabe' }, /Titel/],
    [{ starts: '2099-05-09T12:15' }, /Beginn/],
    [{ ends: '2099-05-09T13:15' }, /Ende/],
    [{ slots: 2 }, /Plätze/],
    [{ pay: '19.50' }, /Vergütung/],
    [{ apply: 'Funk' }, /Qualifikationen/],
    [{ assign: 'Führerschein' }, /Qualifikationen/],
    [{ questions: 'Treffpunkt?\nTor?' }, /Pflichtfragen/],
    [{ starts: '' }, /unvollständig oder ungültig/],
  ] as const;
  async function checkRepeat(data: FormFields, shift: number, label: RegExp) {
    const changed = await post(data);
    assert.equal(changed.status, 422, String(label));
    const html = await changed.text();
    const alert = /<p role="alert">([^<]+)<\/p>/.exec(html)?.[1] ?? '';
    assert.match(alert, /bereits angelegt/);
    assert.match(alert, /übernimmt keine Änderungen/);
    assert.match(alert, label);
    assert.ok(html.includes('href="' + planningShiftPath(shift) + '">Zur vorhandenen Schicht</a>'));
    assert.doesNotMatch(html, /Andere Eingabe/);
  }
  for (const [changes, label] of changedFields) await checkRepeat({ ...fields, ...changes }, confirmed[0].id, label);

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

  const update = await visit('/dispo/schicht-bearbeiten', admin, {
    ...fields, shift: confirmed[0].id, revision: confirmed[0].placement_revision, slots: 3,
  });
  assert.equal(update.status, 303);
  const updated = await shifts();
  const afterEdit = await revisions();
  assert.equal(updated[0].slots, 3);
  await checkRepeat(fields, confirmed[0].id, /Plätze/);
  assert.equal((await post({ ...fields, slots: 3 })).headers.get('location'), location);
  assert.deepEqual(await shifts(), updated);
  assert.deepEqual(await revisions(), afterEdit);

  const repeatedHour = { ...draft, ...await reopen(), starts: '2099-10-25T02:25', ends: '2099-10-25T02:55',
    startsChoice: '2099-10-25T00:25:00.000Z', endsChoice: '2099-10-25T01:55:00.000Z' };
  const timeResult = await post(repeatedHour);
  assert.equal(timeResult.status, 303);
  const timeLocation = timeResult.headers.get('location');
  const timeId = Number(timeLocation?.split('-').at(-1));
  assert.ok(timeId);
  assert.equal((await post(repeatedHour)).headers.get('location'), timeLocation);
  await checkRepeat({ ...repeatedHour, startsChoice: '2099-10-25T01:25:00.000Z' }, timeId, /Beginn/);
  await checkRepeat({ ...repeatedHour, endsChoice: '2099-10-25T00:55:00.000Z' }, timeId, /Ende/);
  await checkRepeat({ ...repeatedHour, startsChoice: '' }, timeId, /unvollständig oder ungültig/);

  for (const [visibility, starts, ends, cancelledAt] of [
    ['pool', confirmed[0].starts, confirmed[0].ends, null],
    ['draft', '2025-01-03T11:00:00.000Z', '2025-01-03T12:00:00.000Z', null],
    ['draft', confirmed[0].starts, confirmed[0].ends, '2025-01-03T13:00:00.000Z'],
  ] as const) {
    await pool.query('UPDATE shifts SET visibility=$2,starts=$3,ends=$4,cancelled_at=$5 WHERE id=$1',
      [confirmed[0].id, visibility, starts, ends, cancelledAt]);
    const stored = await shifts();
    const detail = planningShiftPath(confirmed[0].id);
    await checkRepeat({ ...fields, title: 'Andere Eingabe' }, confirmed[0].id, /Titel/);
    const afterSignIn = await post({ ...fields, title: 'Andere Eingabe', starts: '' }, signedInAgain);
    assert.equal(afterSignIn.status, 303);
    assert.equal(afterSignIn.headers.get('location'), detail);
    assert.doesNotMatch(await afterSignIn.text(), /Andere Eingabe|übernimmt keine Änderungen/);
    assert.deepEqual(await shifts(), stored);
    const page = await visit(detail.split('#')[0], admin);
    const storedDetail = await page.text();
    assert.match(storedDetail, new RegExp('id="shift-' + confirmed[0].id + '"'));
    assert.doesNotMatch(storedDetail, /Schichtentwurf bearbeiten/);
    assert.doesNotMatch(await (await post(fields, peer)).text(), /Zur vorhandenen Schicht/);
  }

  const race = { ...draft, ...await reopen() };
  const beforeRace = await shifts();
  const revisionBeforeRace = await revisions();
  const competing = await Promise.all([post(race), post({ ...race, slots: 5 })]);
  assert.deepEqual(competing.map(response => response.status).sort(), [303, 422]);
  assert.match(await competing.find(response => response.status === 422)!.text(), /Abweichend von der aktuell gespeicherten Schicht: Plätze/);
  const afterRace = await shifts();
  assert.deepEqual(afterRace.slice(0, -1), beforeRace);
  assert.equal(afterRace.length, beforeRace.length + 1);
  assert.deepEqual(await revisions(), [revisionBeforeRace[0] + 1, revisionBeforeRace[1]]);
});

test('Migration 5 erhält vorhandene Schichten aus Schema 4 und ist wiederholbar', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  await pool.query(`DROP TABLE event_desk_projects;
    ALTER TABLE shifts DROP COLUMN draft_request, DROP COLUMN predecessor;
    ALTER TABLE invitations DROP COLUMN attempt, DROP COLUMN declined_at;
    ALTER TABLE responses DROP COLUMN withdrawn_from;
    DROP TABLE placement_decisions;
    DROP TABLE IF EXISTS actual_shift_times; ALTER TABLE shifts DROP COLUMN IF EXISTS locked_event_title; ALTER TABLE qualification_requests DROP COLUMN IF EXISTS pdf_required; DROP TABLE IF EXISTS unavailable_days; ALTER TABLE people DROP COLUMN IF EXISTS unavailable_revision; DROP TABLE public_advertisements; DROP TABLE advertisement_portals; DROP TABLE advertisement_approvals; DROP TABLE advertisement_drafts; ALTER TABLE shifts DROP COLUMN IF EXISTS calendar_uid, DROP COLUMN IF EXISTS calendar_updated_at; DELETE FROM crew_schema WHERE version>=5;
    INSERT INTO events (title,location,revision) VALUES ('Synthetischer Einsatz','Musterhalle',7);
    INSERT INTO shifts (event,title,starts,ends,slots,cents,requirements,questions,visibility)
      VALUES (1,'Alter Entwurf','2099-05-09T10:00:00.000Z','2099-05-09T12:00:00.000Z',2,1800,'[]','[]','draft');`);
  const previous = (await pool.query('SELECT * FROM shifts')).rows;
  await migrate(pool);
  await migrate(pool);
  const updated = (await pool.query('SELECT * FROM shifts')).rows.map(({ calendar_uid, calendar_updated_at, ...stored }) => stored);
  assert.deepEqual(updated, previous.map(row => ({ ...row, draft_request: null, predecessor: null, locked_event_title: null })));
  assert.equal((await pool.query('SELECT revision FROM events')).rows[0].revision, 7);
});
