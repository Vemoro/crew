import assert from 'node:assert/strict';
import { test } from 'node:test';
import { staffHome } from '../src/views/staff';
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

test('Schichtlisten brechen gleiche Startzeiten stabil mit der Schicht-ID', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const mira = await seedPerson(pool, 'mira@example.test', 'Mira Nord', 'synthetic-order-password');
  const other = await seedPerson(pool, 'noa@example.test', 'Noa', 'synthetic-order-password');
  const now = new Date('2030-07-14T12:00:00.000Z');
  await pool.query(`INSERT INTO events (id,title,location) VALUES (1,'Stadtfest West','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at) VALUES
    (20,1,'Aktuelle Antwort','2030-07-15T10:00:00.000Z','2030-07-15T12:00:00.000Z',2,8000,'[]','[]','pool',NULL),
    (10,1,'Aktuelle abgesagte Einladung','2030-07-15T10:00:00.000Z','2030-07-15T12:00:00.000Z',2,8000,'[]','[]','invite','2030-07-13T10:00:00.000Z'),
    (30,1,'Vergangene Antwort','2030-07-13T10:00:00.000Z','2030-07-13T12:00:00.000Z',2,8000,'[]','[]','invite',NULL),
    (40,1,'Vergangene abgesagte Einladung','2030-07-13T10:00:00.000Z','2030-07-13T12:00:00.000Z',2,8000,'[]','[]','invite','2030-07-12T10:00:00.000Z'),
    (60,1,'Später erfasstes Poolangebot','2030-07-16T10:00:00.000Z','2030-07-16T12:00:00.000Z',2,8000,'[]','[]','pool',NULL),
    (50,1,'Persönliches Angebot','2030-07-16T10:00:00.000Z','2030-07-16T12:00:00.000Z',2,8000,'[]','[]','invite',NULL),
    (80,1,'Alte Einteilung B','2030-07-17T10:00:00.000Z','2030-07-17T12:00:00.000Z',2,8000,'[]','[]','pool',NULL),
    (70,1,'Alte Einteilung A','2030-07-17T10:00:00.000Z','2030-07-17T12:00:00.000Z',2,8000,'[]','[]','pool',NULL);`);
  await pool.query('INSERT INTO invitations VALUES (10,$1),(30,$1),(40,$1),(50,$1)', [mira.id]);
  await pool.query(`INSERT INTO responses (shift,person,status,answers) VALUES
    (20,$1,'interested','[]'),(30,$1,'assigned','[]'),(80,$1,'assigned','[]'),(70,$1,'assigned','[]')`, [mira.id]);
  const portal = (person: typeof mira) => staffHome(pool, { ...person, status: 'active' }, 'Europe/Berlin', { formContext:'synthetic-order' }, now);
  const verify = async () => {
    const html = await portal(mira);
    const [current, history] = responses(html).split('<details>');
    assert.match(current, /Aktuelle abgesagte Einladung[^]*Aktuelle Antwort/);
    assert.match(history, /Vergangene Antwort[^]*Vergangene abgesagte Einladung/);
    assert.match(html.match(/<h2>Als Nächstes<\/h2>(.*?)<\/section>/s)?.[1] ?? '', /Alte Einteilung A[^]*Alte Einteilung B/);
    assert.match(html.match(/<section id="schichten">([^]*?)<\/section>/)?.[1] ?? '', /Persönliches Angebot[^]*Später erfasstes Poolangebot/);
  };
  await verify();
  await pool.query("UPDATE events SET reference='Geänderte Testreferenz' WHERE id=1");
  await verify();
  const otherHtml = await portal(other);
  assert.match(otherHtml, /Später erfasstes Poolangebot/);
  assert.doesNotMatch(otherHtml, /Persönliches Angebot|Aktuelle abgesagte Einladung|Vergangene (?:Antwort|abgesagte Einladung)/);
  assert.doesNotMatch(responses(otherHtml), /Aktuelle Antwort|Alte Einteilung/);
});
