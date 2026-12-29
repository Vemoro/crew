import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const checkout = process.env.CREW_PROBE_CHECKOUT ?? process.cwd();
const { createTestDatabase, seedPerson, currentPlacementRevision: placementRevision } = await import(checkout + '/test/runtime');
const { first, writeTransaction } = await import(checkout + '/src/server/db');
const { assign, respond, declineInvitation, withdraw } = await import(checkout + '/src/server/planning');
const { shiftView, staffHome } = await import(checkout + '/src/views/staff');

const { pool, url, close } = await createTestDatabase();
const output = mkdtempSync(join(tmpdir(), 'crew-pay-probe-'));
try {
  const person = await seedPerson(pool, 'mira@example.test', 'Mira Nord', 'synthetic-compensation-password');
  const erasable = await seedPerson(pool, 'leni@example.test', 'Leni Süd', 'synthetic-compensation-password');
  const decliner = await seedPerson(pool, 'noa@example.test', 'Noa Ost', 'synthetic-compensation-password');
  const worker = { ...person, status: 'active' as const };
  const timezone = 'Europe/Berlin';
  const context = 'synthetic-form-context';
  const a = 8000, higher = 9500, lower = 6500;
  await pool.query(`ALTER TABLE shifts ADD COLUMN probe_offer_revision integer NOT NULL DEFAULT 1,
      ADD COLUMN probe_offer_locked boolean NOT NULL DEFAULT false;
    INSERT INTO events (id,title,location) VALUES (10,'Stadtfest West','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    SELECT id,10,format('Aufbau %s',id),format('2099-01-%sT11:00:00.000Z',id),format('2099-01-%sT13:00:00.000Z',id),
      2,8000,'[]','[]',CASE WHEN id IN (21,26) THEN 'invite' ELSE 'pool' END FROM generate_series(11,27) AS id`);
  await pool.query('INSERT INTO invitations (shift,person) VALUES (21,$1),(26,$2)', [worker.id,decliner.id]);

  // The added columns and the proposed decision rule exist only in this test database.
  type Query = Pick<typeof pool, 'query'>;
  type TransactionGate = () => Promise<void>;
  const correct = (id: number, version: number, cents: number, gate?: TransactionGate) =>
    writeTransaction(pool, async db => {
      await gate?.();
      return (await db.query(`UPDATE shifts s SET cents=$3,probe_offer_revision=probe_offer_revision+1
        WHERE id=$1 AND probe_offer_revision=$2 AND visibility IN ('pool','invite') AND cancelled_at IS NULL
          AND starts::timestamptz>clock_timestamp() AND NOT s.probe_offer_locked
          AND NOT EXISTS (SELECT 1 FROM responses WHERE shift=s.id)
          AND NOT EXISTS (SELECT 1 FROM invitations WHERE shift=s.id AND declined_at IS NOT NULL)`,
      [id,version,cents])).rowCount === 1;
    });
  const current = (db: Query, shift: number) => first(
    db, 'SELECT probe_offer_revision,cents FROM shifts WHERE id=$1', [shift]);
  const invitation = async (db: Query, shift: number, personId: number) =>
    (await first(db, 'SELECT attempt FROM invitations WHERE shift=$1 AND person=$2', [shift,personId]))?.attempt ?? null;
  const lockAmount = (db: Query, id: number) => db.query('UPDATE shifts SET probe_offer_locked=true WHERE id=$1', [id]);
  const reply = (id: number, offerRevision: number, personId = worker.id, gate?: TransactionGate) =>
    writeTransaction(pool, async db => {
      await gate?.();
      if ((await current(db,id))?.probe_offer_revision !== offerRevision) return false;
      await respond(db,id,personId,0,[],timezone,await invitation(db,id,personId));
      await lockAmount(db,id);
      return true;
    });
  const place = (id: number, offerRevision: number, revision: number, gate?: TransactionGate) =>
    writeTransaction(pool, async db => {
      await gate?.();
      if ((await current(db,id))?.probe_offer_revision !== offerRevision) return false;
      await assign(db,id,worker.id,1,timezone,revision);
      return true;
    });
  const overlap = async (firstAction: (gate: TransactionGate) => Promise<boolean>, secondAction: () => Promise<boolean>) => {
    const acquired = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const winner = firstAction(async () => { acquired.resolve(); await release.promise; });
    await Promise.race([acquired.promise, winner.then(() => { throw new Error('Erste Transaktion erreichte die Sperre nicht.'); })]);
    const next = secondAction();
    try {
      let waiting = false;
      for (let attempt = 0; attempt < 100; attempt++) {
        const result = await first(pool, `SELECT EXISTS (SELECT 1 FROM pg_stat_activity
          WHERE datname=current_database() AND wait_event_type='Lock' AND wait_event='advisory') AS waiting`);
        if (result?.waiting) { waiting = true; break; }
        await Bun.sleep(20);
      }
      assert.equal(waiting, true, 'Zweite Transaktion muss auf die echte Crew-Schreibsperre warten.');
    } finally { release.resolve(); }
    return Promise.all([winner,next]);
  };
  const detail = (shift: number) => shiftView(pool,worker,shift,timezone,context);
  const dashboard = () => staffHome(pool,worker,timezone,{ formContext:context });

  for (const [id, cents, rendered] of [[11,higher,/95,00\s*€/],[12,lower,/65,00\s*€/]] as const) {
    assert.match((await detail(id))!, /80,00\s*€/);
    assert.equal(await correct(id,1,cents),true);
    assert.equal(await reply(id,1),false);
    assert.match((await detail(id))!, rendered);
    assert.equal(await reply(id,2),true);
    assert.equal(await correct(id,2,a),false);
  }
  assert.equal(await correct(13,1,higher),true);
  assert.equal(await correct(13,2,a),true);
  assert.equal(await reply(13,1),false);
  assert.equal(await reply(13,3),true);
  assert.equal(await reply(14,1),true);
  assert.equal(await correct(14,1,higher),false);
  assert.equal(await correct(14,1,lower),false);
  assert.match((await detail(14))!, /80,00\s*€[^]*Interesse gemeldet/);
  assert.match((await detail(21))!, /80,00\s*€/);
  assert.equal(await correct(21,1,lower),true);
  assert.equal(await reply(21,1),false);
  assert.match((await detail(21))!, /65,00\s*€/);
  assert.equal(await reply(21,2),true);
  assert.equal(await correct(21,2,higher),false);
  console.log('Ohne Antwort sind 80 → 95 und 80 → 65 zulässig. Altes A-Formular scheitert auch bei A → B → A. Bei zuerst gespeichertem Interesse bleibt A in beide Korrekturrichtungen bestehen.');

  assert.equal(await correct(15,1,higher),true);
  assert.equal(await reply(15,2),true);
  assert.equal(await place(15,1,await placementRevision(pool,15)),false);
  assert.equal(await place(12,1,await placementRevision(pool,12)),false);
  assert.equal(await reply(16,1),true);
  assert.equal(await correct(16,1,higher),false);
  assert.equal(await place(16,1,await placementRevision(pool,16)),true);
  assert.equal(await correct(16,1,lower),false);
  assert.equal(await correct(16,1,higher),false);
  assert.match((await detail(16))!, /80,00\s*€[^]*Eingeteilt/);
  assert.match(await dashboard(), /Erwartete Vergütung<\/span><strong>80,00\s*€/);
  const destination = join(output, 'profil');
  const exported = Bun.spawnSync([process.execPath, 'src/cli/people.ts', 'export', worker.email, destination],
    { env:{...process.env,DATABASE_URL:url} });
  assert.equal(exported.exitCode,0,exported.stderr.toString());
  const manifest = JSON.parse(readFileSync(join(destination,'profil.json'),'utf8'));
  assert.equal(manifest.responses.find((entry: { shift_id:number }) => entry.shift_id===16).shift_cents,a);
  assert.equal(manifest.responses.find((entry: { shift_id:number }) => entry.shift_id===15).shift_cents,higher);
  assert.equal(await place(15,2,await placementRevision(pool,15)),true);
  assert.match(await dashboard(), /Erwartete Vergütung<\/span><strong>175,00\s*€/);
  await pool.query(`UPDATE shifts SET cancelled_at='2025-01-01' WHERE id=17;
    UPDATE shifts SET starts='2025-01-01',ends='2025-01-02' WHERE id=18`);
  assert.equal(await correct(17,1,higher),false);
  assert.equal(await correct(18,1,lower),false);
  console.log('Antwort vor Korrektur sperrt die Änderung vor und nach Einteilung. Ein A-Formular unterliegt dem B-Angebot. Bestätigtes A bleibt mit 80,00 € in Detail, Kennzahl und Export; das neue Interesse an B erscheint mit 95,00 € im Export. Beginn und Rücknahme sperren Änderungen.');

  assert.equal(await reply(20,1,erasable.id),true);
  assert.equal(await correct(20,1,higher),false);
  const erased = Bun.spawnSync([process.execPath, 'src/cli/people.ts', 'erase', erasable.email, String(erasable.id)],
    { env:{...process.env,DATABASE_URL:url} });
  assert.equal(erased.exitCode,0,erased.stderr.toString());
  assert.equal((await pool.query('SELECT 1 FROM responses WHERE shift=20')).rowCount,0);
  assert.equal((await pool.query('SELECT 1 FROM people WHERE id=$1',[erasable.id])).rowCount,0);
  assert.equal(await correct(20,1,higher),false);
  assert.deepEqual(await first(pool,'SELECT probe_offer_locked,cents FROM shifts WHERE id=20'), {probe_offer_locked:true,cents:a});
  console.log('Der Profilexport bleibt personenbezogen. Nach realer People-CLI-Bereinigung hält allein die schichtbezogene Sperre den Betrag bei 80,00 €. Profil und Antwort sind gelöscht.');

  assert.deepEqual(await overlap(gate => correct(22,1,higher,gate), () => reply(22,1)), [true,false]);
  assert.equal(await reply(22,2), true);
  assert.deepEqual(await overlap(gate => reply(23,1,worker.id,gate), () => correct(23,1,lower)), [true,false]);
  assert.deepEqual(await current(pool,23), {probe_offer_revision:1,cents:a});

  assert.equal(await reply(24,1),true);
  const oldPlacement = await placementRevision(pool,24);
  assert.deepEqual(await overlap(gate => correct(25,1,lower,gate), () => place(25,1,oldPlacement)), [true,false]);
  assert.equal(await reply(25,2),true);
  assert.equal(await place(25,2,await placementRevision(pool,25)),true);
  assert.match((await detail(16))!, /80,00\s*€[^]*Eingeteilt/);
  assert.match(await dashboard(), /Erwartete Vergütung<\/span><strong>240,00\s*€/);
  assert.deepEqual(await overlap(gate => place(24,1,oldPlacement,gate), () => correct(24,1,higher)), [true,false]);
  assert.deepEqual(await current(pool,24), {probe_offer_revision:1,cents:a});
  console.log('Vier überlappende Transaktionspaare warteten auf die bestehende Crew-Sperre. Die zuerst bestätigte zulässige Fassung blieb maßgeblich.');

  const decline = (offerRevision: number) => writeTransaction(pool, async db => {
    if ((await current(db,26))?.probe_offer_revision !== offerRevision) return false;
    await declineInvitation(db,26,decliner.id,await invitation(db,26,decliner.id));
    await lockAmount(db,26);
    return true;
  });
  assert.equal(await correct(26,1,higher),true);
  assert.equal(await decline(1),false);
  assert.equal(await decline(2),true);
  assert.equal(await correct(26,2,lower),false);
  assert.equal(await reply(27,1),true);
  await writeTransaction(pool, db => withdraw(db,27,worker.id,1,'interested'));
  assert.equal(await correct(27,1,lower),false);
  console.log('Explizite Absage einer Einladung und Rückzug eines Interesses halten den Betrag in der Probe fest.');
} finally {
  await close();
  const destination = join(output, 'profil');
  for (const action of [() => unlinkSync(join(destination,'profil.json')), () => rmdirSync(destination), () => rmdirSync(output)]) {
    try { action(); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
}



