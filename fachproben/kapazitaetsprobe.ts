import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createTestDatabase, seedPerson, startDynamicTestServer, stopTestServer } from '../crew-r35-oeffentliche-anzeige/test/runtime';
import { first, writeTransaction } from '../crew-r35-oeffentliche-anzeige/src/server/db';
import { assign, shiftQuery, type Shift } from '../crew-r35-oeffentliche-anzeige/src/server/planning';
import { closePublicAdvertisements, publishPublicAdvertisement } from '../crew-r35-oeffentliche-anzeige/src/server/public-advertisements';

const { pool, url, close } = await createTestDatabase();
let server: Awaited<ReturnType<typeof startDynamicTestServer>> | undefined;
try {
  const mira = await seedPerson(pool, 'mira@example.test', 'Mira Nord', 'synthetic-capacity-password');
  const leni = await seedPerson(pool, 'leni@example.test', 'Leni Süd', 'synthetic-capacity-password');
  const timezone = 'Europe/Berlin';
  await pool.query(`INSERT INTO events (id,title,location) VALUES (10,'Stadtfest West','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility,anonymous_assigned)
    SELECT id,10,format('Aufbau %s',id),'2099-01-03T11:00:00.000Z','2099-01-03T13:00:00.000Z',slots,8000,
      '[]','["Welche Aufgabe?"]',visibility,1 FROM (VALUES (11,4,'pool'),(12,4,'invite'),(13,3,'pool'),(14,3,'invite')) AS fixture(id,slots,visibility)`);
  await pool.query(`INSERT INTO responses (shift,person,status,answers)
    SELECT id,$1::integer,'assigned','["Bühne vorbereiten"]' FROM shifts
    UNION ALL SELECT id,$2::integer,'interested','["Tische aufbauen"]' FROM shifts`, [mira.id,leni.id]);
  await pool.query(`INSERT INTO invitations (shift,person) VALUES (12,$1),(12,$2),(14,$1),(14,$2)`, [mira.id,leni.id]);
  const shift = (id: number) => first<Shift>(pool, shiftQuery + ' WHERE s.id=$1', [id]);
  const responses = (id: number) => pool.query('SELECT * FROM responses WHERE shift=$1 ORDER BY person', [id]).then(result => result.rows);

  // Proposed rule, exercised against the current serialization and public-link helpers.
  const change = (id: number, version: number, count: number) => writeTransaction(pool, async db => {
    const updated = await first<{ filled: number }>(db, `WITH occupancy AS (
      SELECT s.id,s.anonymous_assigned+(SELECT count(*)::int FROM responses WHERE shift=s.id AND status='assigned') AS filled
      FROM shifts s WHERE s.id=$1)
      UPDATE shifts s SET slots=$3,placement_revision=placement_revision+1 FROM occupancy o
      WHERE s.id=o.id AND s.placement_revision=$2 AND s.visibility IN ('pool','invite')
        AND s.cancelled_at IS NULL AND s.starts::timestamptz>clock_timestamp() AND $3>=greatest(o.filled,1)
      RETURNING o.filled`, [id, version, count]);
    if (!updated) return false;
    if (updated.filled === count) await closePublicAdvertisements(db, id, 'filled');
    return true;
  });
  const assignWithPlacementRevision = (id: number, version: number) => writeTransaction(pool, async db => {
    const current = await first<Shift>(db, shiftQuery + ' WHERE s.id=$1', [id]);
    const alreadyAssigned = await first(db, `SELECT 1 FROM responses WHERE shift=$1 AND person=$2 AND revision=1 AND status='assigned'`, [id,leni.id]);
    if (!alreadyAssigned && current?.placement_revision !== version) return false;
    await assign(db,id,leni.id,1,timezone);
    return true;
  });
  for (const id of [11,12]) {
    const original = (await shift(id))!;
    const replies = await responses(id);
    assert.equal(original.filled, 2);
    assert.equal(await change(id, original.placement_revision, 5), true);
    assert.equal(await change(id, original.placement_revision, 3), false);
    assert.equal(await change(id, original.placement_revision + 1, 3), true);
    assert.equal(await change(id, original.placement_revision + 2, 1), false);
    const current = (await shift(id))!;
    assert.deepEqual({ id: current.id, slots: current.slots, cents: current.cents, filled: current.filled },
      { id, slots: 3, cents: 8000, filled: 2 });
    assert.deepEqual(await responses(id), replies);
  }
  console.log('Pool und Einladung: 4 → 5 → 3 möglich, 3 → 1 abgelehnt. Eine benannte und eine anonyme Besetzung, Antworten und 8000 Cent bleiben erhalten. Alter Kapazitätsstand abgelehnt.');

  assert.equal(await assignWithPlacementRevision(13,1),true);
  assert.equal(await assignWithPlacementRevision(13,1),true);
  assert.equal((await shift(13))?.placement_revision,2);
  assert.equal(await change(13,1,4),false);
  assert.equal(await change(13,2,4),true);
  assert.equal((await shift(13))?.filled,3);
  assert.equal(await change(14,1,2),true);
  assert.equal(await assignWithPlacementRevision(14,1),false);
  await assert.rejects(assignWithPlacementRevision(14,2), /Alle Plätze sind bereits besetzt/);
  assert.equal((await responses(14))[1].status,'interested');
  await pool.query(`UPDATE shifts SET cancelled_at='2025-01-01' WHERE id=12;
    UPDATE shifts SET starts='2025-01-01',ends='2025-01-02' WHERE id=13`);
  assert.equal(await change(12,3,4),false);
  assert.equal(await change(13,3,5),false);
  console.log('Einteilung zuerst: alte Erhöhung scheitert, neue ist bei 3 besetzten Plätzen zulässig. Absenkung zuerst: alter Stand scheitert am Revisionsvergleich, frischer Stand an Vollbelegung. Interesse bleibt. Rücknahme und Beginn sperren die Korrektur.');
  await pool.query(`UPDATE shifts SET starts='2099-01-04T11:00:00.000Z',ends='2099-01-04T13:00:00.000Z' WHERE id=14`);
  assert.equal(await change(14,2,4),true);
  assert.equal(await assignWithPlacementRevision(14,2),false);
  assert.equal(await assignWithPlacementRevision(14,3),true);
  console.log('Bei Erhöhung verlangt die vorgeschlagene Einteilung den aktuellen Besetzungsstand. Neues Formular akzeptiert, alter Stand unverändert abgelehnt.');

  const attempt = randomUUID();
  const channel = 'Fiktiver Kanal';
  const snapshot = { title:'Aufbauhilfe', work:'Öffentliche Aufgabe', requirements:'', location:'Köln', compensation:'80 EUR je Schicht',
    starts:'2099-01-03T11:00:00.000Z', ends:'2099-01-03T13:00:00.000Z', available:1, timezone };
  await pool.query(`INSERT INTO advertisement_approvals (attempt,shift,channel,channel_key,snapshot,snapshot_hash)
    VALUES ($1,11,$2,$2,$3,'synthetic-capacity-hash')`, [attempt,channel,JSON.stringify(snapshot)]);
  await writeTransaction(pool, db => publishPublicAdvertisement(db, 11,
    { attempt, channel_key:channel, snapshot, latest:true, changed:false, eligible:true }, { id:0, active:false }));
  const link = (await first<{ reference: string }>(pool, 'SELECT reference FROM public_advertisements WHERE shift=11'))!;
  server = await startDynamicTestServer(url);
  const read = () => fetch(`${server!.origin}/anzeigen/${link.reference}`, { proxy:false });
  assert.equal((await read()).status,200);
  assert.equal(await change(11,3,5),true);
  const active = await read();
  assert.equal(active.status,200);
  assert.match(await active.text(),/Freie Plätze bei der Freigabe: 1/);
  assert.equal(await change(11,4,3),true);
  assert.equal(await change(11,5,2),true);
  assert.equal(await change(11,6,4),true);
  await stopTestServer(server.app);
  server = await startDynamicTestServer(url);
  assert.equal((await read()).status,410);
  assert.deepEqual(await first(pool,'SELECT closure FROM public_advertisements WHERE shift=11'),{closure:'filled'});
  console.log('Freigegebener Link: HTTP 200 vor Absenkung 3 → 2. Nach Erhöhung 2 → 4 ohne Zwischenabruf und Neustart HTTP 410, gespeicherter Schließgrund filled.');
} finally {
  try { await stopTestServer(server?.app); } finally { await close(); }
}
