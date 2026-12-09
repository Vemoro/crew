import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTestDatabase, seedPerson, startDynamicTestServer, stopTestServer } from '../crew-r35-oeffentliche-anzeige/test/runtime';
import { first, writeTransaction, type Query } from '../crew-r35-oeffentliche-anzeige/src/server/db';
import { assign, respond } from '../crew-r35-oeffentliche-anzeige/src/server/planning';
import { reviewAdvertisementApproval, saveAdvertisementApproval } from '../crew-r35-oeffentliche-anzeige/src/server/advertisement-approvals';
import { submitPublicAdvertisement } from '../crew-r35-oeffentliche-anzeige/src/server/public-advertisement-actions';
import { shiftView, staffHome } from '../crew-r35-oeffentliche-anzeige/src/views/staff';

const { pool, url, close } = await createTestDatabase();
const output = mkdtempSync(join(tmpdir(), 'crew-pay-probe-'));
let server: Awaited<ReturnType<typeof startDynamicTestServer>> | undefined;
try {
  const person = await seedPerson(pool, 'mira@example.test', 'Mira Nord', 'synthetic-compensation-password');
  const erasable = await seedPerson(pool, 'leni@example.test', 'Leni Süd', 'synthetic-compensation-password');
  const worker = { ...person, status: 'active' as const };
  const timezone = 'Europe/Berlin';
  const context = 'synthetic-form-context';
  const a = 8000, higher = 9500, lower = 6500;
  await pool.query(`ALTER TABLE shifts ADD COLUMN probe_offer_revision integer NOT NULL DEFAULT 1,
      ADD COLUMN probe_offer_locked boolean NOT NULL DEFAULT false;
    INSERT INTO events (id,title,location) VALUES (10,'Stadtfest West','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    SELECT id,10,format('Aufbau %s',id),format('2099-01-%sT11:00:00.000Z',id),format('2099-01-%sT13:00:00.000Z',id),
      2,8000,'[]','[]',CASE WHEN id=21 THEN 'invite' ELSE 'pool' END FROM generate_series(11,21) AS id`);
  await pool.query('INSERT INTO invitations (shift,person) VALUES (21,$1)', [worker.id]);

  // Proposed rule. The extra revision only exists in the isolated test database.
  const correct = (id: number, version: number, cents: number) => writeTransaction(pool, async db => (await db.query(`UPDATE shifts s
    SET cents=$3,probe_offer_revision=probe_offer_revision+1
    WHERE id=$1 AND probe_offer_revision=$2 AND visibility IN ('pool','invite') AND cancelled_at IS NULL
      AND starts::timestamptz>clock_timestamp() AND NOT s.probe_offer_locked
      AND NOT EXISTS (SELECT 1 FROM responses WHERE shift=s.id)`,
  [id,version,cents])).rowCount === 1);
  const version = (db: Query, shift: number) => first<{ probe_offer_revision:number; cents:number }>(db,
    'SELECT probe_offer_revision,cents FROM shifts WHERE id=$1', [shift]);
  const reply = (id: number, offerRevision: number, personId = worker.id) => writeTransaction(pool, async db => {
    if ((await version(db,id))?.probe_offer_revision !== offerRevision) return false;
    await respond(db,id,personId,0,[],timezone);
    await db.query('UPDATE shifts SET probe_offer_locked=true WHERE id=$1', [id]);
    return true;
  });
  const place = (id: number, offerRevision: number) => writeTransaction(pool, async db => {
    if ((await version(db,id))?.probe_offer_revision !== offerRevision) return false;
    await assign(db,id,worker.id,1,timezone);
    return true;
  });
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
  assert.equal(await place(15,1),false);
  assert.equal(await place(12,1),false);
  assert.equal(await reply(16,1),true);
  assert.equal(await correct(16,1,higher),false);
  assert.equal(await place(16,1),true);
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
  assert.equal(await place(15,2),true);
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

  const channel = 'Fiktiver Kanal';
  const secret = 'synthetic-compensation-approval-secret';
  const form = (fields: Record<string,string>) => {
    const data = new FormData();
    for (const [field,value] of Object.entries(fields)) data.set(field,value);
    return data;
  };
  const approve = () => writeTransaction(pool, async db => {
    const preview = await reviewAdvertisementApproval(db,19,timezone,context,secret,form({channel}));
    await saveAdvertisementApproval(db,19,timezone,context,secret,form({channel,approvalProof:preview.proof}));
    return preview.proof.split('.')[0];
  });
  const publish = (approval: string, previous: number) => writeTransaction(pool, db => submitPublicAdvertisement(db,19,timezone,
    form({advertisementAction:'publish-public-link', approval, previousLink:String(previous), previousLinkActive:'false'})));
  const unpublish = (entry: number) => writeTransaction(pool, db => submitPublicAdvertisement(db,19,timezone,
    form({advertisementAction:'withdraw-public-link',entry:String(entry)})));
  const lastLink = async () => (await first<{ id:number; reference:string }>(pool,
    'SELECT id,reference FROM public_advertisements WHERE shift=19 ORDER BY id DESC LIMIT 1'))!;
  await pool.query(`INSERT INTO advertisement_drafts (shift,title,work,requirements,location,compensation)
    VALUES (19,'Aufbauhilfe','Öffentliche Aufgabe','','Köln','80 EUR je Schicht')`);
  const approval = await approve();
  await publish(approval,0);
  const link = await lastLink();
  server = await startDynamicTestServer(url);
  const read = () => fetch(`${server!.origin}/anzeigen/${link.reference}`, { proxy:false });
  const before = await read();
  assert.equal(before.status,200);
  const publicCopy = await before.text();
  assert.match(publicCopy,/80 EUR je Schicht/);
  assert.equal(await correct(19,1,higher),true);
  assert.match((await detail(19))!,/95,00\s*€/);
  const after = await read();
  assert.equal(after.status,200);
  assert.equal(await after.text(),publicCopy);
  console.log('Der Vergleich auf dem Anzeigenstack hält nach Änderung 80 → 95 die freigegebene öffentliche Fassung unverändert. Personal sieht 95,00 €, der alte Link weiterhin 80 EUR je Schicht.');

  await unpublish(link.id);
  assert.equal((await read()).status,410);
  await publish(approval,link.id);
  const reusedApproval = await lastLink();
  const reusedResponse = await fetch(`${server.origin}/anzeigen/${reusedApproval.reference}`, { proxy:false });
  assert.equal(reusedResponse.status,200);
  assert.match(await reusedResponse.text(),/80 EUR je Schicht/);
  await unpublish(reusedApproval.id);
  await pool.query(`UPDATE advertisement_drafts SET compensation='95 EUR je Schicht',revision=revision+1 WHERE shift=19`);
  await assert.rejects(publish(approval,reusedApproval.id), /aktuelle Freigabe/);
  await publish(await approve(),reusedApproval.id);
  const freshLink = await lastLink();
  const active = await fetch(`${server.origin}/anzeigen/${freshLink.reference}`, { proxy:false });
  assert.equal(active.status,200);
  assert.match(await active.text(),/95 EUR je Schicht/);
  assert.equal((await read()).status,410);
  console.log('Heute kann die alte Freigabe nach Rückzug eine neue 80-EUR-URL erzeugen. Nach Anpassung des öffentlichen Entwurfs wird sie abgewiesen. Mit ausdrücklicher neuer Freigabe bleibt die alte URL bei HTTP 410 und die neue liefert 95 EUR je Schicht.');
} finally {
  try { await stopTestServer(server?.app); } finally {
    try { await close(); } finally { rmSync(output, { recursive:true, force:true }); }
  }
}
