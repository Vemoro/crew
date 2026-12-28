import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeTransaction } from '../src/server/db';
import { assign, cancelShift, respond, withdraw } from '../src/server/planning';
import { personalHistoryForSession } from '../src/server/staff-shifts';
import { personalHistoryView } from '../src/views/staff-responses';
import { createTestDatabase, seedPerson, seedTestSession } from './runtime';

const ends = '2099-07-14T12:00:00.123456Z';

test('Eigene gespeicherte Antworten erscheinen ab Schichtende im persönlichen Verlauf', async t => {
  const { pool, url, close } = await createTestDatabase();
  t.after(close);
  const password = 'synthetic-response-history';
  const mira = await seedPerson(pool, 'mira@example.test', 'Mira Nord', password);
  const lena = await seedPerson(pool, 'lena@example.test', 'Lena West', password);
  const miraSession = await seedTestSession(pool, mira.auth_id);
  const lenaSession = await seedTestSession(pool, lena.auth_id);
  await pool.query("INSERT INTO events(id,title,location,instructions) VALUES (10,'Stadtfest West','Musterhalle','Interner Treffpunkt')");
  await pool.query(`INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at) VALUES
    (11,10,'Aufbau','2099-07-14T08:00:00Z',$1,4,8000,'[]','["Wo?","Welche Erfahrung?"]','pool',NULL),
    (12,10,'Abbau','2099-07-14T08:00:00Z',$1,4,8000,'[]','["Erste Frage","Zweite Frage","Dritte Frage"]','pool','2099-07-10T12:00:00Z'),
    (13,10,'Einladung','2099-07-14T08:00:00Z',$1,4,8000,'[]','["Einladungsfrage"]','invite','2099-07-10T12:00:00Z'),
    (14,10,'Leere Antwort','2099-07-14T08:00:00Z',$1,4,8000,'[]','["Leere Frage"]','pool',NULL),
    (15,10,'Altes Format','2099-07-14T08:00:00Z',$1,4,8000,'[]','["Beschädigte Frage"]','pool',NULL)`, [ends]);
  await pool.query('INSERT INTO invitations(shift,person) VALUES (13,$1)', [mira.id]);
  await pool.query(`INSERT INTO responses(shift,person,status,answers) VALUES
    (12,$1,'withdrawn','[null,"Alte gültige Antwort"]'),(14,$1,'interested','[" "]'),
    (15,$1,'interested','kein JSON'),(11,$2,'interested','["Fremde Antwort","Fremde Erfahrung"]'),
    (13,$2,'interested','["Antwort zur fremden Einladung"]')`, [mira.id,lena.id]);
  await writeTransaction(pool, db => respond(db, 11, mira.id, 0, ['Veraltete Antwort', 'Veraltete Erfahrung'], 'Europe/Berlin', null));
  await writeTransaction(pool, db => withdraw(db, 11, mira.id, 1, 'interested'));
  await writeTransaction(pool, db => respond(db, 11, mira.id, 1, ['Tor 4\nSeiteneingang <A>', 'Aufbau und Abbau'], 'Europe/Berlin', null));

  async function render(person: typeof mira, session: string, asOf = ends) {
    const shifts = await personalHistoryForSession(pool, person.id, session, asOf);
    assert.ok(shifts);
    return personalHistoryView(person, 'Europe/Berlin', 'synthetic-context', shifts);
  }
  assert.doesNotMatch(await render(mira, miraSession, '2099-07-14T12:00:00.123455Z'), /Meine Antworten|Seiteneingang|Alte gültige Antwort/);
  const saved = (await pool.query('SELECT * FROM responses ORDER BY shift,person')).rows;
  const history = await render(mira, miraSession);
  assert.match(history, /<summary[^>]*>Meine Antworten<\/summary>.*Wo\?<\/dt>.*Tor 4\nSeiteneingang &lt;A&gt;<\/dd>.*Welche Erfahrung\?<\/dt>.*Aufbau und Abbau/s);
  assert.match(history, /Abbau<\/h2>.*Schicht zurückgenommen.*Zweite Frage<\/dt>.*Alte gültige Antwort/s);
  assert.equal((history.match(/<summary[^>]*>Meine Antworten<\/summary>/g) ?? []).length, 2);
  assert.doesNotMatch(history, /Veraltete Antwort|Fremde Antwort|Antwort zur fremden Einladung|Erste Frage|Dritte Frage|Einladungsfrage|Leere Frage|Beschädigte Frage|Interner Treffpunkt|Interesse zurückziehen/);
  const other = await render(lena, lenaSession);
  assert.match(other, /Fremde Antwort/);
  assert.doesNotMatch(other, /Seiteneingang|Alte gültige Antwort/);
  assert.deepEqual((await pool.query('SELECT * FROM responses ORDER BY shift,person')).rows, saved);

  const erased = Bun.spawnSync([process.execPath, 'src/cli/people.ts', 'erase', mira.email, String(mira.id)],
    { env: { ...process.env, DATABASE_URL: url } });
  assert.equal(erased.exitCode, 0, erased.stderr.toString());
  assert.equal(await personalHistoryForSession(pool, mira.id, miraSession, ends), undefined);
  const newMira = await seedPerson(pool, mira.email, 'Mira Nord', password);
  assert.notEqual(newMira.id, mira.id);
  assert.doesNotMatch(await render(newMira, await seedTestSession(pool, newMira.auth_id)), /Meine Antworten|Seiteneingang|Alte gültige Antwort/);
});

