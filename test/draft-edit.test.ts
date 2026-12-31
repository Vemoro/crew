import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHttpTest, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

test('Entwurfsänderungen und Veröffentlichung verwenden denselben geprüften Schichtstand', async t => {
  const { pool, start } = await createHttpTest(t);
  const password = 'synthetic-shift-draft-password';
  await seedPerson(pool, 'dispo@example.test', 'Dispo', password, 'admin');
  await seedPerson(pool, 'vertretung@example.test', 'Vertretung', password, 'admin');
  await seedPerson(pool, 'mira@example.test', 'Mira Nord', password);
  await pool.query("INSERT INTO events (id,title,location) VALUES (10,'Stadtfest West','Musterhalle')");
  const origin = await start();
  async function visit(path: string, cookie?: string, data?: FormFields, expected = 200) {
    const response = await fetch(origin+path, { method: data ? 'POST' : 'GET', redirect:'manual', proxy:false,
      headers: { Origin: origin, ...(cookie ? { Cookie: cookie } : {}) }, body: data && encodeForm(data) });
    const body = await response.text();
    assert.equal(response.status,expected,body);
    return { body, cookie: response.headers.getSetCookie()[0]?.split(';')[0], location:response.headers.get('location') };
  }
  const login = async (email: string) => (await visit('/anmelden',undefined,{email,password},303)).cookie;
  const admin = await login('dispo@example.test');
  const otherAdmin = await login('vertretung@example.test');
  const nextSession = await login('dispo@example.test');
  const staff = await login('mira@example.test');
  const home = (await visit('/dispo',admin)).body;
  const formContext = profileFormContext(home);
  const shiftAttempt = /name="shiftAttempt" value="([^"]+)"/.exec(home)?.[1];
  assert.ok(shiftAttempt);
  const fields = { title:'Aufbau',starts:'2030-10-27T02:30',ends:'2030-10-27T04:00',
    startsChoice:'2030-10-27T01:30:00.000Z',pay:'80',slots:2,apply:'Erste Hilfe',assign:'Funk',questions:'Tor?',formContext };
  const create = { ...fields, event:10,shiftAttempt };
  assert.equal((await visit('/dispo/schicht',admin,create,303)).location,'/dispo#shift-1');
  const fieldsPosted = (await visit('/dispo',admin)).body;
  assert.match(fieldsPosted,/name="startsChoice"[^>]*>[^<]*<option[^]*?value="2030-10-27T01:30:00.000Z" selected/);
  const select = { shift:1, revision:1, audience:'pool', formContext };
  const preview = (await visit('/dispo/sichtbarkeit',admin,select,200)).body;
  assert.match(preview,/name="revision" value="1"/);
  assert.match(preview,/27\.10\.2030, 02:30 \(UTC\+01:00\) bis 27\.10\.2030, 04:00/);
  const confirmation = { shift:1, revision:1, publishAudience:'pool', formContext };
  const questions = Array.from({ length: 10 }, (_, index) => ('Treffpunkt '+(index+1)+' ').padEnd(199,'.')+'?');
  const editing = { ...fields,shift:1,revision:1,title:'Aufbau West',slots:3,pay:'91,50',questions:questions.join('\r\n') };
  await pool.query("UPDATE shifts SET calendar_updated_at='2020-01-01T10:00:00Z' WHERE id=1");
  const before = (await pool.query('SELECT * FROM shifts')).rows;
  for (const cookie of [otherAdmin,nextSession]) {
    const failed = await visit('/dispo/schicht-bearbeiten',cookie,editing,422);
    assert.match(failed.body,/früheren Sitzung/);
    assert.doesNotMatch(failed.body,/Aufbau West/);
    await visit('/dispo/sichtbarkeit',cookie,select,422);
  }
  await visit('/dispo/schicht-bearbeiten',staff,editing,404);
  await visit('/dispo/schicht-bearbeiten',admin,{...editing,pay:'ungültig'},422);
  const extraQuestion = await visit('/dispo/schicht-bearbeiten',admin,{...editing,questions:editing.questions+'\r\nElfte Frage'},422);
  assert.match(extraQuestion.body,/Bis zu zehn Zeilen mit je 200 Zeichen/);
  assert.match(extraQuestion.body,/Elfte Frage/);
  const invalidTime = await visit('/dispo/schicht-bearbeiten',admin,{...editing,ends:'2030-10-27T01:00'},422);
  assert.match(invalidTime.body,/Das Ende muss nach dem Beginn liegen/);
  assert.match(invalidTime.body,/<input\b(?=[^>]*\bname="ends")(?=[^>]*\bautofocus)(?=[^>]*\bvalue="2030-10-27T01:00")[^>]*>/i);
  assert.match(invalidTime.body,/name="title"[^>]*value="Aufbau West"/);
  assert.deepEqual((await pool.query('SELECT * FROM shifts')).rows,before);
  await visit('/dispo/schicht-bearbeiten',admin,editing,303);
  await visit('/dispo/sichtbarkeit',admin,select,422);
  await visit('/dispo/sichtbarkeit',admin,confirmation,422);
  await visit('/dispo/schicht-bearbeiten',admin,editing,422);
  await visit('/schichten/1',staff,undefined,404);
  const after = (await pool.query('SELECT * FROM shifts')).rows;
  const replay = await visit('/dispo/schicht',admin,create,422);
  assert.match(replay.body,/Abweichend von der aktuell gespeicherten Schicht: Titel, Plätze, Vergütung, Pflichtfragen/);
  assert.match(replay.body,/href="\/dispo\/schichten\/1#shift-1">Zur vorhandenen Schicht<\/a>/);
  assert.deepEqual((await pool.query('SELECT * FROM shifts')).rows,after);
  assert.equal(after.length,1);
  assert.equal(after[0].calendar_uid,before[0].calendar_uid);
  assert.ok(after[0].calendar_updated_at > before[0].calendar_updated_at);
  assert.deepEqual([after[0].starts,after[0].draft_request],[before[0].starts,before[0].draft_request]);
  assert.deepEqual([after[0].title,after[0].slots,after[0].cents,after[0].questions,after[0].placement_revision],
    ['Aufbau West',3,9150,JSON.stringify(questions),2]);
  assert.match((await visit('/dispo/sichtbarkeit',admin,{...select,revision:2})).body,/Aufbau West/);
  await visit('/dispo/sichtbarkeit',admin,{...confirmation,revision:2},303);
  await visit('/dispo/schicht-bearbeiten',admin,{...editing,revision:3},422);
  assert.match((await visit('/schichten/1',staff)).body,/Aufbau West/);
});
