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
  await insert(8, 'Offenes Interesse endet', '2030-07-14T10:00:00.000Z', now);
  await insert(9, 'Eigener Rückzug', '2030-07-13T10:00:00.000Z', '2030-07-13T13:00:00.000Z');
  await insert(10, 'Durch Dispo freigegeben', '2030-07-13T10:00:00.000Z', '2030-07-13T13:00:00.000Z');
  await insert(11, 'Offenes Interesse bei Absage', '2030-07-13T10:00:00.000Z', '2030-07-13T13:00:00.000Z', now);
  await db.query(`INSERT INTO responses (shift,person,status,answers) VALUES
    (1,$1,'assigned','[]'),(2,$1,'assigned','[]'),(3,$1,'assigned','[]'),(4,$1,'interested','[]'),(7,$2,'withdrawn','[]'),
    (8,$1,'interested','[]'),(9,$1,'withdrawn','[]'),(10,$1,'withdrawn','[]'),(11,$1,'interested','[]')`, [mira.id,lena.id]);
  await db.query('UPDATE responses SET released_by_dispo=1 WHERE shift=10');
  await db.query('INSERT INTO invitations VALUES (5,$1),(6,$1)', [mira.id]);

  const snapshot = () => db.query("SELECT row_to_json(r) AS response, row_to_json(s) AS shift FROM responses r JOIN shifts s ON r.shift=s.id WHERE r.shift=8");
  const before = (await snapshot()).rows;
  const portal = await staffHome(db, { ...mira, status: 'active' }, 'Europe/Berlin', { formContext: 'synthetic-context' }, new Date(now));
  const section = responses(portal);
  const [current, history] = section.split('<details>');
  assert.ok(history, 'Vergangene Rückmeldungen haben einen eigenen aufklappbaren Abschnitt.');
  assert.match(current, /Läuft noch[\s\S]+Spätere Bewerbung[\s\S]+Interesse zurückziehen[\s\S]+Künftige Rücknahme/);
  assert.doesNotMatch(current, /Endet jetzt|Vergangener Aufbau|Vergangene Rücknahme/);
  assert.match(history, /<summary>Vergangene Rückmeldungen<\/summary>/);
  assert.match(history, /Endet jetzt[\s\S]+Vergangener Aufbau/);
  assert.match(history, /Endet jetzt<\/h3>(?:(?!<\/li>)[\s\S])*Eingeteilt/);
  assert.match(history, /Vergangene Rücknahme/);
  assert.match(history, /Offenes Interesse endet<\/h3>(?:(?!<\/li>)[\s\S])*Nicht eingeteilt/);
  assert.match(history, /Eigener Rückzug<\/h3>(?:(?!<\/li>)[\s\S])*Zurückgezogen/);
  assert.match(history, /Durch Dispo freigegeben<\/h3>(?:(?!<\/li>)[\s\S])*Durch die Dispo freigegeben/);
  assert.match(history, /Offenes Interesse bei Absage<\/h3>(?:(?!<\/li>)[\s\S])*Schicht zurückgenommen/);
  assert.doesNotMatch(history, /Künftige Rücknahme|Interesse zurückziehen/);
  assert.doesNotMatch(portal, /Lenis Rückmeldung/);
  assert.match(portal, /Erwartete Vergütung<\/span><strong>40,00\s€/);
  assert.match(current, /40,00\s€<\/strong> pro Schicht · 1 von 1 Plätzen besetzt/);

  const other = responses(await staffHome(db, { ...lena, status: 'active' }, 'Europe/Berlin', { formContext: 'synthetic-context' }, new Date(now)));
  assert.match(other, /Du hast keine aktuellen Rückmeldungen/);
  assert.match(other, /Vergangene Rückmeldungen[\s\S]+Lenis Rückmeldung/);
  assert.doesNotMatch(other, /Läuft noch|Vergangener Aufbau|Spätere Bewerbung|Rücknahme/);
  assert.doesNotMatch(other, /Offenes Interesse endet|Nicht eingeteilt/);

  for (const time of ['2030-07-14T09:59:59.999Z', '2030-07-14T11:59:59.999Z']) {
    const early = responses(await staffHome(db, { ...mira, status: 'active' }, 'Europe/Berlin',
      { formContext: 'synthetic-context' }, new Date(time))).split('<details>')[0];
    assert.match(early, /Offenes Interesse endet<\/h3>(?:(?!<\/li>)[\s\S])*Interesse gemeldet/);
    assert.doesNotMatch(early, /Nicht eingeteilt/);
  }
  assert.deepEqual((await snapshot()).rows, before);
});

function responses(html: string) {
  const section = /<section id="bewerbungen">([\s\S]*?)<\/section>/.exec(html);
  assert.ok(section);
  return section[1];
}
