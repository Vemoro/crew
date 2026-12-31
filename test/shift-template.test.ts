import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHttpTest, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

test('Schichtvorlagen bereiten eigene Entwürfe im selben oder einem anderen Einsatz vor', async t => {
  const { pool, start } = await createHttpTest(t);
  const password = 'synthetic-shift-template-password';
  await seedPerson(pool, 'dispo@example.test', 'Dispo Muster', password, 'admin');
  await seedPerson(pool, 'vertretung@example.test', 'Vertretung Muster', password, 'admin');
  const staff = await seedPerson(pool, 'staff@example.test', 'Personal Muster', password);
  await pool.query(`INSERT INTO events(id,title,location) VALUES (10,'Stadtfest','Musterhalle'),(20,'Stadtfest','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at) VALUES
      (11,10,'Aufbau','2099-01-03T11:00:00.000Z','2099-01-03T13:00:00.000Z',3,8500,'[]','[]','draft',NULL),
      (12,10,'Einlass','2099-01-04T11:00:00.000Z','2099-01-04T13:00:00.000Z',2,8000,
        '[{"name":"erste hilfe","timing":"apply"},{"name":"funk","timing":"assign"}]','["Welches Tor?"]','invite',NULL),
      (13,10,'Abbau','2099-01-05T11:00:00.000Z','2099-01-05T13:00:00.000Z',2,9000,'[]','[]','draft','2099-01-02T10:00:00.000Z'),
      (14,10,'Einweisung','2020-01-05T11:00:00.000Z','2020-01-05T13:00:00.000Z',2,9000,'[]','[]','pool',NULL),
      (15,10,'Einweisung','2020-01-05T11:00:00.000Z','2020-01-05T13:00:00.000Z',4,9200,
        '[{"name":"funk","timing":"assign"}]','["Welcher Treffpunkt?"]','pool',NULL)`);
  await pool.query('INSERT INTO invitations (shift,person) VALUES (12,$1)', [staff.id]);
  await pool.query(`INSERT INTO responses (shift,person,status,answers) VALUES (12,$1,'assigned','["Tor 4"]')`, [staff.id]);
  async function snapshot() {
    return {
      sources:(await pool.query('SELECT * FROM shifts WHERE id IN (11,12,13,14,15) ORDER BY id')).rows,
      invitations:(await pool.query('SELECT * FROM invitations')).rows,
      responses:(await pool.query('SELECT * FROM responses')).rows,
    };
  }
  const before = await snapshot();
  const origin = await start();
  async function visit(path: string, expected: number, cookie?: string, data?: FormFields) {
    const response = await fetch(origin+path, { method:data ? 'POST' : 'GET', redirect:'manual', proxy:false,
      headers:{ origin, ...(cookie ? { Cookie:cookie } : {}) }, body:data ? encodeForm(data) : undefined });
    const html = await response.text();
    assert.equal(response.status,expected,html);
    return { html, cookie:response.headers.getSetCookie()[0]?.split(';')[0], location:response.headers.get('location') };
  }
  const login = async (email: string) => (await visit('/anmelden',303,undefined,{email,password})).cookie;
  const admin = await login('dispo@example.test');
  const peer = await login('vertretung@example.test');
  const laterSession = await login('dispo@example.test');
  const employee = await login('staff@example.test');
  const eventForm = (html: string, eventId: number) => {
    const event = new RegExp(`<article id="event-${eventId}"[^]*?</article>`).exec(html)?.[0] ?? '';
    const form = /<form[^>]+action="\/dispo\/schicht"[^>]*>[^]*?<\/form>/.exec(event)?.[0];
    assert.ok(form);
    return form;
  };
  const prepare = async (id: number, title: string) => {
    const page = await visit(`/dispo?einsatz=10&schichtvorlage=${id}`,200,admin);
    assert.match(page.html,new RegExp(`Vorlage „${title}“ übernommen`));
    const form = eventForm(page.html,10);
    assert.match(form,/<input\b(?=[^>]*\bname="starts")(?=[^>]*\bvalue="")[^>]*>/);
    assert.match(form,/<input\b(?=[^>]*\bname="ends")(?=[^>]*\bvalue="")[^>]*>/);
    const shiftAttempt = /name="shiftAttempt" value="([^"]+)"/.exec(form)?.[1];
    assert.ok(shiftAttempt);
    return { form, shiftAttempt, formContext:profileFormContext(form) };
  };
  for (const [id,title] of [[11,'Aufbau'],[13,'Abbau'],[14,'Einweisung']] as const) await prepare(id,title);
  const { form, shiftAttempt, formContext } = await prepare(12,'Einlass');
  assert.match(form,/<input\b(?=[^>]*\bname="pay")(?=[^>]*\bvalue="80,00")[^>]*>/);
  assert.match(form,/<textarea[^>]*name="apply"[^>]*>erste hilfe<\/textarea>/);
  assert.match(form,/<textarea[^>]*name="assign"[^>]*>funk<\/textarea>/);
  assert.match(form,/<textarea[^>]*name="questions"[^>]*>Welches Tor\?<\/textarea>/);
  const wrong = await visit('/dispo?einsatz=20&schichtvorlage=12',200,admin);
  assert.match(wrong.html,/Schichtvorlage ist in diesem Einsatz nicht verfügbar/);
  assert.doesNotMatch(wrong.html,/Vorlage „Einlass“ übernommen/);
  for (const viewer of [employee,undefined]) await visit('/dispo?einsatz=10&schichtvorlage=12',303,viewer);
  assert.deepEqual(await snapshot(),before);

  const draft = { event:10,shiftAttempt,formContext,title:'Einlass Süd',slots:2,pay:'80,00',apply:'Erste Hilfe',assign:'Funk',
    questions:'Welches Tor?',starts:'2099-01-07T12:00',ends:'2099-01-07T14:00' };
  for (const viewer of [peer,laterSession]) {
    const stale = await visit('/dispo/schicht',422,viewer,draft);
    assert.doesNotMatch(stale.html,/Einlass Süd/);
  }
  const bad = await visit('/dispo/schicht',422,admin,{...draft,ends:draft.starts});
  assert.match(bad.html,/Das Ende muss nach dem Beginn liegen/);
  assert.match(bad.html,/Einlass Süd/);
  const responses = await Promise.all([visit('/dispo/schicht',303,admin,draft),visit('/dispo/schicht',303,admin,draft)]);
  assert.equal(responses[0].location,responses[1].location);
  assert.equal((await visit('/dispo/schicht',303,laterSession,draft)).location,responses[0].location);
  const savedId = responses[0].location?.split('shift-')[1];
  assert.ok(savedId);
  await visit(`/schichten/${savedId}`,404,employee);
  const another = await prepare(12,'Einlass');
  assert.notEqual(another.shiftAttempt,shiftAttempt);
  const second = await visit('/dispo/schicht',303,admin,{...draft,shiftAttempt:another.shiftAttempt,formContext:another.formContext});
  assert.notEqual(second.location,responses[0].location);
  assert.deepEqual(await snapshot(),before);
  const newRows = (await pool.query(`SELECT event,title,visibility FROM shifts WHERE id NOT IN (11,12,13,14,15)`)).rows;
  assert.deepEqual(newRows,Array.from({length:2},()=>({event:10,title:'Einlass Süd',visibility:'draft'})));

  const chooser = '/dispo?einsatz=20&vorlageWaehlen=1';
  const selected = '/dispo?einsatz=20&herkunftsschicht=10%3A15';
  const selection = await visit(chooser,200,admin);
  assert.match(selection.html,/Zieleinsatz: Stadtfest · Musterhalle · Einsatz 20/);
  assert.match(selection.html,/<optgroup label="Stadtfest · Musterhalle · Einsatz 10">/);
  for (const id of [13,14,15]) assert.match(selection.html,new RegExp(`value="10:${id}">[^<]*Schicht ${id}`));
  assert.doesNotMatch(selection.html,/<optgroup label="[^"]*Einsatz 20"/);
  const chosen = await visit(selected,200,admin);
  assert.match(chosen.html,/Herkunft: Stadtfest · Musterhalle · Einsatz 10 · Schicht 15/);
  const copied = eventForm(chosen.html,20);
  assert.match(copied,/<input\b(?=[^>]*\bname="event")(?=[^>]*\bvalue="20")[^>]*>/);
  assert.match(copied,/<input\b(?=[^>]*\bname="slots")(?=[^>]*\bvalue="4")[^>]*>/);
  assert.match(copied,/<input\b(?=[^>]*\bname="pay")(?=[^>]*\bvalue="92,00")[^>]*>/);
  assert.match(copied,/<textarea[^>]*name="assign"[^>]*>funk<\/textarea>/);
  assert.match(copied,/<textarea[^>]*name="questions"[^>]*>Welcher Treffpunkt\?<\/textarea>/);
  for (const name of ['starts','ends']) assert.match(copied,new RegExp(`<input\\b(?=[^>]*\\bname="${name}")(?=[^>]*\\bvalue="")[^>]*>`));
  for (const pair of ['10:999','20:15','999:15','10:15:15']) {
    const invalid = await visit('/dispo?einsatz=20&herkunftsschicht='+encodeURIComponent(pair),200,admin);
    assert.match(invalid.html,/Schichtvorlage ist in diesem Einsatz nicht verfügbar/);
    assert.doesNotMatch(eventForm(invalid.html,20),/92,00|Welcher Treffpunkt/);
  }
  const cancelled = await visit('/dispo?einsatz=20',200,admin);
  assert.doesNotMatch(eventForm(cancelled.html,20),/92,00|Welcher Treffpunkt/);
  for (const viewer of [employee,undefined]) {
    await visit(chooser,303,viewer);
    await visit(selected,303,viewer);
  }
  assert.deepEqual(await snapshot(),before);
  assert.equal((await pool.query('SELECT count(*) FROM shifts WHERE event=20')).rows[0].count,'0');

  const copiedAttempt = /name="shiftAttempt" value="([^"]+)"/.exec(copied)?.[1];
  assert.ok(copiedAttempt);
  const crossDraft = { ...draft,event:20,shiftAttempt:copiedAttempt,formContext:profileFormContext(copied),
    title:'Einweisung im neuen Einsatz',slots:4,pay:'92,00',apply:'',assign:'Funk',questions:'Welcher Treffpunkt?' };
  for (const viewer of [peer,laterSession]) {
    const stale = await visit('/dispo/schicht',422,viewer,crossDraft);
    assert.doesNotMatch(eventForm(stale.html,20),/92,00|Einweisung im neuen Einsatz/);
  }
  const failed = await visit('/dispo/schicht',422,admin,{ ...crossDraft,ends:crossDraft.starts });
  assert.match(failed.html,/Das Ende muss nach dem Beginn liegen/);
  assert.match(eventForm(failed.html,20),/Einweisung im neuen Einsatz/);
  const saved = await Promise.all([visit('/dispo/schicht',303,admin,crossDraft),visit('/dispo/schicht',303,admin,crossDraft)]);
  assert.equal(saved[0].location,saved[1].location);
  assert.equal((await visit('/dispo/schicht',303,laterSession,crossDraft)).location,saved[0].location);
  const copiedRows = (await pool.query('SELECT title,slots,cents,visibility,anonymous_assigned AS filled FROM shifts WHERE event=20')).rows;
  assert.deepEqual(copiedRows,[{title:crossDraft.title,slots:4,cents:9200,visibility:'draft',filled:0}]);
  assert.deepEqual(await snapshot(),before);

  const staleCopy = eventForm((await visit(selected,200,admin)).html,20);
  const oldAttempt = /name="shiftAttempt" value="([^"]+)"/.exec(staleCopy)?.[1];
  assert.ok(oldAttempt);
  const legacy = 'j\u030c';
  const legacyRequirements = JSON.stringify([{ name: legacy, timing: 'assign' }]);
  await pool.query('UPDATE shifts SET requirements=$1,placement_revision=placement_revision+1 WHERE id=15',[legacyRequirements]);
  const retrySaved = await visit('/dispo/schicht',303,admin,crossDraft);
  assert.equal(retrySaved.location,saved[0].location);
  const different = await visit('/dispo/schicht',422,admin,{ ...crossDraft,slots:5 });
  assert.match(different.html,/Abweichend von der aktuell gespeicherten Schicht: Plätze/);
  assert.deepEqual((await pool.query('SELECT title,slots,cents,visibility,anonymous_assigned AS filled FROM shifts WHERE event=20')).rows,copiedRows);
  const staleSource = await visit('/dispo/schicht',422,admin,{ ...crossDraft,shiftAttempt:oldAttempt });
  assert.match(staleSource.html,/Schichtvorlage hat sich geändert/);

  const legacyCopy = eventForm((await visit(selected,200,admin)).html,20);
  const legacyAttempt = /name="shiftAttempt" value="([^"]+)"/.exec(legacyCopy)?.[1];
  assert.ok(legacyAttempt);
  assert.match(legacyCopy,new RegExp(legacy));
  const retry = { ...crossDraft, shiftAttempt:legacyAttempt, formContext:profileFormContext(legacyCopy), assign:legacy };
  const altered = await visit('/dispo/schicht',422,admin,retry);
  assert.match(altered.html,/Korrigiere diese ältere Qualifikationsbezeichnung für den neuen Entwurf/);
  assert.equal((await pool.query('SELECT count(*) FROM shifts WHERE event=20')).rows[0].count,'1');
  const corrected = await visit('/dispo/schicht',303,admin,{ ...retry,assign:'ǰ' });
  assert.notEqual(corrected.location,saved[0].location);
  assert.equal((await pool.query('SELECT requirements FROM shifts WHERE id=15')).rows[0].requirements,legacyRequirements);
});
