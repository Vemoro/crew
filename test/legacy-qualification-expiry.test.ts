import assert from 'node:assert/strict';
import { scryptSync } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Database } from 'bun:sqlite';
import { writeTransaction } from '../src/server/db';
import { importSqlite } from '../src/server/import-sqlite';
import { assign, respond } from '../src/server/planning';
import { replaceQualification, reviewQualification } from '../src/server/qualifications';
import { createHttpTest } from './runtime';

test('SQLite-Altdaten erfüllen Pflichtqualifikationen nur mit gültigem Kalenderdatum', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'crew-legacy-expiry-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'schema-6.sqlite');
  const source = new Database(path);
  const password = 'synthetic-import-expiry';
  const salt = 'a'.repeat(32);
  const credential = salt + ':' + scryptSync(password, salt, 64).toString('hex');
  const pdf = Buffer.from('%PDF-1.4\nSynthetischer Nachweis\n%%EOF');
  try {
    source.exec(readFileSync(new URL('./fixtures/sqlite-schema-6.sql', import.meta.url), 'utf8'));
    const insertPerson = source.query("INSERT INTO people(id,email,name,secret,role,status) VALUES (?,?,?,?,'staff','active')");
    const insertProof = source.query("INSERT INTO qualifications(id,person,name,valid_until,verified,evidence) VALUES (?,?,'funk',?,1,?)");
    for (const [index, expiration] of ['2099-99-99', 'unbekannt', '2099-04-30', '2099-05-01', ''].entries()) {
      const id = index + 1;
      insertPerson.run(id, `crew-${id}@example.test`, `Crew Beispiel ${id}`, credential);
      insertProof.run(id, id, expiration, pdf);
    }
    source.query("INSERT INTO people(id,email,name,secret,role,status) VALUES (9,'dispo@example.test','Dispo Beispiel',?,'admin','active')").run(credential);
    source.query("INSERT INTO qualifications(id,person,name,valid_until,evidence) VALUES (6,1,'stapler','unbekannt',?)").run(pdf);
    source.exec(`INSERT INTO qualification_requests(person,name,note,state) VALUES
        (1,'stapler','Aktueller Nachweis','submitted'),(1,'funk','Frühere Aufgabe','done');
      INSERT INTO events(id,title,location) VALUES (10,'Stadtfest','Musterhalle');
      INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility) VALUES
        (11,10,'Aufbau','2099-05-01T10:00:00Z','2099-05-01T12:00:00Z',5,8000,'[{"name":"funk","timing":"apply"}]','[]','pool'),
        (12,10,'Abbau','2099-05-01T14:00:00Z','2099-05-01T16:00:00Z',5,8500,'[{"name":"funk","timing":"assign"}]','[]','pool'),
        (13,10,'Einlass','2099-05-01T08:00:00Z','2099-05-01T09:00:00Z',1,9000,'[]','[]','pool');
      INSERT INTO responses(shift,person,status,answers) VALUES (13,1,'assigned','[]');`);
  } finally { source.close(); }

  const { pool, start } = await createHttpTest(t, { initialize: false });
  await importSqlite(pool, path);
  const origin = await start();
  async function login(email: string) {
    const response = await fetch(origin + '/anmelden', { method: 'POST', redirect: 'manual', proxy: false,
      headers: { origin }, body: new URLSearchParams({ email, password }) });
    assert.equal(response.status, 303, email);
    return response.headers.getSetCookie()[0].split(';')[0];
  }
  async function page(path: string, cookie: string) {
    const response = await fetch(origin + path, { proxy: false, headers: { cookie } });
    assert.equal(response.status, 200, path);
    return response.text();
  }
  const admin = await login('dispo@example.test');
  const staff = await login('crew-1@example.test');
  const personal = () => page('/?nachweis=1', staff);
  const disposition = () => page('/dispo?profil=1', admin);
  const matchesFilter = async () => (await page('/dispo?suche=crew-1%40example.test&qualifikation=Funk', admin)).includes('id="person-1"');
  assert.match(await personal(), /Ungültiges Ablaufdatum[^]*Nachweis bearbeiten/);
  assert.match(await disposition(), /Ungültiges Ablaufdatum/);
  assert.equal(await matchesFilter(), false);
  for (const person of [1, 2, 3]) {
    await assert.rejects(writeTransaction(pool, db => respond(db, 11, person, 0, [], 'Europe/Berlin', null)),
      /Für diese Bewerbung fehlen geprüfte Qualifikationen/);
    await writeTransaction(pool, db => respond(db, 12, person, 0, [], 'Europe/Berlin', null));
    await assert.rejects(writeTransaction(pool, db => assign(db, 12, person, 1, 'Europe/Berlin', 1)),
      /Fehlende geprüfte Qualifikationen: funk/);
  }
  for (const person of [4, 5]) {
    await writeTransaction(pool, db => respond(db, 11, person, 0, [], 'Europe/Berlin', null));
    await writeTransaction(pool, db => respond(db, 12, person, 0, [], 'Europe/Berlin', null));
    await writeTransaction(pool, db => assign(db, 12, person, 1, 'Europe/Berlin', person - 3));
  }

  const proof = async (id: number) => (await pool.query('SELECT valid_until,verified,revision,evidence FROM qualifications WHERE id=$1', [id])).rows[0];
  const edit = (person: number, id: number, revision: number, validUntil: string, unlimited = false) =>
    writeTransaction(pool, db => replaceQualification(db, person, id, revision, { validUntil, evidence: null, keep: true, unlimited }));
  const review = (id: number, revision: number) =>
    writeTransaction(pool, db => reviewQualification(db, id, revision, 1, '2099-04-30'));
  const tasks = async () => (await pool.query("SELECT name,state,revision FROM qualification_requests WHERE person=1 ORDER BY name")).rows;
  const original = { valid_until: '2099-99-99', verified: 1, revision: 1, evidence: pdf };
  assert.deepEqual(await proof(1), original);
  await assert.rejects(edit(1, 1, 1, ''), /wähle ausdrücklich/);
  await assert.rejects(edit(1, 1, 1, '2099-05-01', true), /wähle ausdrücklich/);
  await assert.rejects(edit(2, 1, 1, '2099-05-01'), /hat sich geändert/);
  assert.deepEqual(await proof(1), original);
  await edit(1, 1, 1, '2099-05-01');
  assert.deepEqual(await proof(1), { ...original, valid_until: '2099-05-01', verified: 0, revision: 2 });
  await assert.rejects(edit(1, 1, 1, '2099-05-02'), /hat sich geändert/);
  await assert.rejects(writeTransaction(pool, db => respond(db, 11, 1, 0, [], 'Europe/Berlin', null)),
    /Für diese Bewerbung fehlen geprüfte Qualifikationen/);
  await assert.rejects(writeTransaction(pool, db => assign(db, 12, 1, 1, 'Europe/Berlin', 3)),
    /Fehlende geprüfte Qualifikationen: funk/);
  assert.equal(await matchesFilter(), false);
  await review(1, 2);
  assert.equal(await matchesFilter(), true);
  await writeTransaction(pool, db => respond(db, 11, 1, 0, [], 'Europe/Berlin', null));
  await writeTransaction(pool, db => assign(db, 12, 1, 1, 'Europe/Berlin', 3));
  assert.deepEqual(await tasks(), [
    { name: 'funk', state: 'done', revision: 1 },
    { name: 'stapler', state: 'submitted', revision: 1 },
  ]);
  await review(6, 1);
  assert.deepEqual(await proof(6), { ...original, valid_until: 'unbekannt', revision: 2 });
  assert.deepEqual((await tasks())[1], { name: 'stapler', state: 'replacement_required', revision: 2 });
  assert.match(await personal(), /Ersatz erforderlich/);
  assert.match(await disposition(), /Ersatz erforderlich/);
  await edit(1, 6, 2, '', true);
  assert.deepEqual(await proof(6), { ...original, valid_until: '', verified: 0, revision: 3 });
  assert.deepEqual((await tasks())[1], { name: 'stapler', state: 'submitted', revision: 2 });
  await review(6, 3);
  assert.deepEqual((await tasks())[1], { name: 'stapler', state: 'done', revision: 2 });
  assert.deepEqual((await pool.query('SELECT status,slots,cents FROM responses JOIN shifts ON shift=shifts.id WHERE shift=13')).rows,
    [{ status: 'assigned', slots: 1, cents: 9000 }]);
});
