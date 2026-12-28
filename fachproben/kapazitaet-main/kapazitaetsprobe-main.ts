import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { PoolClient } from 'pg';

const local = (path: string) => import(pathToFileURL(resolve(path)).href);
const { createTestDatabase, seedPerson } = await local('test/runtime.ts');
const { writeTransaction } = await local('src/server/db.ts');
const { assign } = await local('src/server/planning.ts');
const { pool, close } = await createTestDatabase();
const password = 'synthetic-capacity-race';
const timezone = 'Europe/Berlin';

try {
  const assigned = await seedPerson(pool, 'mira@example.test', 'Mira Beispiel', password);
  const interested = await seedPerson(pool, 'leni@example.test', 'Leni Beispiel', password);
  await pool.query(`INSERT INTO events(id,title,location) VALUES (10,'Stadtfest West','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility,anonymous_assigned)
    SELECT id,10,format('Aufbau %s',id),starts,ends,3,8000,'[]','["Welche Aufgabe?"]',visibility,1
    FROM (VALUES (11,'pool','2099-01-03T11:00:00Z','2099-01-03T13:00:00Z'),
      (12,'invite','2099-01-04T11:00:00Z','2099-01-04T13:00:00Z')) AS fixture(id,visibility,starts,ends)`);
  await pool.query(`INSERT INTO responses(shift,person,status,answers)
    SELECT id,$1::integer,'assigned','["Bühne vorbereiten"]' FROM shifts
    UNION ALL SELECT id,$2::integer,'interested','["Tische aufbauen"]' FROM shifts`, [assigned.id, interested.id]);
  await pool.query('INSERT INTO invitations(shift,person) VALUES (12,$1),(12,$2)', [assigned.id, interested.id]);

  // This is a decision probe for a possible capacity correction, separate from Crew's application routes.
  const correctCapacity = async (tx: PoolClient, id: number, version: number, slots: number) => {
    const updated = await tx.query(`UPDATE shifts s SET slots=$3, placement_revision=placement_revision+1
      WHERE s.id=$1 AND s.placement_revision=$2 AND s.visibility IN ('pool','invite')
        AND s.cancelled_at IS NULL AND s.starts::timestamptz>clock_timestamp()
        AND $3>=greatest(s.anonymous_assigned+(SELECT count(*) FROM responses r WHERE r.shift=s.id AND r.status='assigned'),1)`,
      [id, version, slots]);
    return updated.rowCount === 1;
  };
  const place = async (tx: PoolClient, id: number, version: number) => {
    const revision = await tx.query('SELECT placement_revision FROM shifts WHERE id=$1', [id]);
    if (revision.rows[0]?.placement_revision !== version) return false;
    await assign(tx, id, interested.id, 1, timezone);
    return true;
  };
  const state = async (id: number) => (await pool.query(`SELECT s.id,s.slots,s.cents,s.placement_revision,s.anonymous_assigned,
    json_agg(json_build_object('person',r.person,'status',r.status,'answers',r.answers) ORDER BY r.person) AS replies
    FROM shifts s JOIN responses r ON r.shift=s.id WHERE s.id=$1 GROUP BY s.id`, [id])).rows[0];

  async function overlap(first: (tx: PoolClient) => Promise<boolean>, second: (tx: PoolClient) => Promise<boolean>) {
    const firstWrote = Promise.withResolvers<number>();
    const release = Promise.withResolvers<void>();
    const winner = writeTransaction(pool, async (tx: PoolClient) => {
      try {
        const result = await first(tx);
        firstWrote.resolve((await tx.query('SELECT pg_backend_pid() AS pid')).rows[0].pid);
        await release.promise;
        return result;
      } catch (error) {
        firstWrote.reject(error);
        throw error;
      }
    });
    const contender = firstWrote.promise.then(() => writeTransaction(pool, second));
    const final = Promise.allSettled([winner, contender]);
    let waiting = false;
    try {
      const owner = await firstWrote.promise;
      for (let attempt = 0; attempt < 120 && !waiting; attempt++) {
        const blocked = await pool.query(`SELECT pid FROM pg_stat_activity WHERE datname=current_database()
          AND wait_event_type='Lock' AND $1=ANY(pg_blocking_pids(pid))`, [owner]);
        waiting = blocked.rowCount === 1;
        if (!waiting) await Bun.sleep(25);
      }
    } finally { release.resolve(); }
    const outcomes = await final;
    assert.ok(waiting, 'Der zweite Schreibvorgang wartete nicht sichtbar auf die erste Transaktion.');
    return outcomes.map(outcome => {
      if (outcome.status === 'rejected') throw outcome.reason;
      return outcome.value;
    });
  }

  const beforePool = await state(11);
  assert.deepEqual(await overlap(tx => place(tx, 11, 1), tx => correctCapacity(tx, 11, 1, 2)), [true,false]);
  const afterPool = await state(11);
  assert.equal(afterPool.slots, 3);
  assert.equal(afterPool.placement_revision, 2);
  assert.equal(afterPool.cents, beforePool.cents);
  assert.equal(afterPool.anonymous_assigned, 1);
  assert.deepEqual(afterPool.replies, beforePool.replies.map(r =>
    r.person === interested.id ? { ...r, status: 'assigned' } : r));
  assert.equal(await writeTransaction(pool, (tx: PoolClient) => correctCapacity(tx, 11, 2, 4)), true);

  const beforeInvite = await state(12);
  assert.deepEqual(await overlap(tx => correctCapacity(tx, 12, 1, 2), tx => place(tx, 12, 1)), [true,false]);
  const afterInvite = await state(12);
  assert.deepEqual(afterInvite, { ...beforeInvite, slots: 2, placement_revision: 2 });
  await assert.rejects(writeTransaction(pool, (tx: PoolClient) => place(tx, 12, 2)), /Alle Plätze sind bereits besetzt/);
  assert.deepEqual(await state(12), afterInvite);
  assert.equal(await writeTransaction(pool, (tx: PoolClient) => correctCapacity(tx, 12, 2, 4)), true);
  assert.equal(await writeTransaction(pool, (tx: PoolClient) => place(tx, 12, 3)), true);

  const beforeBounds = await state(12);
  assert.equal(await writeTransaction(pool, (tx: PoolClient) => correctCapacity(tx, 12, 4, 2)), false);
  assert.deepEqual(await state(12), beforeBounds);
  await pool.query("UPDATE shifts SET cancelled_at='2099-01-02T18:00:00Z' WHERE id=11");
  await pool.query("UPDATE shifts SET starts='2026-01-01T10:00:00Z',ends='2026-01-01T12:00:00Z' WHERE id=12");
  const finished = await Promise.all([state(11), state(12)]);
  assert.equal(await writeTransaction(pool, (tx: PoolClient) => correctCapacity(tx, 11, 3, 5)), false);
  assert.equal(await writeTransaction(pool, (tx: PoolClient) => correctCapacity(tx, 12, 4, 6)), false);
  assert.deepEqual(await Promise.all([state(11), state(12)]), finished);
  console.log('Beide Sperrreihenfolgen mit wartender PostgreSQL-Verbindung belegt. Alte Revisionen, Absenkung unter Belegung, Rücknahme und Beginn sperren die Korrektur. Aktuelle Formulare prüfen die neue Belegung.');
} finally {
  await close();
}
