import assert from 'node:assert/strict';
import { test } from 'node:test';
import { staffHome } from '../src/views/staff';
import { personalHistoryForSession } from '../src/server/staff-shifts';
import { personalHistoryView } from '../src/views/staff-responses';
import { createTestDatabase, seedPerson, seedTestSession } from './runtime';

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
  const current = section;
  const history = personalHistoryView(mira,'Europe/Berlin','synthetic-context',(await personalHistoryForSession(db,mira.id,await seedTestSession(db,mira.auth_id),now)) ?? []);
  assert.match(current, /Läuft noch[\s\S]+Spätere Bewerbung[\s\S]+Interesse zurückziehen[\s\S]+Künftige Rücknahme/);
  assert.doesNotMatch(current, /Endet jetzt|Vergangener Aufbau|Vergangene Rücknahme/);
  assert.match(current, /href="\/rueckmeldungen\/verlauf">Vergangene Rückmeldungen/);
  assert.match(history, /<h1[^>]*>Vergangene Rückmeldungen/);
  assert.match(history, /Endet jetzt[\s\S]+Vergangener Aufbau/);
  assert.match(history, /Vergangene Rücknahme/);
  assert.doesNotMatch(history, /Künftige Rücknahme|Interesse zurückziehen/);
  assert.doesNotMatch(portal, /Lenis Rückmeldung/);
  assert.match(portal, /Erwartete Vergütung<\/span><strong>40,00\s€/);
  assert.match(current, /40,00\s€<\/strong> pro Schicht · 1 von 1 Plätzen besetzt/);

  const other = responses(await staffHome(db, { ...lena, status: 'active' }, 'Europe/Berlin', { formContext: 'synthetic-context' }, new Date(now)));
  assert.match(other, /Du hast keine aktuellen Rückmeldungen/);
  assert.match(other, /href="\/rueckmeldungen\/verlauf">Vergangene Rückmeldungen/);
  assert.doesNotMatch(other, /Lenis Rückmeldung/);
  assert.match(personalHistoryView(lena,'Europe/Berlin','synthetic-context',(await personalHistoryForSession(db,lena.id,await seedTestSession(db,lena.auth_id),now)) ?? []), /Lenis Rückmeldung/);
  assert.doesNotMatch(other, /Läuft noch|Vergangener Aufbau|Spätere Bewerbung|Rücknahme/);
});

function responses(html: string) {
  const section = /<section id="bewerbungen"[^>]*>([\s\S]*?)<\/section>/.exec(html);
  assert.ok(section);
  return section[1];
}

test('Aktuelle Portallisten sortieren nach Zeitpunkt und brechen Gleichstand mit der Schicht-ID', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const mira = await seedPerson(pool, 'mira@example.test', 'Mira Nord', 'synthetic-order-password');
  const lena = await seedPerson(pool, 'lena@example.test', 'Lena West', 'synthetic-order-password');
  const now = new Date('2030-07-14T12:00:00Z');
  await pool.query(`INSERT INTO events(id,title,location) VALUES
    (1,'Stadtfest West','Musterhalle'),(2,'Weitere Lesung','Bibliothek');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at) VALUES
    (20,1,'Antwort B','2030-07-15T10:00:00Z','2030-07-15T12:00:00Z',2,8000,'[]','[]','pool',NULL),
    (10,1,'Einladung A geschlossen','2030-07-15T11:00:00+01:00','2030-07-15T12:00:00Z',2,8000,'[]','[]','invite','2030-07-14T10:00:00Z'),
    (40,1,'Poolangebot B','2030-07-16T10:00:00Z','2030-07-16T12:00:00Z',2,8000,'[]','[]','pool',NULL),
    (30,1,'Persönliches Angebot A','2030-07-16T11:00:00+01:00','2030-07-16T12:00:00Z',2,8000,'[]','[]','invite',NULL),
    (50,1,'Früheres Angebot','2030-07-16T12:00:00+03:00','2030-07-16T12:00:00Z',2,8000,'[]','[]','pool',NULL),
    (70,1,'Einteilung B','2030-07-17T10:00:00Z','2030-07-17T12:00:00Z',2,8000,'[]','[]','pool',NULL),
    (60,1,'Einteilung A','2030-07-17T11:00:00+01:00','2030-07-17T12:00:00Z',2,8000,'[]','[]','pool',NULL);`);
  await pool.query('INSERT INTO invitations(shift,person) VALUES (10,$1),(30,$1)', [mira.id]);
  await pool.query(`INSERT INTO responses(shift,person,status,answers) VALUES
    (20,$1,'interested','["Eigene Antwort"]'),(60,$1,'assigned','[]'),(70,$1,'assigned','[]'),
    (20,$2,'withdrawn','["Andere Antwort"]')`, [mira.id,lena.id]);
  const portal = (person: typeof mira) => staffHome(pool, { ...person, status: 'active' }, 'Europe/Berlin',
    { formContext: 'synthetic-order' }, now);
  const verify = async () => {
    const html = await portal(mira);
    assert.match(responses(html), /Einladung A geschlossen[\s\S]+Antwort B/);
    assert.match(html.match(/<section id="schichten"[^>]*>([\s\S]*?)<\/section>/)?.[1] ?? '',
      /Früheres Angebot[\s\S]+Persönliches Angebot A[\s\S]+Poolangebot B/);
    assert.match(html.match(/<section id="einteilungen"[^>]*>([\s\S]*?)<\/section>/)?.[1] ?? '', /Einteilung A[\s\S]+Einteilung B/);
  };
  await verify();
  await pool.query("UPDATE events SET reference='Unabhängige Änderung' WHERE id=2");
  await verify();
  const other = await portal(lena);
  assert.match(responses(other), /Antwort B[\s\S]+Zurückgezogen/);
  assert.match(other, /Poolangebot B/);
  assert.doesNotMatch(other, /Einladung A geschlossen|Persönliches Angebot A|Eigene Antwort/);
});
