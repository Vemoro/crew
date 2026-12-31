import assert from 'node:assert/strict';
import { test } from 'node:test';
import { migrate, schemaStatus } from '../src/server/schema';
import { createHttpTest, currentPlacementRevision, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

test('Anzeigenfreigabe hält bestätigte Fassungen je Kanal fest und weist alte Ansichten ab', async t => {
  const database = await createHttpTest(t);
  const db = database.pool;
  const password = 'synthetic-advertisement-approval-password';
  const path = '/dispo/anzeigenentwurf/11';
  await seedPerson(db, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
  await seedPerson(db, 'nord@example.test', 'Dispo Nord', password, 'admin');
  const staff = await seedPerson(db, 'mira@example.test', 'Mira Beispiel', password);
  await db.query(`DROP TABLE public_advertisements; DROP TABLE advertisement_portals; DROP TABLE advertisement_approvals;
    ALTER TABLE shifts DROP COLUMN calendar_uid, DROP COLUMN calendar_updated_at; DELETE FROM crew_schema WHERE version>=18;
    INSERT INTO events (id,title,location,instructions,reference)
      VALUES (10,'Internes Stadtfest','Interner Ort','Interner Treffpunkt','Interne Kennung');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
      VALUES (11,10,'Interne Aufgabe','2099-01-03T11:00:00.000Z','2099-01-03T13:00:00.000Z',2,8000,'[]','["Interne Frage"]','pool');
    INSERT INTO advertisement_drafts (shift,title,work,requirements,location,compensation)
      VALUES (11,'Aufbauhilfe','Öffentliche Aufgabe','Öffentliche Anforderung','Köln','18 EUR je Stunde')`);
  const oldDraft = (await db.query('SELECT * FROM advertisement_drafts')).rows;
  assert.equal(await schemaStatus(db), 'pending');
  await Promise.all([migrate(db), migrate(db)]);
  assert.deepEqual((await db.query('SELECT * FROM advertisement_drafts')).rows, oldDraft);
  assert.deepEqual((await db.query('SELECT version FROM crew_schema ORDER BY version')).rows.map(row => row.version), [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21]);
  const origin = await database.start();
  async function visit(target: string, cookie = '', data?: FormFields, expected = 200) {
    const response = await fetch(origin + target, {
      method: data ? 'POST' : 'GET', redirect: 'manual', proxy: false,
      headers: { Origin: origin, Cookie: cookie }, body: data && encodeForm(data),
    });
    const body = await response.text();
    assert.equal(response.status, expected, target);
    return { body, cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  const login = async (email: string) => (await visit('/anmelden', '', { email, password }, 303)).cookie!;
  const admin = await login('dispo@example.test');
  const other = await login('nord@example.test');
  const personnel = await login('mira@example.test');
  const context = profileFormContext((await visit(path, admin)).body);
  const otherContext = profileFormContext((await visit(path, other)).body);
  async function preview(channel: string) {
    const { body } = await visit(path, admin, { formContext: context, advertisementAction: 'review', channel });
    assert.match(body, /Anzeigenfassung freigeben\?/);
    assert.ok(body.includes(channel.normalize('NFKC').replace(/\s+/gu, ' ').trim()));
    assert.doesNotMatch(body, /Interner Ort|Interner Treffpunkt|Interne Kennung|Interne Frage|Mira Beispiel/);
    const proof = /name="approvalProof" value="([^"]+)"/.exec(body);
    assert.ok(proof);
    return { formContext: context, advertisementAction: 'approve', channel, approvalProof: proof[1] };
  }
  const history = () => db.query('SELECT channel,snapshot FROM advertisement_approvals ORDER BY id').then(result => result.rows);
  const expanded = { formContext: context, advertisementAction: 'review', channel: 'ﬃ'.repeat(34) };
  assert.match((await visit(path, admin, expanded, 422)).body, /höchstens 100 Zeichen/);
  const first = await preview('Kanal Nord');
  await visit(path, personnel, first, 404);
  await visit(path, '', first, 422);
  const otherSession = (await visit(path, other, first, 422)).body;
  assert.doesNotMatch(otherSession, /name="channel"[^>]*value="Kanal Nord"/);
  await visit(path, other, { ...first, formContext: otherContext }, 422);
  await visit(path, admin, { ...first, channel: 'Anderer Kanal' }, 422);
  assert.deepEqual(await history(), []);
  await Promise.all([visit(path, admin, first, 303), visit(path, admin, first, 303)]);
  const nord = (await history())[0];
  assert.deepEqual(Object.keys(nord.snapshot).sort(), ['available','compensation','ends','location','requirements','starts','timezone','title','work']);
  assert.equal(nord.snapshot.available, 2);
  assert.equal(nord.snapshot.location, 'Köln');
  await visit(path, admin, await preview('Kanal Süd'), 303);
  await visit(path, admin, await preview('Kanal   Nord'), 303);
  assert.deepEqual((await history()).map(row => row.channel), ['Kanal Nord','Kanal Süd','Kanal Nord']);
  const current = (await visit(path, admin)).body;
  const summaries = [...current.matchAll(/<summary>(Kanal [^<]+)<\/summary>/g)].map(match => match[1]);
  assert.equal(summaries.length, 3);
  assert.match(summaries[0], /^Kanal Nord .*Letzte Freigabe$/);
  assert.match(summaries[1], /^Kanal Süd .*Letzte Freigabe$/);
  assert.match(summaries[2], /^Kanal Nord .*Frühere Freigabe$/);
  for (const cookie of ['', personnel]) {
    assert.doesNotMatch((await visit(path, cookie, undefined, 404)).body, /Aufbauhilfe|Kanal Nord/);
  }

  const oldCapacity = await preview('Kanal Nord');
  await db.query("INSERT INTO responses (shift,person,status,answers) VALUES (11,$1,'interested','[\"Interne Antwort\"]')", [staff.id]);
  await visit('/dispo/einteilen', other, {
    shift: 11, person: staff.id, revision: 1, placementRevision: await currentPlacementRevision(db, 11), formContext: otherContext,
  }, 303);
  await visit(path, admin, first, 303);
  const conflict = (await visit(path, admin, oldCapacity, 422)).body;
  assert.match(conflict, /inzwischen geändert/);
  assert.match(conflict, /name="channel"[^>]*value="Kanal Nord"/);
  const oldTime = await preview('Kanal Nord');
  await db.query("UPDATE shifts SET ends='2099-01-03T14:00:00.000Z' WHERE id=11");
  assert.match((await visit(path, admin, oldTime, 422)).body, /inzwischen geändert/);
  const oldDraftProof = await preview('Kanal Nord');
  await db.query("UPDATE advertisement_drafts SET title='Aktualisierte Anzeige',revision=revision+1 WHERE shift=11");
  assert.match((await visit(path, admin, oldDraftProof, 422)).body, /inzwischen geändert/);
  const changed = (await visit(path, admin)).body;
  assert.match(changed, /Letzte Freigabe · Überholt/);
  assert.match(changed, /Aufbauhilfe/);
  assert.match(changed, /Aktualisierte Anzeige/);
  assert.deepEqual((await history())[0], nord);
  const full = await preview('Kanal Süd');
  await db.query('UPDATE shifts SET anonymous_assigned=1 WHERE id=11');
  assert.match((await visit(path, admin, full, 422)).body, /ungeeignet/);
  assert.match((await visit(path, admin)).body, /Nicht mehr zur Weitergabe geeignet/);
  await db.query('UPDATE shifts SET anonymous_assigned=0 WHERE id=11');
  const started = await preview('Kanal Süd');
  await db.query('UPDATE shifts SET starts=$1 WHERE id=11', [new Date(Date.now() - 3_600_000).toISOString()]);
  assert.match((await visit(path, admin, started, 422)).body, /ungeeignet/);
  await db.query("UPDATE shifts SET starts='2099-01-03T11:00:00.000Z' WHERE id=11");
  const imminent = new Date(Date.now() + 2600);
  await db.query('UPDATE shifts SET starts=$1 WHERE id=11', [imminent.toISOString()]);
  const imminentProof = await preview('Kanal Süd');
  const writerBlock = await db.connect();
  await writerBlock.query('BEGIN');
  const waiting = (async () => {
    await writerBlock.query('LOCK TABLE advertisement_approvals IN SHARE MODE');
    return visit(path, admin, imminentProof, 422);
  })();
  try {
    const deadline = Date.now() + 2000;
    for (;;) {
      const { rowCount } = await db.query(`SELECT 1 FROM pg_locks WHERE NOT granted
        AND relation='advertisement_approvals'::regclass
        AND database=(SELECT oid FROM pg_database WHERE datname=current_database())`);
      if (rowCount) break;
      assert.ok(Date.now() < deadline, 'Die Freigabe wartet auf den Tabellenlock.');
      await Bun.sleep(16);
    }
    await Bun.sleep(Math.max(0, imminent.getTime() - Date.now() + 100));
  } finally {
    await writerBlock.query('ROLLBACK');
    writerBlock.release();
    assert.match((await waiting).body, /ungeeignet/);
  }
  await db.query("UPDATE shifts SET starts='2099-01-03T11:00:00.000Z' WHERE id=11");
  const cancellation = await preview('Kanal Süd');
  await db.query('UPDATE shifts SET cancelled_at=now() WHERE id=11');
  assert.match((await visit(path, admin, cancellation, 422)).body, /ungeeignet/);
  assert.equal((await history()).length, 3);
  assert.equal((await db.query('SELECT visibility FROM shifts WHERE id=11')).rows[0].visibility, 'pool');
  await visit('/ready');
  await db.query('ALTER TABLE advertisement_portals DROP CONSTRAINT advertisement_portals_approval_fkey; ALTER TABLE advertisement_approvals DROP CONSTRAINT advertisement_approvals_attempt_key');
  await visit('/ready', '', undefined, 500);
  await db.query('ALTER TABLE advertisement_approvals ADD UNIQUE (attempt); ALTER TABLE advertisement_portals ADD FOREIGN KEY (approval) REFERENCES advertisement_approvals(attempt)');
  await visit('/ready');
});
