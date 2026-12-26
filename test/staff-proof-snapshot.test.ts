import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeTransaction, type Query } from '../src/server/db';
import { reviewQualification } from '../src/server/qualifications';
import { staffHome } from '../src/views/staff';
import { createTestDatabase, seedPerson } from './runtime';

function section(html: string, id: string) {
  const start = html.indexOf(`<section id="${id}"`);
  assert.notEqual(start, -1, id);
  const tags = /<\/?section\b[^>]*>/g;
  tags.lastIndex = start;
  let depth = 0;
  for (let tag = tags.exec(html); tag; tag = tags.exec(html)) {
    depth += tag[0].startsWith('</') ? -1 : 1;
    if (depth === 0) return html.slice(start, tag.index);
  }
  assert.fail('Kein Ende für den Abschnitt ' + id);
}

function proof(html: string, id: 'aufgaben' | 'profil') {
  const item = section(html, id).split('<strong>funk</strong>')[1]?.split('</li>')[0];
  assert.ok(item, id);
  return item;
}

for (const expires of ['2099-01-01', '2020-01-01']) {
  test(`Nachforderung und Profil teilen sich bei Nachweis bis ${expires} einen Lesestand`, async t => {
    const { pool, close } = await createTestDatabase();
    t.after(close);
    const user = await seedPerson(pool, 'kim@example.test', 'Kim Beispiel', 'synthetic-proof-snapshot-password');
    const other = await seedPerson(pool, 'remi@example.test', 'Remi Beispiel', 'synthetic-proof-snapshot-password');
    await pool.query(`INSERT INTO qualification_requests(person,name,note,state) VALUES
      ($1,'funk','Eigene Funkaufgabe','submitted'), ($1,'hygiene','Eigene Hygieneaufgabe','open'),
      ($2,'logistik','Fremde Aufgabe','open')`, [user.id,other.id]);
    await pool.query(`INSERT INTO qualifications(id,person,name,valid_until,verified) VALUES
      (10,$1,'funk',$3,0), (11,$1,'technik','',1), (12,$2,'logistik','',1)`, [user.id,other.id,expires]);
    await pool.query("INSERT INTO events(id,title,location) VALUES (10,'Stadtfest','Musterhalle')");
    await pool.query(`INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
      VALUES (11,10,'Funkdienst','2026-12-20T08:00:00Z','2026-12-20T12:00:00Z',1,8000,
        '[{"name":"funk","timing":"assign"}]','[]','pool')`);
    await pool.query("INSERT INTO responses(shift,person,status,answers) VALUES (11,$1,'assigned','[]')", [user.id]);

    const reader = await pool.connect();
    let reviewCommitted = false;
    async function query(sql: string, values: unknown[] = []) {
      const result = await reader.query(sql, values);
      if (!reviewCommitted && sql.includes('FROM qualifications')) {
        await writeTransaction(pool, tx => reviewQualification(tx, 10, 1, 1, '2026-12-19'));
        reviewCommitted = true;
      }
      return result;
    }

    const time = new Date('2026-12-19T10:00:00Z');
    const options = { formContext:'synthetic-portal-review-context' };
    const portal = (db: Query, person = user, status: 'active' | 'pending' = 'active') =>
      staffHome(db, { ...person, status }, 'Europe/Berlin', options, time);
    let interrupted: string;
    try {
      interrupted = await portal({ query:query as Query['query'] });
    } finally {
      reader.release();
    }

    assert.ok(reviewCommitted, 'Prüfung wurde nach der Qualifikationsabfrage gespeichert');
    assert.match(proof(interrupted, 'aufgaben'), /In Prüfung/);
    assert.match(proof(interrupted, 'profil'), /Prüfung offen/);
    assert.match(interrupted, /Fehlende geprüfte Nachweise: funk/);
    assert.match(interrupted, /1 offene Nachweisaufgabe/);
    assert.match(section(interrupted,'aufgaben'), /Eigene Hygieneaufgabe[\s\S]*?Bezeichnung übernehmen: hygiene/);
    assert.match(section(interrupted,'profil'), /<strong>technik<\/strong>/);
    assert.match(section(interrupted,'profil'), /href="\/\?nachweis=10#nachweis-ersetzen"/);

    const refreshed = await portal(pool);
    const expired = expires === '2020-01-01';
    assert.match(proof(refreshed, 'aufgaben'), expired ? /Ersatz erforderlich/ : /Erledigt/);
    assert.match(proof(refreshed, 'profil'), /Geprüft/);
    if (expired) {
      assert.match(proof(refreshed, 'profil'), /Gültig bis 2020-01-01[\s\S]*?Abgelaufen/);
      assert.match(refreshed, /2 offene Nachweisaufgaben/);
      assert.match(refreshed, /Fehlende geprüfte Nachweise: funk/);
    } else {
      assert.match(refreshed, /1 offene Nachweisaufgabe/);
      assert.doesNotMatch(refreshed, /Fehlende geprüfte Nachweise: funk/);
    }

    assert.doesNotMatch(refreshed, /Fremde Aufgabe|<strong>logistik<\/strong>/);
    const otherPortal = await portal(pool, other);
    assert.match(otherPortal, /Fremde Aufgabe|<strong>logistik<\/strong>/);
    assert.doesNotMatch(otherPortal, /Eigene Funkaufgabe|Eigene Hygieneaufgabe|<strong>technik<\/strong>/);
    const application = await portal(pool, user, 'pending');
    assert.match(application, /Meine Bewerbung/);
    assert.match(section(application,'profil'), /Nachweis bearbeiten: funk/);
    assert.doesNotMatch(application, /Eigene Funkaufgabe|Eigene Hygieneaufgabe|id="aufgaben"/);
  });
}
