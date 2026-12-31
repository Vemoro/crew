import assert from 'node:assert/strict';
import { test } from 'node:test';
import { advertisementDraft, saveAdvertisementDraft } from '../src/server/advertisement-drafts';
import { writeTransaction } from '../src/server/db';
import { createReadinessHandler } from '../src/server/readiness';
import { createCrewHandler } from '../src/server/request';
import { migrate, schemaStatus } from '../src/server/schema';
import { webConfig } from '../src/server/web-config';
import { createTestDatabase, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

test('Anzeigenentwurf hält öffentliche Texte getrennt, prüft Revision und freie Plätze', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  await pool.query(`DROP TABLE public_advertisements; DROP TABLE advertisement_portals; DROP TABLE advertisement_approvals; DROP TABLE advertisement_drafts;
    ALTER TABLE shifts DROP COLUMN calendar_uid, DROP COLUMN calendar_updated_at; DELETE FROM crew_schema WHERE version>=17;
    INSERT INTO events (id,title,location,instructions,reference)
    VALUES (10,'Internes Stadtfest','Interner Ort','Interner Treffpunkt','Interne Kennung');
    INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    VALUES (11,10,'Interne Aufgabe','2099-01-03T11:00:00.000Z','2099-01-03T13:00:00.000Z',1,8000,'[]','[]','invite')`);
  const shifts = async () => (await pool.query("SELECT to_jsonb(s) - 'calendar_uid' - 'calendar_updated_at' AS shift FROM shifts s")).rows;
  const before = await shifts();
  assert.equal(await schemaStatus(pool), 'pending');
  await Promise.all([migrate(pool), migrate(pool)]);
  assert.equal(await schemaStatus(pool), 'ready');
  assert.deepEqual(await shifts(), before);
  const save = (title: string, revision: string) => {
    const form = new FormData();
    for (const [name, value] of Object.entries({
      title, revision, work: 'Öffentliche Aufgabe', requirements: 'Öffentliche Anforderungen',
      location: 'Öffentlicher Ort', compensation: '18 EUR je Stunde',
    })) form.set(name, value);
    return writeTransaction(pool, db => saveAdvertisementDraft(db, 11, form));
  };
  assert.equal((await advertisementDraft(pool, 11))?.draft, undefined);
  const creation = await Promise.allSettled([save('Erster Entwurf', '0'), save('Zweiter Entwurf', '0')]);
  assert.equal(creation.filter(result => result.status === 'fulfilled').length, 1);
  assert.match(String(creation.find(result => result.status === 'rejected')?.reason), /inzwischen geändert/);
  await save('Aktuelle Anzeige', '1');
  await assert.rejects(save('Veraltete Fassung', '1'), /inzwischen geändert/);
  const current = await advertisementDraft(pool, 11);
  assert.deepEqual(current?.draft, {
    title: 'Aktuelle Anzeige', work: 'Öffentliche Aufgabe', requirements: 'Öffentliche Anforderungen',
    location: 'Öffentlicher Ort', compensation: '18 EUR je Stunde', revision: 2,
  });
  assert.equal(current?.available, 1);
  assert.equal(current?.shift_title, 'Interne Aufgabe');
  assert.doesNotMatch(JSON.stringify(current?.draft), /Intern/);
  await pool.query('UPDATE shifts SET anonymous_assigned=1 WHERE id=11');
  await assert.rejects(save('Zu spät', '2'), /ungeeignet/);
  assert.equal((await advertisementDraft(pool, 11))?.eligible, false);
  assert.deepEqual((await advertisementDraft(pool, 11))?.draft, current?.draft);
  assert.equal((await pool.query('SELECT visibility FROM shifts WHERE id=11')).rows[0].visibility, 'invite');
  await pool.query(`UPDATE shifts SET anonymous_assigned=0,
    starts=to_char((clock_timestamp() - interval '1 minute') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') WHERE id=11`);
  await assert.rejects(save('Nach Beginn', '2'), /ungeeignet/);
  assert.deepEqual((await advertisementDraft(pool, 11))?.draft, current?.draft);
});

