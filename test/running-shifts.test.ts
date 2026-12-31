import { expect, test } from 'bun:test';
import { staffHome } from '../src/views/staff';
import { personalHistoryForSession } from '../src/server/staff-shifts';
import { createTestDatabase, seedPerson, seedTestSession } from './runtime';

test('Personal unterscheidet laufende und zukünftige Einteilungen an beiden Zeitgrenzen', async () => {
  const { pool, close } = await createTestDatabase();
  try {
    const mira = await seedPerson(pool, 'mira@example.test', 'Mira Nord', 'synthetic-running-shifts');
    const leni = await seedPerson(pool, 'leni@example.test', 'Leni Süd', 'synthetic-running-shifts');
    await pool.query(`INSERT INTO events (id,title,location,instructions) VALUES
      (1,'Stadtfest','Musterhalle','Treffpunkt Tor 4'),(2,'Aufbau Süd','Nebenhalle','Interner Treffpunkt Süd');
      INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility) VALUES
      (1,1,'Gerade begonnen','2030-01-03T11:00:00.000Z','2030-01-03T12:00:00.000Z',1,4000,'[]','[]','pool'),
      (2,1,'Bevorstehend','2030-01-03T12:00:00.000Z','2030-01-03T13:00:00.000Z',1,6000,'[]','[]','pool'),
      (3,1,'Gerade beendet','2030-01-03T10:00:00.000Z','2030-01-03T11:00:00.000Z',1,2500,'[]','[]','pool'),
      (4,2,'Nur Leni','2030-01-03T11:00:00.000Z','2030-01-03T12:00:00.000Z',1,6500,'[]','[]','pool'),
      (5,1,'Nur Interesse','2030-01-04T11:00:00.000Z','2030-01-04T12:00:00.000Z',1,7500,'[]','[]','pool'),
      (6,1,'Zurückgenommen','2030-01-05T11:00:00.000Z','2030-01-05T12:00:00.000Z',1,8500,'[]','[]','pool');
      UPDATE shifts SET cancelled_at='2030-01-03T10:30:00.000Z' WHERE id=6;`);
    await pool.query(`INSERT INTO responses (shift,person,status,answers) VALUES
      (1,$1,'assigned','[]'),(2,$1,'assigned','[]'),(3,$1,'assigned','[]'),(4,$2,'assigned','[]'),
      (5,$1,'interested','[]'),(6,$1,'assigned','[]')`, [mira.id, leni.id]);
    const time = new Date('2030-01-03T11:00:00.000Z');
    const html = await staffHome(pool, { ...mira, status: 'active' }, 'Europe/Berlin', { formContext: 'synthetic-mira-session' }, time);
    const next = html.match(/<h2>Als Nächstes<\/h2>(.*?)<\/section>/s)?.[1];
    expect(html).toMatch(/Bevorstehende Schichten<\/span><strong>1<\/strong>/);
    const compensation = (amount: string) => `Erwartete Vergütung</span><strong>${amount}\u00a0€</strong><span class="muted">Für laufende und bevorstehende Schichten, für die du eingeteilt bist.</span>`;
    expect(html).toContain(compensation('100,00'));
    expect(next).toMatch(/Gerade begonnen.*Läuft.*Treffpunkt Tor 4/s);
    expect(next).not.toContain('cancel-1');
    expect(next).toContain('cancel-2');
    expect(next).not.toContain('Gerade beendet');
    expect(html).toMatch(/Meine Rückmeldungen.*Vergangene Rückmeldungen/s);
    expect(html).not.toContain('Gerade beendet');
    expect((await personalHistoryForSession(pool,mira.id,await seedTestSession(pool,mira.auth_id),time.toISOString()))?.map(shift => shift.title)).toEqual(['Gerade beendet']);
    expect(html).not.toContain('Nur Leni');
    expect(html).not.toContain('Interner Treffpunkt Süd');
    const other = await staffHome(pool, { ...leni, status: 'active' }, 'Europe/Berlin', { formContext: 'synthetic-leni-session' }, time);
    expect(other).toMatch(/Bevorstehende Schichten<\/span><strong>0<\/strong>/);
    expect(other).toMatch(/Als Nächstes.*Nur Leni.*Läuft.*Interner Treffpunkt Süd/s);
    expect(other).not.toContain('Treffpunkt Tor 4');
    const boundary = new Date('2030-01-03T12:00:00.000Z');
    const afterStart = await staffHome(pool, { ...mira, status: 'active' }, 'Europe/Berlin', { formContext: 'synthetic-mira-session' }, boundary);
    expect(afterStart).toMatch(/Bevorstehende Schichten<\/span><strong>0<\/strong>/);
    expect(afterStart).toContain(compensation('60,00'));
    const withoutAssignments = await staffHome(pool, { ...leni, status: 'active' }, 'Europe/Berlin', { formContext: 'synthetic-leni-session' }, boundary);
    expect(withoutAssignments).toContain(compensation('0,00'));
  } finally {
    await close();
  }
});
test('Personal sieht entzogene und zu kurze Nachweise an eigenen laufenden Einteilungen', async () => {
  const { pool, close } = await createTestDatabase();
  try {
    const mira = await seedPerson(pool, 'mira@example.test', 'Mira Nord', 'synthetic-running-proof');
    const leni = await seedPerson(pool, 'leni@example.test', 'Leni Süd', 'synthetic-running-proof');
    await pool.query(`INSERT INTO events(id,title,location) VALUES (10,'Stadtfest','Musterhalle');
      INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility) VALUES
        (11,10,'Funkdienst','2030-01-03T17:00:00Z','2030-01-04T23:15:00Z',1,8000,
          '[{"name":"funknachweis","timing":"assign"},{"name":"funknachweis","timing":"apply"}]','[]','pool'),
        (12,10,'Noch geplant','2030-01-05T05:00:00Z','2030-01-05T09:00:00Z',1,2500,
          '[{"name":"helferkarte","timing":"assign"}]','[]','pool'),
        (13,10,'Nur Leni','2030-01-03T17:00:00Z','2030-01-04T23:15:00Z',1,4000,'[]','[]','pool');`);
    await pool.query("INSERT INTO responses(shift,person,status,answers) VALUES (11,$1,'assigned','[]'),(12,$1,'assigned','[]'),(13,$2,'assigned','[]')",
      [mira.id, leni.id]);
    await pool.query("INSERT INTO qualifications(id,person,name,valid_until,verified) VALUES (1,$1,'funknachweis','2030-01-05',1)", [mira.id]);
    const options = { formContext: 'synthetic-mira-session' };
    const timezone = 'Europe/Berlin';
    const page = (date: string, person = mira) =>
      staffHome(pool, { ...person, status: 'active' }, timezone, options, new Date(date));
    const start = '2030-01-03T17:00:00.000Z';
    const during = '2030-01-04T22:59:59.999Z';
    const end = '2030-01-04T23:15:00.000Z';
    const summary = (html: string) => html.match(/<h2>Als Nächstes<\/h2>(.*?)<\/section>/s)?.[1] ?? '';
    const warning = /Fehlende geprüfte Nachweise: funknachweis<\/p>/;
    const assignments = () => pool.query('SELECT * FROM responses ORDER BY shift,person').then(result => result.rows);
    const original = await assignments();
    expect(summary(await page(start))).not.toMatch(warning);
    await pool.query('UPDATE qualifications SET verified=0 WHERE id=1');
    const before = summary(await page('2030-01-03T16:59:59.999Z'));
    expect(before).toMatch(warning);
    expect(before).not.toContain('Läuft');
    for (const date of [start, during, '2030-01-04T23:14:59.999Z']) {
      const current = await page(date);
      expect(summary(current)).toMatch(/Funkdienst[\s\S]*?Läuft[\s\S]*?Fehlende geprüfte Nachweise: funknachweis<\/p>[\s\S]*?href="\/#profil">Qualifikationen ansehen/);
      expect(summary(current)).toMatch(/Noch geplant[\s\S]*?Fehlende geprüfte Nachweise: helferkarte/);
      expect(current).toMatch(/Erwartete Vergütung<\/span><strong>105,00\s€/);
    }
    expect(await page(during, leni)).not.toMatch(warning);
    expect(summary(await page(end))).not.toMatch(warning);
    await pool.query("UPDATE qualifications SET verified=1,valid_until='2030-01-04' WHERE id=1");
    expect(summary(await page(during))).toMatch(warning);
    await pool.query("UPDATE qualifications SET valid_until='2030-01-05' WHERE id=1");
    expect(summary(await page(during))).not.toMatch(warning);
    await pool.query("UPDATE qualifications SET verified=0 WHERE id=1");
    await pool.query("UPDATE shifts SET cancelled_at='2030-01-04T22:00:00Z' WHERE id=11");
    expect(summary(await page(during))).not.toMatch(warning);
    expect(await assignments()).toEqual(original);
  } finally {
    await close();
  }
});
