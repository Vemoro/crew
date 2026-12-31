import assert from 'node:assert/strict';
import { test } from 'node:test';
import { submitPlanning } from '../src/server/actions';
import { writeTransaction, type Query } from '../src/server/db';
import { adminHome } from '../src/views/admin';
import { createTestDatabase, seedPerson } from './runtime';

for (const expires of ['2099-01-01', '2020-01-01']) {
  test(`Der Dispo-Filter zeigt Nachweis und Treffer am selben Lesestand bis ${expires}`, async t => {
    const { pool, close } = await createTestDatabase();
    t.after(close);
    const password = 'synthetic-dispo-proof-snapshot';
    const admin = await seedPerson(pool, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
    const kim = await seedPerson(pool, 'kim@example.test', 'Kim Beispiel', password);
    const remi = await seedPerson(pool, 'remi@example.test', 'Remi Beispiel', password);
    await pool.query(`INSERT INTO qualifications(id,person,name,valid_until,verified) VALUES
      (10,$1,'funk',$3,0),(11,$2,'technik',$3,0),(12,$2,'hygiene','2099-01-01',0)`, [kim.id,remi.id,expires]);
    await pool.query(`INSERT INTO qualification_requests(person,name,note,state) VALUES
      ($1,'funk','Kims Funknachweis','submitted'), ($2,'technik','Remis Techniknachweis','submitted'),
      ($2,'hygiene','Remis Hygienenachweis','submitted')`, [kim.id,remi.id]);

    const context = 'synthetic-dispo-proof-context';
    const secret = 'synthetic-dispo-proof-secret';
    const filter = new URLSearchParams({nachweisstatus:'in-pruefung'});
    const render = (db: Query, filters: URLSearchParams = filter) =>
      adminHome(db,admin,'Europe/Berlin',context,secret,undefined,kim.id,filters);
    const reader = await pool.connect();
    let reviewCommitted = false;
    async function query(sql: string, values: unknown[] = []) {
      if (reviewCommitted || !sql.includes("FROM people WHERE role='staff'")) return pool.query(sql, values);
      const result = await reader.query(sql, values);
      assert.deepEqual(result.rows.filter(row => row.proofs).map(row => row.id), [kim.id]);
      await writeTransaction(pool, async db => {
        for (const id of [10,11]) {
          const form = new FormData();
          form.set('qualification',String(id));
          form.set('revision','1');
          const person = id === 10 ? kim.id : remi.id;
          assert.equal(await submitPlanning(db,'/dispo/nachweis',form,'Europe/Berlin',admin.auth_id,secret,context),
            `/dispo?profil=${person}&nachweis=${id}#nachweis-${id}`);
        }
      });
      reviewCommitted = true;
      return result;
    }

    let interrupted: string;
    try {
      interrupted = await render({query:query as Query['query']});
    } finally { reader.release(); }
    const kimProfile = `id="person-${kim.id}"`;
    const remiProfile = `id="person-${remi.id}"`;
    const profile = (html: string, marker: string) => html.split(marker)[1]?.split('</details>')[0] ?? '';

    assert.ok(reviewCommitted, 'Prüfung wurde nach der Trefferabfrage gespeichert');
    assert.match(profile(interrupted,kimProfile), /Prüfung offen/);
    assert.match(profile(interrupted,kimProfile), /In Prüfung/);
    assert.doesNotMatch(profile(interrupted,kimProfile), /Erledigt|Ersatz erforderlich/);
    assert.ok(interrupted.includes(remiProfile));
    assert.doesNotMatch(interrupted, /Remis Hygienenachweis/);

    const refreshed = await render(pool);
    assert.ok(!refreshed.includes(kimProfile));
    assert.equal(refreshed.split(remiProfile).length,2);
    assert.doesNotMatch(refreshed, /Remis Hygienenachweis/);

    const full = await render(pool, new URLSearchParams());
    assert.match(profile(full,kimProfile), /Geprüft/);
    assert.match(profile(full,kimProfile), expires === '2020-01-01' ? /Ersatz erforderlich/ : /Erledigt/);
  });
}

for (const expires of ['2099-01-01', '2020-01-01']) {
  test(`Die Dispo-Standardansicht zeigt Nachweis und Aufgabe am selben Lesestand bis ${expires}`, async t => {
    const { pool, close } = await createTestDatabase();
    t.after(close);
    const password = 'synthetic-dispo-standard-proof-snapshot';
    const admin = await seedPerson(pool, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
    const kim = await seedPerson(pool, 'kim@example.test', 'Kim Beispiel', password);
    const remi = await seedPerson(pool, 'remi@example.test', 'Remi Beispiel', password);
    await pool.query(`INSERT INTO qualifications(id,person,name,valid_until,verified) VALUES
      (10,$1,'funk',$3,0),(11,$1,'hygiene','2099-01-01',1),(12,$2,'technik','2099-01-01',0)`, [kim.id,remi.id,expires]);
    await pool.query(`INSERT INTO qualification_requests(person,name,note,state) VALUES
      ($1,'funk','Kims Funknachweis','submitted'),($1,'lager','Kims offene Aufgabe','open'),
      ($1,'aufbau','Kims zurückgenommene Aufgabe','withdrawn'),($2,'technik','Remis Techniknachweis','submitted')`, [kim.id,remi.id]);

    const context = 'synthetic-dispo-standard-proof-context';
    const secret = 'synthetic-dispo-standard-proof-secret';
    const render = (db: Query) => adminHome(db,admin,'Europe/Berlin',context,secret,undefined,kim.id);
    const reader = await pool.connect();
    const reviewed = Promise.withResolvers<void>();
    let observedProofReads = 0;
    async function query(sql: string, values: unknown[] = []) {
      if (sql.includes("FROM people WHERE role='staff'")) {
        observedProofReads += 1;
        const result = await reader.query(sql, values);
        assert.deepEqual(result.rows.filter(row => row.proofs).map(row => row.id), [kim.id]);
        const form = new FormData();
        form.set('qualification','10');
        form.set('revision','1');
        try {
          await writeTransaction(pool, db => submitPlanning(db,'/dispo/nachweis',form,'Europe/Berlin',admin.auth_id,secret,context));
        } finally { reviewed.resolve(); }
        return result;
      }
      if (values.includes(kim.id) && sql.includes('ARRAY(SELECT to_json(r)')) {
        observedProofReads += 1;
        await reviewed.promise;
      }
      return pool.query(sql, values);
    }

    let interrupted: string;
    try {
      interrupted = await render({query:query as Query['query']});
    } finally { reader.release(); }

    const profile = (html: string, person: number) => html.split(`id="person-${person}"`)[1]?.split('</details>')[0] ?? '';
    const during = profile(interrupted,kim.id);
    assert.match(during, /Prüfung offen/);
    assert.match(during, /In Prüfung/);
    assert.doesNotMatch(during, /Erledigt|Ersatz erforderlich/);
    assert.equal(observedProofReads,1);
    assert.match(during, /id="nachweis-10"/);
    assert.match(during, /hygiene/);
    assert.match(during, /Kims offene Aufgabe/);
    assert.ok(during.indexOf('Kims offene Aufgabe') < during.indexOf('Kims zurückgenommene Aufgabe'));
    assert.match(during, /Kims zurückgenommene Aufgabe/);
    assert.match(profile(interrupted,remi.id), /Remi Beispiel/);
    assert.doesNotMatch(interrupted, /Remis Techniknachweis/);

    const refreshed = await render(pool);
    const current = profile(refreshed,kim.id);
    assert.match(current, /Geprüft/);
    assert.match(current, expires === '2020-01-01' ? /Ersatz erforderlich/ : /Erledigt/);
    assert.doesNotMatch(current, /Prüfung offen|In Prüfung/);
    assert.doesNotMatch(refreshed, /Remis Techniknachweis/);
  });
}
