import { expect, setSystemTime, test } from 'bun:test';
import { staffHome } from '../src/views/staff';
import { createTestDatabase, seedPerson } from './runtime';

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
      UPDATE shifts SET cancelled_at = '2030-01-03T10:30:00.000Z' WHERE id = 6;`);
    await pool.query(`INSERT INTO responses (shift,person,status,answers) VALUES
      (1,$1,'assigned','[]'),(2,$1,'assigned','[]'),(3,$1,'assigned','[]'),(4,$2,'assigned','[]'),
      (5,$1,'interested','[]'),(6,$1,'assigned','[]')`, [mira.id, leni.id]);
    setSystemTime(new Date('2030-01-03T11:00:00.000Z'));
    const html = await staffHome(pool, { ...mira, status: 'active' }, 'Europe/Berlin', { formContext: 'synthetic-mira-session' });
    const next = html.match(/<h2>Als Nächstes<\/h2>(.*?)<\/section>/s)?.[1];
    expect(html).toMatch(/Bevorstehende Schichten<\/span><strong>1<\/strong>/);
    expect(html).toMatch(/Erwartete Vergütung<\/span><strong>100,00\s€/);
    expect(html).toContain('Laufende und bevorstehende Schichten');
    expect(next).toMatch(/Gerade begonnen.*Läuft.*Treffpunkt Tor 4/s);
    expect(next).not.toContain('cancel-1');
    expect(next).toContain('cancel-2');
    expect(next).not.toContain('Gerade beendet');
    expect(html).toMatch(/Meine Rückmeldungen.*Gerade beendet/s);
    expect(html).not.toContain('Nur Leni');
    expect(html).not.toContain('Interner Treffpunkt Süd');
    const other = await staffHome(pool, { ...leni, status: 'active' }, 'Europe/Berlin', { formContext: 'synthetic-leni-session' });
    expect(other).toMatch(/Bevorstehende Schichten<\/span><strong>0<\/strong>/);
    expect(other).toMatch(/Als Nächstes.*Nur Leni.*Läuft.*Interner Treffpunkt Süd/s);
    expect(other).not.toContain('Treffpunkt Tor 4');
    setSystemTime(new Date('2030-01-03T12:00:00.000Z'));
    const afterStart = await staffHome(pool, { ...mira, status: 'active' }, 'Europe/Berlin', { formContext: 'synthetic-mira-session' });
    expect(afterStart).toMatch(/Erwartete Vergütung<\/span><strong>60,00\s€/);
    const withoutAssignments = await staffHome(pool, { ...leni, status: 'active' }, 'Europe/Berlin', { formContext: 'synthetic-leni-session' });
    expect(withoutAssignments).toMatch(/Erwartete Vergütung<\/span><strong>0,00\s€/);
    expect(withoutAssignments).toContain('Laufende und bevorstehende Schichten');
  } finally {
    setSystemTime();
    await close();
  }
});
