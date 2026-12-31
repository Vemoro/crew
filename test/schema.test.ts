import assert from "node:assert/strict";
import { test } from "node:test";
import { writeTransaction } from "../src/server/db";
import { ensureSchema, migrate } from "../src/server/schema";
import { createCrewHandler } from "../src/server/request";
import { webConfig } from "../src/server/web-config";
import { createTestDatabase } from "./runtime";

test("Eine Bewerbungsmigration erhält den Altbestand und kann nach einem Abbruch erneut laufen", async t => {
  const database = await createTestDatabase({ initialize: false });
  t.after(database.close);
  const db = database.pool;
  await db.query(`CREATE TABLE crew_schema (version integer PRIMARY KEY);
    INSERT INTO crew_schema VALUES (1);
    CREATE TABLE events (id integer PRIMARY KEY);
    CREATE TABLE shifts (id integer PRIMARY KEY);
    CREATE TABLE responses (
      shift integer, person integer, status text NOT NULL, answers text, revision integer, released_by_dispo smallint NOT NULL DEFAULT 0,
      PRIMARY KEY (shift,person)
    );
    CREATE TABLE auth_sessions (
      id uuid, "userId" uuid, token text, "expiresAt" timestamptz, "createdAt" timestamptz, "updatedAt" timestamptz,
      "ipAddress" text, "userAgent" text
    );
    CREATE TABLE people (
      id integer PRIMARY KEY,
      auth_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
      email text NOT NULL UNIQUE, name text NOT NULL,
      role text NOT NULL CHECK (role IN ('staff','admin')),
      status text NOT NULL CHECK (status IN ('pending','active','rejected')),
      availability text NOT NULL DEFAULT '', review_note text NOT NULL DEFAULT '',
      access_suspended smallint NOT NULL DEFAULT 0 CHECK (access_suspended IN (0,1)),
      access_revision integer NOT NULL DEFAULT 1,
      "createdAt" timestamptz NOT NULL DEFAULT now(),
      "updatedAt" timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE invitations (
      shift integer NOT NULL REFERENCES shifts(id), person integer NOT NULL REFERENCES people(id),
      PRIMARY KEY (shift,person)
    );
    INSERT INTO people (id,email,name,role,status,review_note,access_suspended,access_revision) VALUES
      (1,'mira@example.test','Mira Nord','staff','pending','Offene Altentscheidung',0,1),
      (2,'leni@example.test','Leni West','staff','active','Bestehende Zusage',1,4);
    CREATE TABLE qualification_requests (
      person integer NOT NULL REFERENCES people(id) ON DELETE CASCADE,
      name text NOT NULL, note text NOT NULL,
      state text NOT NULL CHECK (state IN ('open','submitted','done')),
      PRIMARY KEY (person,name)
    );
    INSERT INTO qualification_requests VALUES (1,'alt offen','synthetisch offen','open'),
      (1,'alt in prüfung','synthetisch eingereicht','submitted'),(2,'alt erledigt','synthetisch erledigt','done');`);
  const profiles = "SELECT id,auth_id,email,name,status,review_note,availability,access_suspended,access_revision FROM people ORDER BY id";
  const old = (await db.query(profiles)).rows;
  const requests = "SELECT person,name,note,state FROM qualification_requests ORDER BY person,name";
  const oldRequests = (await db.query(requests)).rows;
  const versions = async () => (await db.query("SELECT version FROM crew_schema ORDER BY version")).rows.map(row => row.version);

  await assert.rejects(writeTransaction(db, async tx => {
    await ensureSchema(tx);
    throw new Error("Synthetischer Abbruch vor dem Commit");
  }), /Synthetischer Abbruch/);
  assert.deepEqual(await versions(), [1]);
  await assert.rejects(db.query("SELECT application_revision FROM people"), { code: "42703" });
  await assert.rejects(db.query("SELECT revision FROM qualification_requests"), { code: "42703" });
  await Promise.all([migrate(db), migrate(db)]);
  assert.deepEqual(await versions(), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21]);
  assert.deepEqual((await db.query(profiles)).rows, old);
  assert.deepEqual((await db.query(requests)).rows, oldRequests);
  assert.deepEqual((await db.query("SELECT DISTINCT pdf_required FROM qualification_requests")).rows, [{ pdf_required: false }]);
  assert.deepEqual((await db.query("SELECT DISTINCT revision FROM qualification_requests")).rows, [{ revision: 1 }]);
  assert.deepEqual((await db.query("SELECT application_revision FROM people ORDER BY id")).rows,
    [{ application_revision: 1 }, { application_revision: 1 }]);

  const secret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = "synthetic-schema-readiness-test-secret";
  const handler = createCrewHandler(db, db, webConfig({}));
  if (secret === undefined) delete process.env.CREW_AUTH_SECRET;
  else process.env.CREW_AUTH_SECRET = secret;
  const readiness = () => handler(new Request("http://localhost:8080/ready"));
  assert.equal((await readiness()).status, 200);
  await db.query("ALTER TABLE shifts DROP COLUMN IF EXISTS locked_event_title; ALTER TABLE qualification_requests DROP COLUMN revision");
  assert.equal((await readiness()).status, 500);
  await db.query(`ALTER TABLE events DROP COLUMN creation_request, DROP COLUMN creator_auth_id;
    DROP TABLE event_desk_projects;
    ALTER TABLE shifts DROP COLUMN draft_request, DROP COLUMN predecessor;
    ALTER TABLE invitations DROP COLUMN attempt, DROP COLUMN declined_at;
    ALTER TABLE responses DROP COLUMN withdrawn_from;
    DROP TABLE placement_decisions;
    DROP TABLE IF EXISTS actual_shift_times; ALTER TABLE shifts DROP COLUMN IF EXISTS locked_event_title; ALTER TABLE qualification_requests DROP COLUMN IF EXISTS pdf_required; DROP TABLE IF EXISTS unavailable_days; ALTER TABLE people DROP COLUMN IF EXISTS unavailable_revision; DROP TABLE public_advertisements; DROP TABLE advertisement_portals; DROP TABLE advertisement_approvals; DROP TABLE advertisement_drafts; ALTER TABLE shifts DROP COLUMN IF EXISTS calendar_uid, DROP COLUMN IF EXISTS calendar_updated_at; DELETE FROM crew_schema WHERE version>=3`);
  assert.equal((await readiness()).status, 503);
  await migrate(db);
  assert.equal((await readiness()).status, 200);
});
