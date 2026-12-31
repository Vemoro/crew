import assert from 'node:assert/strict';
import { test } from 'node:test';
import { migrate } from '../src/server/schema';
import { createHttpTest, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

test('Manuelle Portalvorgänge behalten Fassung, Kanal, Prüfung und bestätigte Schließung', async t => {
  const database = await createHttpTest(t);
  const db = database.pool;
  const password = 'synthetic-portal-verification-password';
  const path = '/dispo/anzeigenentwurf/11';
  await seedPerson(db, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
  await seedPerson(db, 'sued@example.test', 'Dispo Süd', password, 'admin');
  await seedPerson(db, 'mira@example.test', 'Mira Beispiel', password);
  await db.query(`INSERT INTO events (id,title,location,instructions)
      VALUES (10,'Internes Stadtfest','Interner Ort','Interner Treffpunkt');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
      VALUES (11,10,'Interne Aufgabe','2099-01-03T11:00:00.000Z','2099-01-03T13:00:00.000Z',2,8000,'[]','[]','pool');
    INSERT INTO advertisement_drafts (shift,title,work,requirements,location,compensation)
      VALUES (11,'Aufbauhilfe','Öffentliche Aufgabe','','Köln','18 EUR je Stunde');
    INSERT INTO advertisement_approvals (attempt,shift,channel,channel_key,snapshot,snapshot_hash)
      VALUES ('00000000-0000-4000-8000-000000000001',11,'Fiktiver Altkanal','fiktiver altkanal',
        '{"title":"Altfreigabe","work":"Öffentlicher Alttext","requirements":"","location":"Köln",
          "compensation":"18 EUR je Stunde","starts":"2099-01-03T11:00:00.000Z","ends":"2099-01-03T13:00:00.000Z",
          "available":2,"timezone":"Europe/Berlin"}','synthetic-old-hash');
    DROP TABLE public_advertisements; DROP TABLE advertisement_portals;
    DROP INDEX advertisement_approval_identity; ALTER TABLE shifts DROP COLUMN calendar_uid, DROP COLUMN calendar_updated_at; DELETE FROM crew_schema WHERE version>=19`);
  const before = (await db.query('SELECT * FROM advertisement_approvals')).rows;
  await Promise.all([migrate(db), migrate(db)]);
  assert.deepEqual((await db.query('SELECT * FROM advertisement_approvals')).rows, before);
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
  const second = await login('sued@example.test');
  const staff = await login('mira@example.test');
  const initial = (await visit(path, admin)).body;
  const context = profileFormContext(initial);
  const otherContext = profileFormContext((await visit(path, second)).body);
  const records = () => db.query('SELECT * FROM advertisement_portals ORDER BY id').then(result => result.rows);
  assert.match(initial, /Fiktiver Altkanal/);
  assert.doesNotMatch(initial, /<h2>Portalstatus/);
  assert.deepEqual(await records(), []);
  async function approve(channel: string) {
    const { body } = await visit(path, admin, { formContext: context, advertisementAction: 'review', channel });
    const proof = /name="approvalProof" value="([^"]+)"/.exec(body);
    assert.ok(proof);
    await visit(path, admin, { formContext: context, advertisementAction: 'approve', channel, approvalProof: proof[1] }, 303);
    return proof[1].split('.')[0];
  }
  const north = await approve('Fiktiver Kanal Nord');
  const south = await approve('Fiktiver Kanal Süd');
  const changedDraft = { formContext: context, revision: 1, title: 'Neuer Entwurf', work: 'Neue Aufgabe', location: 'Köln', compensation: '18 EUR je Stunde' };
  await visit(path, admin, changedDraft, 303);
  const newNorth = await approve('Fiktiver Kanal Nord');
  const transmission = { formContext: context, advertisementAction: 'portal-record', approval: north,
    previousPortal: 0, portalReference: 'N-123' };
  await visit(path, '', transmission, 422);
  await visit(path, staff, transmission, 404);
  await visit(path, second, transmission, 422);
  const invalid = await visit(path, admin, { ...transmission, portalReference: '' }, 422);
  assert.match(invalid.body, /<details open=""><summary>Fiktiver Kanal Nord/);
  assert.match(invalid.body, /aria-invalid="true"[^>]+name="portalReference"/);
  await Promise.all([visit(path, admin, transmission, 303), visit(path, admin, transmission, 303)]);
  const staleInvalid = await visit(path, admin, { ...transmission, portalReference: '' }, 422);
  assert.match(staleInvalid.body, /role="alert"[^>]*>Der Portalvorgang hat sich inzwischen geändert/);
  await visit(path, admin, { ...transmission, approval: south, portalReference: 'S-456' }, 303);
  const [northRow, southRow] = await records();
  assert.deepEqual([northRow,southRow].map(row => [row.approval,row.reference,row.state]), [[north,'N-123','submitted'],[south,'S-456','submitted']]);
  const moderate = (await visit(path, admin)).body;
  assert.match(moderate, /N-123 · Übermittelt · Sichtprüfung offen[^]*?Aufbauhilfe/);
  assert.match(moderate, /N-123 · Übermittelt · Sichtprüfung offen/);
  assert.doesNotMatch((await visit(path, staff, undefined, 404)).body, /N-123|S-456|Öffentliche Aufgabe/);
  const publicNorth = { formContext: context, advertisementAction: 'portal-public', portal: northRow.id, portalRevision: 1 };
  await visit(path, admin, publicNorth, 303);
  await visit(path, second, { ...publicNorth, formContext: otherContext }, 422);
  assert.equal((await records())[0].approval, north);
  assert.equal((await records())[0].state, 'public');
  assert.match((await visit(path, admin)).body, /N-123 · Sichtbarkeit bestätigt[^]*?Aufbauhilfe/);
  await visit(path, admin, { ...transmission, approval: newNorth, previousPortal: northRow.id }, 422);
  await db.query('UPDATE shifts SET anonymous_assigned=slots WHERE id=11');
  const pending = (await visit(path, admin)).body;
  assert.match(pending, /N-123 · Sichtbarkeit bestätigt · Schließung ausstehend/);
  assert.match(pending, /S-456 · Übermittelt · Sichtprüfung offen · Schließung ausstehend/);
  await db.query("UPDATE shifts SET anonymous_assigned=0,starts='2000-01-03T11:00:00.000Z' WHERE id=11");
  assert.match((await visit(path, admin)).body, /N-123 · Sichtbarkeit bestätigt · Schließung ausstehend/);
  await db.query("UPDATE shifts SET starts='2099-01-03T11:00:00.000Z',cancelled_at=clock_timestamp() WHERE id=11");
  assert.match((await visit(path, admin)).body, /S-456 · Übermittelt · Sichtprüfung offen · Schließung ausstehend/);
  await visit(path, admin, { ...publicNorth, advertisementAction: 'portal-close-moderation', portalRevision: 2 }, 422);
  await visit(path, admin, { ...publicNorth, advertisementAction: 'portal-close-public', portalRevision: 2 }, 303);
  await visit(path, admin, { ...publicNorth, advertisementAction: 'portal-close-moderation', portal: southRow.id }, 303);
  const closed = (await visit(path, admin)).body;
  assert.match(closed, /N-123 · Geschlossen bestätigt/);
  assert.match(closed, /S-456 · Geschlossen bestätigt/);
  assert.deepEqual((await records()).map(row => row.closure), ['deactivated','moderation-withdrawn']);
  await visit(path, admin, transmission, 422);
  await visit(path, admin, { ...transmission, approval: newNorth }, 422);
  assert.equal((await records()).length, 2);
});
