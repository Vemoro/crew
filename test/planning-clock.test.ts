import assert from 'node:assert/strict';
import { setSystemTime } from 'bun:test';
import { test } from 'node:test';
import { adminHome } from '../src/views/admin';
import { staffHome } from '../src/views/staff';
import { createTestDatabase, seedPerson } from './runtime';

test('Personal und Dispo behalten bei versetzter Anwendungsuhr die laufende Schicht', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const password = 'synthetic-planning-clock';
  const admin = await seedPerson(pool,'dispo@example.test','Dispo Beispiel',password,'admin');
  const mira = await seedPerson(pool,'mira@example.test','Mira Nord',password);
  const noa = await seedPerson(pool,'noa@example.test','Noa West',password);
  const clock = (await pool.query<{ at: Date }>('SELECT clock_timestamp() AS at')).rows[0].at;
  const begins = new Date(clock.getTime() - 60_000).toISOString();
  const ends = new Date(clock.getTime() + 60_000).toISOString();
  await pool.query(`INSERT INTO events (id,title,location,instructions)
    VALUES (10,'Stadtfest','Musterhalle','Treffpunkt Tor 4')`);
  await pool.query(`INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    VALUES (11,10,'Eigener Funkdienst',$1,$2,2,8000,'[]','[]','invite'),
    (12,10,'Fremde Einladung','2099-01-03T11:00:00.000Z','2099-01-03T13:00:00.000Z',2,8000,'[]','[]','invite')`, [begins,ends]);
  await pool.query('INSERT INTO invitations VALUES (11,$1),(12,$2)', [mira.id,noa.id]);
  await pool.query(`INSERT INTO responses (shift,person,status,answers) VALUES (11,$1,'assigned','[]')`, [mira.id]);

  const timezone = 'Europe/Berlin';
  const formContext = 'synthetic-clock-portal';
  const firstView = (person: typeof mira) => staffHome(pool,{...person,status:'active'},timezone,{formContext});
  for (const skew of [-120_000,120_000]) {
    try {
      setSystemTime(new Date(clock.getTime() + skew));
      const portal = await firstView(mira);
      const inside = portal.match(/<h2>Als Nächstes<\/h2>(.*?)<\/section>/s)?.[1];
      assert.match(portal,/Bevorstehende Schichten<\/span><strong>0<\/strong>/);
      assert.match(portal,/Erwartete Vergütung<\/span><strong>80,00\s€/);
      assert.match(inside ?? '',/Eigener Funkdienst.*Läuft/s);
      assert.doesNotMatch(portal,/Fremde Einladung|cancel-11/);
      const other = await firstView(noa);
      assert.doesNotMatch(other,/Eigener Funkdienst|Treffpunkt Tor 4/);
      const dispo = await adminHome(pool,admin,timezone,formContext,'synthetic-clock-secret');
      assert.match(dispo,/id="shift-11"/);
      assert.doesNotMatch(dispo,/id="cancel-dispo-11"|data-shift-history="true"/);
      assert.match(dispo,/id="cancel-dispo-12"/);
    } finally {
      setSystemTime();
    }
  }
  assert.deepEqual((await pool.query('SELECT starts,ends FROM shifts WHERE id=11')).rows,[{starts:begins,ends}]);
});
