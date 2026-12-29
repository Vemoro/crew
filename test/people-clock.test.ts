import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createTestDatabase, seedPerson } from "./runtime";

test("Die Profil-CLI schützt bestätigte Einteilungen nach PostgreSQL-Zeit", async t => {
  const database = await createTestDatabase();
  t.after(database.close);
  const db = database.pool;
  const mira = await seedPerson(db, "mira@example.test", "Mira Nord", "synthetic-mira-password");
  const noa = await seedPerson(db, "noa@example.test", "Noa Klein", "synthetic-noa-password");
  const databaseTime = (await db.query<{ now: Date }>("SELECT clock_timestamp() AS now")).rows[0].now;
  const at = (hours: number) => new Date(databaseTime.getTime() + hours * 3_600_000).toISOString();
  await db.query("INSERT INTO events (id,title,location) VALUES (1,'Stadtfest','Halle')");
  await db.query(`INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at) VALUES
    (1,1,'Laufend',$1,$4,1,5000,'[]','[]','pool',NULL),
    (2,1,'Beendet',$2,$1,1,5000,'[]','[]','pool',NULL),
    (3,1,'Abgesagt',$5,$6,1,5000,'[]','[]','pool',$3),
    (4,1,'Bevorstehend',$5,$6,1,5000,'[]','[]','pool',NULL)`, [at(-1),at(-2),at(0),at(1),at(2),at(3)]);
  await db.query(`INSERT INTO responses (shift,person,status,answers) VALUES
    (1,$1,'assigned','[]'),(2,$1,'assigned','[]'),(3,$1,'assigned','[]'),(4,$2,'assigned','[]')`, [mira.id,noa.id]);

  const preload = fileURLToPath(new URL("./fixtures/people-cli-clock.ts", import.meta.url));
  const cli = fileURLToPath(new URL("../src/cli/people.ts", import.meta.url));
  const erase = (person: typeof mira, hours: number) => spawnSync(process.execPath,
    ["--preload",preload,cli,"erase",person.email,String(person.id)], {
      encoding: "utf8", env: { ...process.env, DATABASE_URL: database.url, CREW_TEST_CLI_CLOCK_OFFSET_MS: String(hours * 3_600_000) },
    });
  const people = async () => (await db.query("SELECT email FROM people ORDER BY id")).rows;
  const responses = async () => (await db.query("SELECT shift,person,status FROM responses ORDER BY shift")).rows;
  const counts = async () => (await db.query("SELECT anonymous_assigned FROM shifts ORDER BY id")).rows.map(row => row.anonymous_assigned);
  const originalResponses = await responses();

  const running = erase(mira, 8);
  assert.equal(running.status, 1, running.stdout || running.stderr);
  assert.match(running.stderr, /Schicht #1/);
  const upcoming = erase(noa, 8);
  assert.equal(upcoming.status, 1, upcoming.stdout || upcoming.stderr);
  assert.match(upcoming.stderr, /Schicht #4/);
  assert.deepEqual(await people(), [{ email: mira.email }, { email: noa.email }]);
  assert.deepEqual(await responses(), originalResponses);
  assert.deepEqual(await counts(), [0,0,0,0]);

  await db.query("UPDATE shifts SET ends=$1 WHERE id=1", [at(-0.5)]);
  const ended = erase(mira, -8);
  assert.equal(ended.status, 0, ended.stderr);
  assert.deepEqual(await people(), [{ email: noa.email }]);
  assert.deepEqual(await responses(), [{ shift: 4, person: noa.id, status: "assigned" }]);
  assert.deepEqual(await counts(), [1,1,1,0]);
});
