import assert from 'node:assert/strict';

const checkout = process.env.CREW_PROBE_CHECKOUT ?? process.cwd();
const { createTestDatabase, seedPerson, startDynamicTestServer, stopTestServer } = await import(checkout + '/test/runtime');
const { first, writeTransaction } = await import(checkout + '/src/server/db');
const { reviewAdvertisementApproval, saveAdvertisementApproval } = await import(checkout + '/src/server/advertisement-approvals');
const { submitPublicAdvertisement } = await import(checkout + '/src/server/public-advertisement-actions');
const { shiftView } = await import(checkout + '/src/views/staff');

const { pool, url, close } = await createTestDatabase();
let server: Awaited<ReturnType<typeof startDynamicTestServer>> | undefined;
try {
  const worker = await seedPerson(pool, 'mira@example.test', 'Mira Nord', 'synthetic-compensation-password');
  const timezone = 'Europe/Berlin';
  const context = 'synthetic-form-context';
  const secret = 'synthetic-compensation-approval-secret';
  await pool.query(`
    INSERT INTO events (id,title,location) VALUES (10,'Stadtfest West','Interne Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    VALUES (19,10,'Aufbau','2099-01-19T11:00:00Z','2099-01-19T13:00:00Z',2,8000,'[]','[]','pool');
    INSERT INTO advertisement_drafts (shift,title,work,requirements,location,compensation)
    VALUES (19,'Aufbauhilfe','Öffentliche Aufgabe','','Öffentlicher Platz','80 EUR je Schicht')`);
  const approve = (channel: string) => writeTransaction(pool, async db => {
    const approved = await reviewAdvertisementApproval(db,19,timezone,context,secret,form({channel}));
    await saveAdvertisementApproval(db,19,timezone,context,secret,form({channel,approvalProof:approved.proof}));
    return approved.proof.split('.')[0];
  });
  const publish = (approval: string, previous: number) => writeTransaction(pool, db => submitPublicAdvertisement(db,19,timezone,
    form({advertisementAction:'publish-public-link', approval, previousLink:String(previous), previousLinkActive:'false'})));
  const unpublish = (entry: number) => writeTransaction(pool, db => submitPublicAdvertisement(db,19,timezone,
    form({advertisementAction:'withdraw-public-link',entry:String(entry)})));
  const lastLink = async () => (await first(pool, 'SELECT id,reference FROM public_advertisements WHERE shift=19 ORDER BY id DESC LIMIT 1'))!;
  const read = (reference: string) => fetch(server!.origin + '/anzeigen/' + reference, { proxy:false });

  const previousOne = await approve('Fiktiver Kanal West');
  await publish(previousOne,0);
  const oldOne = await lastLink();
  const previousTwo = await approve('Fiktiver Kanal Ost');
  await publish(previousTwo,0);
  const oldTwo = await lastLink();
  assert.notEqual(oldOne.reference, oldTwo.reference);
  server = await startDynamicTestServer(url);

  const firstView = await read(oldOne.reference);
  assert.equal(firstView.status,200);
  const original = await firstView.text();
  assert.match(original,/80 EUR je Schicht/);
  const secondView = await read(oldTwo.reference);
  assert.equal(secondView.status,200);
  assert.match(await secondView.text(),/80 EUR je Schicht/);

  await writeTransaction(pool, db => db.query('UPDATE shifts SET cents=9500 WHERE id=19'));
  assert.match((await shiftView(pool,worker,19,timezone,context))!, /95,00\s*€/);
  const snapshot = await read(oldOne.reference);
  assert.equal(snapshot.status,200);
  assert.equal(await snapshot.text(),original);
  assert.match(await (await read(oldTwo.reference)).text(),/80 EUR je Schicht/);
  console.log('Interne Änderung 80 → 95. Beide separat freigegebenen öffentlichen Fassungen zeigen weiterhin 80 EUR.');

  await unpublish(oldOne.id);
  assert.equal((await read(oldOne.reference)).status,410);
  assert.equal((await read(oldTwo.reference)).status,200);
  await publish(previousOne,oldOne.id);
  const reopened = await lastLink();
  const reopenedResponse = await read(reopened.reference);
  assert.equal(reopenedResponse.status,200);
  assert.match(await reopenedResponse.text(),/80 EUR je Schicht/);
  await unpublish(reopened.id);
  await unpublish(oldTwo.id);

  await writeTransaction(pool, db => db.query(
    "UPDATE advertisement_drafts SET compensation='95 EUR je Schicht',revision=revision+1 WHERE shift=19"));
  await assert.rejects(publish(previousOne,reopened.id), /aktuelle Freigabe/);
  await assert.rejects(publish(previousTwo,oldTwo.id), /aktuelle Freigabe/);
  for (const [channel,previous] of [['Fiktiver Kanal West',reopened.id],['Fiktiver Kanal Ost',oldTwo.id]] as const) {
    await publish(await approve(channel),previous);
    const fresh = await read((await lastLink()).reference);
    assert.equal(fresh.status,200);
    assert.match(await fresh.text(),/95 EUR je Schicht/);
  }
  for (const entry of [oldOne,oldTwo,reopened]) assert.equal((await read(entry.reference)).status,410);
  console.log('Ein einzelner Rückzug schließt nur den jeweiligen Kanal. Mit altem Text ist eine neue 80-EUR-URL möglich. Nach Entwurfsänderung und erneuter Freigabe je Kanal liefern die alten Links 410 und die neuen 95 EUR.');
} finally {
  try { await stopTestServer(server?.app); } finally { await close(); }
}

function form(fields: Record<string,string>) {
  const data = new FormData();
  for (const [field,value] of Object.entries(fields)) data.set(field,value);
  return data;
}

