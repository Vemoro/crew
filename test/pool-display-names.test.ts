import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHttpTest, encodeForm, seedPerson } from './runtime';

test('Mehrdeutige Poolnamen bleiben über Dispo-Filter hinweg unterscheidbar', async t => {
  const database = await createHttpTest(t);
  const password = 'synthetic-poolname-review-password';
  const { pool } = database;
  const firstEmail = 'luise.kulturveranstaltung-nord@example.test';
  const secondEmail = 'luise.sehrlangeadresse-fuer-die-planung-veranstaltungsservice@example.test';
  await seedPerson(pool, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
  const first = await seedPerson(pool, firstEmail, 'Luise   Sommer', password);
  const second = await seedPerson(pool, secondEmail, 'Luise Sommer', password);
  const unique = await seedPerson(pool, 'timo@example.test', 'Timo Nord', password);
  await pool.query("UPDATE people SET status='pending' WHERE id=$1", [second.id]);
  await pool.query(`INSERT INTO qualifications (id,person,name,valid_until,verified,evidence) VALUES
    (11,$1,'staplerschein','',1,decode('255044462D','hex')),
    (12,$2,'staplerschein','',0,decode('255044462D','hex'))`, [first.id, second.id]);
  const origin = await database.start();
  async function login(email: string) {
    const response = await fetch(origin + '/anmelden', { method: 'POST', redirect: 'manual', proxy: false,
      headers: { Origin: origin }, body: encodeForm({ email, password }) });
    assert.equal(response.status, 303);
    return response.headers.get('set-cookie')!.split(';')[0];
  }
  const admin = await login('dispo@example.test');
  const staff = await login(unique.email);
  async function visit(path: string, cookie: string, expected = 200) {
    const response = await fetch(origin + path, { redirect: 'manual', proxy: false, headers: { Cookie: cookie } });
    assert.equal(response.status, expected);
    return response.text();
  }
  function summary(html: string, person: number) {
    const entry = html.split(`id="person-${person}"`)[1]?.split('</li>')[0] ?? '';
    const label = /<summary>(.*?)<\/summary>/s.exec(entry)?.[1];
    if (label) return label;
    const link = /^[^>]*><a[^>]*>(.*?)<\/a>(.*)$/s.exec(entry);
    return link ? link[1] + link[2] : undefined;
  }
  const initial = await visit('/dispo', admin);
  const firstLabel = summary(initial, first.id);
  const secondLabel = summary(initial, second.id);
  assert.ok(firstLabel?.includes(firstEmail) && firstLabel.includes('Im Pool'));
  assert.ok(secondLabel?.includes(secondEmail) && secondLabel.includes('In Prüfung'));
  assert.ok(summary(initial, unique.id)?.startsWith('Timo Nord '));
  assert.ok(!summary(initial, unique.id)?.includes(unique.email));
  assert.equal(summary(await visit('/dispo?status=active', admin), first.id), firstLabel);
  assert.equal(summary(await visit('/dispo?status=pending', admin), second.id), secondLabel);
  const searched = await visit('/dispo?suche=' + encodeURIComponent(firstEmail), admin);
  assert.equal(summary(searched, first.id), firstLabel);
  assert.equal(summary(searched, second.id), undefined);
  const byName = await visit('/dispo?suche=Luise', admin);
  assert.equal(summary(byName, first.id), firstLabel);
  assert.equal(summary(byName, second.id), secondLabel);
  assert.equal(summary(byName, unique.id), undefined);
  const filters = new URLSearchParams({ suche: firstEmail, status: 'active', qualifikation: 'Staplerschein' });
  const filtered = await visit(`/dispo?${filters}`, admin);
  assert.equal(summary(filtered, first.id), firstLabel);
  assert.equal(summary(filtered, second.id), undefined);
  assert.doesNotMatch(filtered, /aria-label="Zugang sperren:/);
  filters.set('profil',String(first.id));
  const firstProfile = await visit(`/dispo?${filters}`, admin);
  const profile = await visit(`/dispo?profil=${second.id}#person-${second.id}`, admin);
  assert.equal(summary(profile, second.id), secondLabel);
  assert.match(profile, new RegExp(`id="person-${second.id}"[^>]*><details open="">`));
  assert.match(profile, /aria-label="Entscheidung speichern: Luise Sommer \(luise\.sehrlangeadresse[^"]+/);
  assert.match(firstProfile, /aria-label="Zugang sperren: Luise +Sommer \(luise\.kulturveranstaltung[^<]+/);
  assert.match(firstProfile, /<summary>Nachweis anfordern: Luise +Sommer \(luise\.kulturveranstaltung[^<]+/);
  assert.match(firstProfile, /aria-label="PDF herunterladen: staplerschein · Luise +Sommer \(luise\.kulturveranstaltung[^<]+/);
  assert.match(profile, /aria-label="PDF herunterladen: staplerschein · Luise Sommer \(luise\.sehrlangeadresse[^"]+/);
  assert.match(firstProfile, /aria-label="Prüfung zurücknehmen: staplerschein · Luise +Sommer \(luise\.kulturveranstaltung[^<]+/);
  assert.match(profile, /aria-label="Als geprüft markieren: staplerschein · Luise Sommer \(luise\.sehrlangeadresse[^"]+/);
  assert.doesNotMatch(await visit('/dispo', staff, 303), /Sommer/);
  assert.doesNotMatch(await visit('/dispo', '', 303), /Sommer/);
});
