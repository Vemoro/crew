import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeTransaction, type Query } from '../src/server/db';
import { assign, inviteToShift, respond } from '../src/server/planning';
import { shiftView } from '../src/views/staff';
import { createTestDatabase, seedPerson } from './runtime';

for (const visibility of ['pool','invite'] as const) {
  test(`Das Schichtdetail liest Einteilung und Belegung am selben Stand (${visibility})`, async t => {
    const { pool, close } = await createTestDatabase();
    t.after(close);
    const person = await seedPerson(pool, 'mira@example.test', 'Mira Beispiel', 'synthetic-shift-detail-password');
    const timezone = 'Europe/Berlin';
    await pool.query("INSERT INTO events(id,title,location,instructions) VALUES (10,'Stadtfest','Musterhalle','Treffpunkt Tor 3')");
    await pool.query(`INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
      VALUES (11,10,'Funkdienst','2099-01-03T11:00:00.000Z','2099-01-03T13:00:00.000Z',1,8000,'[]',$1,$2)`,
    [JSON.stringify(['Wann kannst du vor Ort sein?']),visibility]);
    const invitation = await writeTransaction(pool, async db => {
      if (visibility === 'pool') return null;
      await inviteToShift(db,11,person.id,1);
      const { rows } = await db.query<{ attempt: string }>('SELECT attempt FROM invitations WHERE shift=$1 AND person=$2',[11,person.id]);
      return rows[0].attempt;
    });
    await writeTransaction(pool, db => respond(db,11,person.id,0,['Eine Stunde früher'],timezone,invitation));

    const reader = await pool.connect();
    let shiftRead = false;
    const query = async (sql: string, values: unknown[] = []) => {
      if (shiftRead || !sql.includes('FROM shifts s JOIN events')) return pool.query(sql, values);
      const result = await reader.query(sql, values);
      shiftRead = true;
      await writeTransaction(pool, db => assign(db,11,person.id,1,timezone,visibility === 'invite' ? 2 : 1));
      return result;
    };
    const activePerson = { ...person, status: 'active' as const };
    const render = (db: Query) => shiftView(db,activePerson,11,timezone,'synthetic-shift-detail-context');

    let interrupted: string | null;
    try {
      interrupted = await render({ query: query as Query['query'] });
    } finally { reader.release(); }
    assert.ok(shiftRead);
    assert.ok(interrupted);
    assert.match(interrupted, /0 von 1 Plätzen besetzt/);
    assert.match(interrupted, /Interesse gemeldet/);
    assert.match(interrupted, /Eine Stunde früher/);
    assert.doesNotMatch(interrupted, /Eingeteilt|Treffpunkt Tor 3/);

    const refreshed = await render(pool);
    assert.ok(refreshed);
    assert.match(refreshed, /1 von 1 Plätzen besetzt/);
    assert.match(refreshed, /Eingeteilt/);
    assert.match(refreshed, /Eine Stunde früher/);
    assert.match(refreshed, /Treffpunkt Tor 3/);
  });
}
