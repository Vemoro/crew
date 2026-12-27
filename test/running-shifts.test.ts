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
      (4,2,'Nur Leni','2030-01-03T11:00:00.000Z','2030-01-03T12:00:00.000Z',1,6500,'[]','[]','pool');`);
    await pool.query("INSERT INTO responses (shift,person,status,answers) VALUES (1,$1,'assigned','[]'),(2,$1,'assigned','[]'),(3,$1,'assigned','[]'),(4,$2,'assigned','[]')", [mira.id, leni.id]);
    const time = new Date('2030-01-03T11:00:00.000Z');
    const html = await staffHome(pool, { ...mira, status: 'active' }, 'Europe/Berlin', { formContext: 'synthetic-mira-session' }, time);
    const next = html.match(/<h2>Als Nächstes<\/h2>(.*?)<\/section>/s)?.[1];
    expect(html).toMatch(/Bevorstehende Schichten<\/span><strong>1<\/strong>/);
    expect(html).toMatch(/Erwartete Vergütung<\/span><strong>100,00\s€/);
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
  } finally {
    await close();
  }
});
