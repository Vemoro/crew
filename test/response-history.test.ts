import assert from 'node:assert/strict';
import { test } from 'node:test';
import { staffHome } from '../src/views/staff';
import { respond, withdraw } from '../src/server/planning';
import { createTestDatabase, seedPerson } from './runtime';

test('Rückmeldungen wechseln am Schichtende in den persönlichen Verlauf', async t => {
  const database = await createTestDatabase();
  t.after(database.close);
  const db = database.pool;
  const mira = await seedPerson(db, 'mira@example.test', 'Mira Nord', 'synthetic-history-password');
  const lena = await seedPerson(db, 'lena@example.test', 'Lena West', 'synthetic-history-password');
  const now = '2030-07-14T12:00:00.000Z';
  await db.query("INSERT INTO events (id,title,location) VALUES (1,'Stadtfest West','Musterhalle')");

  const insert = (id: number, title: string, starts: string, ends: string, cancelledAt?: string) =>
    db.query(`INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at)
      VALUES ($1,1,$2,$3,$4,1,4000,'[]','[]','invite',$5)`, [id,title,starts,ends,cancelledAt ?? null]);
  await insert(1, 'Vergangener Aufbau', '2030-07-13T10:00:00.000Z', '2030-07-13T12:00:00.000Z');
  await insert(2, 'Endet jetzt', '2030-07-14T10:00:00.000Z', now);
  await insert(3, 'Läuft noch', '2030-07-14T11:00:00.000Z', '2030-07-14T13:00:00.000Z');
  await insert(4, 'Spätere Bewerbung', '2030-07-15T10:00:00.000Z', '2030-07-15T12:00:00.000Z');
  await insert(5, 'Künftige Rücknahme', '2030-07-16T10:00:00.000Z', '2030-07-16T12:00:00.000Z', now);
  await insert(6, 'Vergangene Rücknahme', '2030-07-13T10:00:00.000Z', '2030-07-13T12:00:00.000Z', now);
  await insert(7, 'Lenis Rückmeldung', '2030-07-13T10:00:00.000Z', '2030-07-13T13:00:00.000Z');
  await db.query(`INSERT INTO responses (shift,person,status,answers) VALUES
    (1,$1,'assigned','[]'),(2,$1,'assigned','[]'),(3,$1,'assigned','[]'),(4,$1,'interested','[]'),(7,$2,'withdrawn','[]')`, [mira.id,lena.id]);
  await db.query('INSERT INTO invitations VALUES (5,$1),(6,$1)', [mira.id]);

  const portal = await staffHome(db, { ...mira, status: 'active' }, 'Europe/Berlin', { formContext: 'synthetic-context' }, new Date(now));
  const section = responses(portal);
  const [current, history] = section.split('<details>');
  assert.ok(history, 'Vergangene Rückmeldungen haben einen eigenen aufklappbaren Abschnitt.');
  assert.match(current, /Läuft noch[\s\S]+Spätere Bewerbung[\s\S]+Interesse zurückziehen[\s\S]+Künftige Rücknahme/);
  assert.doesNotMatch(current, /Endet jetzt|Vergangener Aufbau|Vergangene Rücknahme/);
  assert.match(history, /<summary>Vergangene Rückmeldungen<\/summary>/);
  assert.match(history, /Endet jetzt[\s\S]+Vergangener Aufbau/);
  assert.match(history, /Vergangene Rücknahme/);
  assert.doesNotMatch(history, /Künftige Rücknahme|Interesse zurückziehen/);
  assert.doesNotMatch(portal, /Lenis Rückmeldung/);
  assert.match(portal, /Erwartete Vergütung<\/span><strong>40,00\s€/);
  assert.match(current, /40,00\s€<\/strong> pro Schicht · 1 von 1 Plätzen besetzt/);

  const other = responses(await staffHome(db, { ...lena, status: 'active' }, 'Europe/Berlin', { formContext: 'synthetic-context' }, new Date(now)));
  assert.match(other, /Du hast keine aktuellen Rückmeldungen/);
  assert.match(other, /Vergangene Rückmeldungen[\s\S]+Lenis Rückmeldung/);
  assert.doesNotMatch(other, /Läuft noch|Vergangener Aufbau|Spätere Bewerbung|Rücknahme/);
});