test('Der Verlauf unterscheidet Rücknahme, Platzfreigabe und erneutes Interesse', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const person = await seedPerson(pool, 'mira@example.test', 'Mira Nord', 'synthetic-response-status');
  const session = await seedTestSession(pool, person.auth_id);
  await pool.query("INSERT INTO events(id,title,location) VALUES (10,'Stadtfest West','Musterhalle')");
  await pool.query(`INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility) VALUES
      (11,10,'Vor Beginn zurückgenommen','2099-07-14T08:00:00Z',$1,4,8000,'[]','[]','pool'),
      (12,10,'Durch Dispo freigegeben','2099-07-14T08:00:00Z',$1,4,8000,'[]','[]','pool'),
      (13,10,'Selbst zurückgezogen','2099-07-14T08:00:00Z',$1,4,8000,'[]','[]','pool'),
      (14,10,'Erneut beworben','2099-07-14T08:00:00Z',$1,4,8000,'[]','[]','pool')`, [ends]);
  await writeTransaction(pool, db => respond(db, 11, person.id, 0, [], 'Europe/Berlin', null));
  await writeTransaction(pool, db => cancelShift(db, 11, 1));
  await pool.query(`INSERT INTO responses(shift,person,status,answers,released_by_dispo) VALUES
    (12,$1,'withdrawn','[]',1),(13,$1,'withdrawn','[]',0)`, [person.id]);
  await writeTransaction(pool, db => respond(db, 14, person.id, 0, [], 'Europe/Berlin', null));
  await writeTransaction(pool, db => assign(db, 14, person.id, 1, 'Europe/Berlin', 1));
  await writeTransaction(pool, db => withdraw(db, 14, person.id, 1, 'assigned'));
  await writeTransaction(pool, db => respond(db, 14, person.id, 1, [], 'Europe/Berlin', null));
  const savedReplies = (await pool.query('SELECT * FROM responses ORDER BY shift')).rows;
  const savedShifts = (await pool.query('SELECT * FROM shifts ORDER BY id')).rows;
  assert.equal(savedReplies[0].status, 'interested');
  const rows = await personalHistoryForSession(pool, person.id, session, ends);
  assert.ok(rows);
  const history = personalHistoryView(person, 'Europe/Berlin', 'synthetic-context', rows);
  assert.match(history, /Vor Beginn zurückgenommen<\/h2>(?:(?!<\/li>).)*Schicht zurückgenommen(?:(?!<\/li>).)*Rücknahme ansehen/s);
  assert.match(history, /Durch Dispo freigegeben<\/h2>(?:(?!<\/li>).)*Durch die Dispo freigegeben/s);
  assert.match(history, /Selbst zurückgezogen<\/h2>(?:(?!<\/li>).)*Zurückgezogen/s);
  assert.match(history, /Erneut beworben<\/h2>(?:(?!<\/li>).)*Ohne Einteilung beendet/s);
  assert.equal((history.match(/Ohne Einteilung beendet/g) ?? []).length, 1);
  assert.deepEqual((await pool.query('SELECT * FROM responses ORDER BY shift')).rows, savedReplies);
  assert.deepEqual((await pool.query('SELECT * FROM shifts ORDER BY id')).rows, savedShifts);
});
