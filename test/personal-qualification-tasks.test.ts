import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeTransaction } from '../src/server/db';
import { requestQualification } from '../src/server/qualifications';
import { staffHome } from '../src/views/staff';
import { createTestDatabase, seedPerson } from './runtime';

test('Die Personalübersicht zeigt nur eigene Nachweisaufgaben mit Handlungsbedarf', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const password = 'synthetic-overview-tasks-password';
  const mira = await seedPerson(pool, 'mira@example.test', 'Mira Beispiel', password);
  const leni = await seedPerson(pool, 'leni@example.test', 'Leni Beispiel', password);
  await pool.query(`INSERT INTO qualification_requests(person,name,note,state) VALUES
    ($1,'funk','Eigene Anforderung','open'),
    ($1,'erste hilfe','Eigener Ersatz','replacement_required'),
    ($1,'bühne','Prüfung läuft','submitted'),
    ($1,'licht','Abgeschlossen','done'),
    ($1,'ton','Zurückgenommen','withdrawn'),
    ($2,'leitstelle','Task nur bei Leni','open')`, [mira.id, leni.id]);
  const time = new Date('2030-01-01T10:00:00Z');
  const render = (person: typeof mira) => staffHome(pool, { ...person, status: 'active' }, 'Europe/Berlin',
    { formContext: 'synthetic-overview-context' }, time);
  const two = await render(mira);
  assert.match(two, /href="#aufgaben">2 offene Nachweisaufgaben<\/a>/);
  assert.match(two, /<section id="aufgaben" tabindex="-1">/);
  assert.match(two, /<details><summary>Erledigte Nachweisaufgaben<\/summary>[\s\S]*?Abgeschlossen[\s\S]*?<\/details>/);
  assert.ok(two.indexOf('offenen Einsatzbewerbungen') < two.indexOf('Erledigte Nachweisaufgaben'));
  assert.doesNotMatch(two, /Task nur bei Leni/);
  const secondProfile = await render(leni);
  assert.match(secondProfile, /href="#aufgaben">1 offene Nachweisaufgabe<\/a>/);
  assert.doesNotMatch(secondProfile, /Eigene Anforderung|Eigener Ersatz|Erledigte Nachweisaufgaben/);

  await pool.query("UPDATE qualification_requests SET state='submitted' WHERE person=$1 AND name='funk'", [mira.id]);
  assert.match(await render(mira), /href="#aufgaben">1 offene Nachweisaufgabe<\/a>/);
  await pool.query("UPDATE qualification_requests SET state='submitted' WHERE person=$1 AND name='erste hilfe'", [mira.id]);
  assert.doesNotMatch(await render(mira), /href="#aufgaben">\d offene/);
  await writeTransaction(pool, db => requestQualification(db, mira.id, 'licht', 'Erneut angefordert'));
  const reopened = await render(mira);
  assert.match(reopened, /href="#aufgaben">1 offene Nachweisaufgabe<\/a>/);
  assert.match(reopened, /Erneut angefordert/);
  assert.equal((reopened.match(/<strong>licht<\/strong>/g) ?? []).length, 1);
  assert.doesNotMatch(reopened, /Erledigte Nachweisaufgaben|Abgeschlossen/);
  const application = await staffHome(pool, { ...leni, status: 'pending' }, 'Europe/Berlin',
    { formContext: 'synthetic-overview-context' }, time);
  assert.match(application, /Meine Bewerbung/);
  assert.doesNotMatch(application, /offene Nachweisaufgabe|Task nur bei Leni/);
});
