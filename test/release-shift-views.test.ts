import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adminHome, adminShiftPage } from '../src/views/admin';
import { staffHome } from '../src/views/staff';
import { createTestDatabase, seedPerson } from './runtime';

const timezone = 'Europe/Berlin';
const context = 'synthetic-release-shift-form-context';

test('Disposition kennzeichnet veröffentlichte Schichten an den Zeitgrenzen', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const admin = await seedPerson(pool, 'dispo@example.test', 'Dispo Beispiel', 'synthetic-dispo-pass', 'admin');
  await pool.query("INSERT INTO events(id,title,location) VALUES (10,'Stadtfest','Musterhalle')");
  await pool.query(`INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at) VALUES
    (11,10,'Poolschicht','2099-08-01T10:00:00.000Z','2099-08-01T11:00:00.000Z',1,8000,'[]','[]','pool',NULL),
    (12,10,'Einladung','2099-08-01T10:00:00.000Z','2099-08-01T11:00:00.000Z',1,8000,'[]','[]','invite',NULL),
    (13,10,'Entwurf','2099-08-01T10:00:00.000Z','2099-08-01T11:00:00.000Z',1,8000,'[]','[]','draft',NULL),
    (14,10,'Rücknahme','2099-08-01T10:00:00.000Z','2099-08-01T11:00:00.000Z',1,8000,'[]','[]','pool','2099-08-01T09:00:00.000Z')`);

  const render = (time: string) => adminHome(pool, admin, timezone, context, context,
    undefined, undefined, undefined, undefined, new Date(time));
  const card = (html: string, id: number) => html.split(`id="shift-${id}"`)[1]?.split('</p>')[0] ?? '';

  const before = await render('2099-08-01T09:59:59.999Z');
  assert.doesNotMatch(before, />Läuft</);
  const during = await render('2099-08-01T10:00:00.000Z');
  assert.match(card(during, 11), /Im Pool sichtbar[^]*Läuft/);
  assert.match(card(during, 12), /Nur auf Einladung[^]*Läuft/);
  assert.match(card(during, 13), /Entwurf/);
  const archive = await adminShiftPage(pool, admin, timezone, context, { event:10, history:true }, undefined, new Date('2099-08-01T10:00:00Z'));
  assert.match(card(archive ?? '', 14), /Schicht zurückgenommen/);
  assert.doesNotMatch(card(during, 13) + card(archive ?? '', 14), /Läuft/);
  const ended = await render('2099-08-01T11:00:00.000Z');
  assert.doesNotMatch(ended, />Läuft</);
  assert.match(ended, /Frühere und zurückgenommene Schichten/);
  assert.doesNotMatch(ended, /id="shift-11"/);
});

test('Personal kann die Detail-Links gleich benannter sichtbarer Angebote zuordnen', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const person = await seedPerson(pool, 'mira@example.test', 'Mira Beispiel', 'synthetic-personal-pass');
  const other = await seedPerson(pool, 'kim@example.test', 'Kim Beispiel', 'synthetic-personal-pass');
  await pool.query(`INSERT INTO events(id,title,location) VALUES
    (10,'Stadtfest','Musterhalle'), (20,'Stadtfest','Musterhalle'), (30,'Sportfest','Musterhalle')`);
  await pool.query(`INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility) VALUES
    (11,10,'Aufbau','2099-08-01T10:00:00.000Z','2099-08-01T11:00:00.000Z',1,8000,'[]','[]','pool'),
    (12,10,'Aufbau','2099-08-01T10:00:00.000Z','2099-08-01T11:00:00.000Z',1,8000,'[]','[]','invite'),
    (13,20,'Aufbau','2099-08-01T10:00:00.000Z','2099-08-01T11:00:00.000Z',1,8000,'[]','[]','pool'),
    (14,10,'Aufbau','2099-08-02T10:00:00.000Z','2099-08-02T11:00:00.000Z',1,8000,'[]','[]','pool'),
    (15,30,'Aufbau','2099-08-01T10:00:00.000Z','2099-08-01T11:00:00.000Z',1,8000,'[]','[]','pool'),
    (16,30,'Aufbau','2099-08-01T10:00:00.000Z','2099-08-01T11:00:00.000Z',1,8000,'[]','[]','invite')`);
  await pool.query('INSERT INTO invitations(shift,person) VALUES (12,$1),(16,$2)', [person.id, other.id]);
  await pool.query("INSERT INTO responses(shift,person,status,answers) VALUES (13,$1,'assigned','[]')", [other.id]);

  const render = (offerDay?: string) => staffHome(pool, { ...person, status: 'active' }, timezone,
    { formContext: context, offerFilters: { day: offerDay, location: undefined, invalidDay: false } }, new Date('2099-08-01T09:00:00.000Z'));
  const html = await render();
  const cards = html.match(/<li>[^]*?<\/li>/g) ?? [];
  for (const id of [11, 12, 13]) {
    const action = id === 13 ? 'Für die Nachbesetzung vormerken' : 'Schicht ansehen';
    const card = cards.find(card => card.includes(`href="/schichten/${id}"`));
    assert.ok(card);
    assert.ok(card.includes(`>Schicht #${id}</p>`));
    assert.equal(card.includes('>Persönliche Einladung</p>'), id === 12);
    assert.match(card, new RegExp(`<a href="/schichten/${id}" aria-label="${action}: Stadtfest[^"]+Schicht #${id}">${action}</a>`));
  }
  assert.match(html, /href="\/schichten\/14" aria-label="Schicht ansehen: Stadtfest · Aufbau · 02\.08\.2099[^"]+"/);
  assert.match(html, /href="\/schichten\/15" aria-label="Schicht ansehen: Sportfest · Aufbau[^"]+"/);
  assert.doesNotMatch(html, /Schicht #1[456]|href="\/schichten\/16"/);
  const filtered = await render('2099-08-02');
  assert.match(filtered, /href="\/schichten\/14\?schichttag=2099-08-02"/);
  assert.doesNotMatch(filtered, /href="\/schichten\/1[12356](?:\?|")/);
});