function responses(html: string) {
  const section = /<section id="bewerbungen">([\s\S]*?)<\/section>/.exec(html);
  assert.ok(section);
  return section[1];
}

test('Eigene gespeicherte Antworten erscheinen ab Schichtende im persönlichen Verlauf', async t => {
  const { pool, url, close } = await createTestDatabase();
  t.after(close);
  const password = 'synthetic-response-history';
  const mira = await seedPerson(pool, 'mira@example.test', 'Mira Nord', password);
  const lena = await seedPerson(pool, 'lena@example.test', 'Lena West', password);
  const ends = '2099-07-14T12:00:00.000Z';
  await pool.query("INSERT INTO events (id,title,location,instructions) VALUES (10,'Stadtfest West','Musterhalle','Interner Treffpunkt')");
  await pool.query(`INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at) VALUES
    (11,10,'Aufbau','2099-07-14T08:00:00.000Z',$1,4,8000,'[]','["Wo?","Welche Erfahrung?"]','pool',NULL),
    (12,10,'Abbau','2099-07-14T08:00:00.000Z',$1,4,8000,'[]','["Erste Frage","Zweite Frage","Dritte Frage"]','pool','2099-07-10T12:00:00.000Z'),
    (13,10,'Einladung','2099-07-14T08:00:00.000Z',$1,4,8000,'[]','["Einladungsfrage"]','invite','2099-07-10T12:00:00.000Z'),
    (14,10,'Leere Antwort','2099-07-14T08:00:00.000Z',$1,4,8000,'[]','["Leere Frage"]','pool',NULL)`, [ends]);
  await pool.query("INSERT INTO invitations VALUES (13,$1)", [mira.id]);
  await pool.query(`INSERT INTO responses (shift,person,status,answers) VALUES
    (12,$1,'withdrawn','[null,"Alte gültige Antwort"]'),(14,$1,'interested','[" "]'),(11,$2,'interested','["Fremde Antwort","Fremde Erfahrung"]')`, [mira.id,lena.id]);
  await respond(pool, 11, mira.id, 0, ['Veraltete Antwort', 'Veraltete Erfahrung'], 'Europe/Berlin');
  await withdraw(pool, 11, mira.id, 1, 'interested');
  await respond(pool, 11, mira.id, 1, ['Tor 4\nSeiteneingang', 'Aufbau und Abbau'], 'Europe/Berlin');
  const view = (person: typeof mira, instant = ends) => staffHome(pool, { ...person, status: 'active' },
    'Europe/Berlin', { formContext: 'synthetic-context' }, new Date(instant));
  assert.doesNotMatch(responses(await view(mira, '2099-07-14T11:59:59.999Z')), /Meine Antworten|Seiteneingang|Alte gültige Antwort/);
  const before = (await pool.query('SELECT * FROM responses ORDER BY shift,person')).rows;
  const history = responses(await view(mira));
  assert.match(history, /<summary[^>]*>Meine Antworten<\/summary>.*Wo\?<\/dt>.*Tor 4\nSeiteneingang<\/dd>.*Welche Erfahrung\?<\/dt>.*Aufbau und Abbau/s);
  assert.match(history, /Schicht zurückgenommen.*Zweite Frage<\/dt>.*Alte gültige Antwort/s);
  assert.equal((history.match(/<summary[^>]*>Meine Antworten<\/summary>/g) ?? []).length, 2);
  assert.doesNotMatch(history, /Veraltete Antwort|Fremde Antwort|Erste Frage|Dritte Frage|Einladungsfrage|Leere Frage|Interner Treffpunkt|Interesse zurückziehen/);
  assert.doesNotMatch(responses(await view(lena)), /Seiteneingang|Alte gültige Antwort/);
  assert.deepEqual((await pool.query('SELECT * FROM responses ORDER BY shift,person')).rows, before);
  const erased = Bun.spawnSync([process.execPath, 'src/cli/people.ts', 'erase', mira.email, String(mira.id)],
    { env: { ...process.env, DATABASE_URL: url } });
  assert.equal(erased.exitCode, 0, erased.stderr.toString());
  const newMira = await seedPerson(pool, mira.email, 'Mira Nord', password);
  assert.notEqual(newMira.id, mira.id);
  assert.doesNotMatch(responses(await view(newMira)), /Meine Antworten|Seiteneingang|Alte gültige Antwort/);
});