test('Nur die aktuelle Dispo-Sitzung kann öffentliche Entwurfsdaten lesen und speichern', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const secret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = 'synthetic-advertisement-draft-session-secret';
  t.after(() => {
    if (secret === undefined) delete process.env.CREW_AUTH_SECRET;
    else process.env.CREW_AUTH_SECRET = secret;
  });
  const origin = 'http://127.0.0.1:8080';
  const path = '/dispo/anzeigenentwurf/11';
  const handle = createCrewHandler(pool, pool, webConfig({ CREW_ORIGIN: origin }));
  const password = 'synthetic-advertisement-draft-password';
  await seedPerson(pool, 'dispo@example.test', 'Dispo', password, 'admin');
  await seedPerson(pool, 'personal@example.test', 'Personal', password);
  await pool.query(`INSERT INTO events (id,title,location,instructions)
    VALUES (10,'Internes Stadtfest','Interner Ort','Interner Treffpunkt');
    INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    VALUES (11,10,'Interne Aufgabe','2099-01-03T11:00:00.000Z','2099-01-03T13:00:00.000Z',1,8000,'[]','["Interne Frage"]','pool'),
      (12,10,'Interne Aufgabe','2099-01-03T11:00:00.000Z','2099-01-03T13:00:00.000Z',1,8000,'[]','["Interne Frage"]','pool')`);
  const visit = (target: string, cookie = '', data?: FormFields) => handle(new Request(origin + target, {
    method: data ? 'POST' : 'GET', headers: { Origin: origin, Cookie: cookie }, body: data && encodeForm(data),
  }));
  async function login(email: string) {
    const response = await visit('/anmelden', '', { email, password });
    assert.equal(response.status, 303);
    return response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
  }
  const admin = await login('dispo@example.test');
  const staff = await login('personal@example.test');
  assert.match(await (await visit('/dispo', admin)).text(), /href="\/dispo\/anzeigenentwurf\/11"/);
  const original = await (await visit(path, admin)).text();
  assert.match(original, /Anzeigenentwurf<\/h1><p>Interne Aufgabe \(Schicht #11\)/);
  assert.match(await (await visit('/dispo/anzeigenentwurf/12', admin)).text(), /Interne Aufgabe \(Schicht #12\)/);
  assert.doesNotMatch(original, /Interner Ort|Interner Treffpunkt|Interne Frage/);
  const data = { formContext: profileFormContext(original), revision: 0, title: 'Öffentliche Anzeige', work: 'Aufbau',
    location: 'Köln', compensation: '18 EUR je Stunde' };
  const invalidWork = await visit(path, admin, { ...data, work: 'Auf\0bau' });
  assert.equal(invalidWork.status, 422);
  const invalidWorkPage = await invalidWork.text();
  assert.match(invalidWorkPage, /<textarea(?=[^>]*aria-invalid="true")[^>]*name="work"/);
  assert.match(invalidWorkPage, /Ungültige Eingabe/);
  assert.equal((await advertisementDraft(pool, 11))?.draft, undefined);
  assert.equal((await visit(path, staff, data)).status, 404);
  assert.equal((await visit(path, '', data)).status, 422);
  assert.equal((await visit(path, admin, data)).headers.get('location'), path);
  const saved = await (await visit(path, admin)).text();
  assert.match(saved, /Vorschau der gespeicherten Fassung.*Öffentliche Anzeige/);
  assert.match(saved, /Freie Plätze: 1/);
  const preview = saved.match(/Vorschau der gespeicherten Fassung.*?<\/section>/)?.[0];
  assert.ok(preview);
  assert.doesNotMatch(preview, /Schicht #11/);
  assert.doesNotMatch(saved, /Interner Ort|Interner Treffpunkt|Interne Frage/);
  for (const cookie of ['', staff]) {
    const response = await visit(path, cookie);
    assert.equal(response.status, 404);
    assert.doesNotMatch(await response.text(), /Öffentliche Anzeige/);
  }
  const laterSession = await login('dispo@example.test');
  const staleSession = await visit(path, laterSession, { ...data, revision: 1, title: 'Sitzungswechsel' });
  assert.equal(staleSession.status, 422);
  assert.match(await staleSession.text(), /früheren Sitzung/);
  const revisionConflict = await visit(path, admin, { ...data, title: '' });
  assert.equal(revisionConflict.status, 422);
  assert.match(await revisionConflict.text(), /inzwischen geändert/);
  await pool.query("UPDATE shifts SET cancelled_at='2025-01-01T10:00:00.000Z' WHERE id=11");
  const afterCancellation = await (await visit(path, admin)).text();
  assert.match(afterCancellation, /ungeeignet/);
  assert.match(afterCancellation, /Öffentliche Anzeige/);
  assert.doesNotMatch(afterCancellation, /Entwurf speichern/);
  assert.match(await (await visit('/dispo/verlauf/10', admin)).text(), /href="\/dispo\/anzeigenentwurf\/11"/);
  const cancelledWrite = await visit(path, admin, { ...data, revision: 1, title: 'Nach Rücknahme' });
  assert.equal(cancelledWrite.status, 422);
  assert.equal((await advertisementDraft(pool, 11))?.draft?.revision, 1);
});

test('Readiness benötigt einen unmittelbar wirksamen eindeutigen Schlüssel für den Anzeigenentwurf', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const handle = createReadinessHandler(pool, pool, (body, status, headers) => new Response(body, { status, headers }));
  const readiness = async () => (await handle('GET')).status;
  assert.equal(await readiness(), 200);
  await pool.query('ALTER TABLE advertisement_drafts DROP CONSTRAINT advertisement_drafts_pkey');
  await pool.query('CREATE UNIQUE INDEX advertisement_drafts_partial ON advertisement_drafts (shift) WHERE revision > 1');
  assert.equal(await readiness(), 500);
  await pool.query('ALTER TABLE advertisement_drafts ADD CONSTRAINT advertisement_drafts_shift_key UNIQUE (shift) DEFERRABLE');
  assert.equal(await readiness(), 500);
  await pool.query('ALTER TABLE advertisement_drafts ADD PRIMARY KEY (shift)');
  assert.equal(await readiness(), 500);
  await pool.query('ALTER TABLE advertisement_drafts DROP CONSTRAINT advertisement_drafts_shift_key');
  assert.equal(await readiness(), 200);
});
