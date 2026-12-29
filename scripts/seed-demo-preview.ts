import { createPerson } from '../src/server/auth';
import { createPool, first, writeTransaction } from '../src/server/db';
import { demoDatabase, demoEmail, setupPreviewBinding } from '../src/server/demo-preview';
import { webConfig } from '../src/server/web-config';

const name = demoDatabase;
const { demo, origin } = webConfig(process.env);
const secret = process.env.CREW_AUTH_SECRET ?? '';
if (process.env.PGDATABASE !== name || process.env.PGHOST !== 'postgres' || process.env.DATABASE_URL || process.env.CREW_REGISTRATION !== 'paused'
  || process.env.CREW_DEMO_SEED !== name) {
  throw new Error('Das Skript benötigt eine ausdrücklich ausgewählte, isolierte Crew-Vorschaudatenbank.');
}
if (!demo) throw new Error('CREW_DEMO_PREVIEW muss für die Auswahl der Vorschau gesetzt sein.');
const passwordHash = await Bun.password.hash(demo.password);

const pool = createPool();
try {
  await writeTransaction(pool, async db => {
    const target = await first<{ name: string; empty: boolean }>(db, `SELECT current_database() AS name,
      NOT EXISTS(SELECT 1 FROM people) AND NOT EXISTS(SELECT 1 FROM events)
        AND NOT EXISTS(SELECT 1 FROM auth_sessions) AND NOT EXISTS(SELECT 1 FROM auth_verifications)
        AND NOT EXISTS(SELECT 1 FROM sqlite_import) AND NOT EXISTS(SELECT 1 FROM erased_ids WHERE greatest<>0) AS empty`);
    if (target?.name !== name || !target.empty) throw new Error('Die Crew-Vorschaudatenbank ist nicht neu und leer.');

    const person = await createPerson(db, demoEmail, 'Mira Beispiel', passwordHash, 'staff');
    await db.query("UPDATE people SET status='active' WHERE id=$1", [person.id]);
    await setupPreviewBinding(db, secret, origin, demo.generation, person.auth_id);
    const event = await first<{ id: number }>(db, `INSERT INTO events(title,location,instructions)
      VALUES ('Stadtfest West','Musterhalle','Treffpunkt Tor 4') RETURNING id`);
    if (!event) throw new Error('Das Demo-Ereignis konnte nicht angelegt werden.');
    const starts = new Date(Date.now() + 10 * 86_400_000);
    const middle = new Date(starts.getTime() + 4 * 3_600_000);
    const ends = new Date(middle.getTime() + 2 * 3_600_000);
    const shifts = await db.query<{ id: number; visibility: 'pool' | 'invite' }>(`INSERT INTO shifts(event,title,starts,ends,slots,cents,requirements,questions,visibility)
      VALUES ($1,'Aufbau',$2,$3,1,8000,'[]','[]','pool'),($1,'Abbau',$3,$4,1,4500,'[]','[]','invite') RETURNING id,visibility`,
    [event.id, starts.toISOString(), middle.toISOString(), ends.toISOString()]);
    const poolShift = shifts.rows.find(shift => shift.visibility === 'pool');
    const invitedShift = shifts.rows.find(shift => shift.visibility === 'invite');
    if (!poolShift || !invitedShift) throw new Error('Die Demo-Schichten konnten nicht angelegt werden.');
    await db.query("INSERT INTO responses(shift,person,status,answers) VALUES ($1,$2,'assigned','[]')",
      [poolShift.id, person.id]);
    await db.query('INSERT INTO invitations(shift,person) VALUES ($1,$2)', [invitedShift.id, person.id]);
  });
  console.log('Die isolierte Crew-Vorschau enthält ein aktives synthetisches Poolkonto.');
} finally {
  await pool.end();
}
