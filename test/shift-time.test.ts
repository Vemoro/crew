import assert from "node:assert/strict";
import { test } from "node:test";
import { submitPlanning } from "../src/server/actions";
import { writeTransaction } from "../src/server/db";
import { FormSessionError } from "../src/server/inputs";
import { newShiftAttempt } from "../src/server/shift-attempt";
import { ShiftTimeInputError, localTimeOptions } from "../src/server/shift-time";
import { date } from "../src/views/ui";
import { createTestDatabase } from "./runtime";

test("Ortszeiten folgen der angegebenen Zeitzone samt Zeitlücke und halbstündiger Umstellung", () => {
  const berlin = "Europe/Berlin";
  assert.deepEqual(localTimeOptions("2027-10-31T02:25", berlin), [
    { instant: "2027-10-31T00:25:00.000Z", offset: "+02:00" },
    { instant: "2027-10-31T01:25:00.000Z", offset: "+01:00" },
  ]);
  assert.deepEqual(localTimeOptions("2027-03-28T02:25", berlin), []);
  assert.deepEqual(localTimeOptions("2027-02-30T12:00", berlin), []);
  assert.deepEqual(localTimeOptions("2027-10-31T03:25", berlin), [{ instant: "2027-10-31T02:25:00.000Z", offset: "+01:00" }]);
  assert.deepEqual(localTimeOptions("2027-10-31T02:25", "UTC"), [{ instant: "2027-10-31T02:25:00.000Z", offset: "+00:00" }]);
  assert.deepEqual(localTimeOptions("2027-04-04T01:45", "Australia/Lord_Howe"), [
    { instant: "2027-04-03T14:45:00.000Z", offset: "+11:00" },
    { instant: "2027-04-03T15:15:00.000Z", offset: "+10:30" },
  ]);
  assert.match(date("2027-10-31T00:25:00.000Z", berlin), /02:25 \(UTC\+02:00\)/);
  assert.match(date("2027-10-31T01:25:00.000Z", berlin), /02:25 \(UTC\+01:00\)/);
  assert.doesNotMatch(date("2027-10-31T02:25:00.000Z", berlin), /UTC/);
});

test("Der Anlagepfad speichert nur die zur jeweiligen Eingabe passende Auswahl", async t => {
  const database = await createTestDatabase();
  t.after(database.close);
  await database.pool.query("INSERT INTO events (id,title,location) VALUES (1,'Stadtfest','Musterhalle')");
  const creator = "64a401ab-427c-4f16-837b-d90bce7d5639";
  const secret = "synthetic-shift-time-test-secret";
  const context = "synthetic-current-context";
  const form = new FormData();
  for (const [field, value] of Object.entries({
    event: "1", title: "Nachtwache", starts: "2099-10-25T02:25", ends: "2099-10-25T02:55", slots: "1", pay: "80",
    formContext: context, shiftAttempt: newShiftAttempt(secret, 1, creator),
  })) form.set(field, value);

  const submit = (activeContext = context) => writeTransaction(database.pool, db =>
    submitPlanning(db, "/dispo/schicht", form, "Europe/Berlin", creator, secret, activeContext));
  const nextAttempt = () => form.set("shiftAttempt", newShiftAttempt(secret, 1, creator));
  const shifts = async () => (await database.pool.query("SELECT starts,ends FROM shifts ORDER BY id")).rows;
  await assert.rejects(() => submit("synthetic-new-session"), FormSessionError);
  await assert.rejects(submit, error => error instanceof ShiftTimeInputError && Boolean(error.fields.starts && error.fields.ends));
  assert.deepEqual(await shifts(), []);
  form.set("startsChoice", "2099-10-25T00:25:00.000Z");
  form.set("endsChoice", "2099-10-25T01:54:00.000Z");
  await assert.rejects(submit, error => error instanceof ShiftTimeInputError && !error.fields.starts && Boolean(error.fields.ends));
  assert.deepEqual(await shifts(), []);
  form.set("endsChoice", "2099-10-25T01:55:00.000Z");
  const saved = await submit();
  assert.match(saved ?? "", /^\/dispo#shift-\d+$/);
  form.set("startsChoice", "2099-10-25T01:25:00.000Z");
  assert.equal(await submit("synthetic-new-session"), saved);
  assert.equal((await shifts()).length, 1);
  nextAttempt();
  const later = await submit();
  assert.notEqual(later, saved);
  nextAttempt();
  form.set("startsChoice", "2099-10-25T00:25:00.000Z");
  form.set("endsChoice", "2099-10-25T00:55:00.000Z");
  assert.notEqual(await submit(), later);
  nextAttempt();
  form.set("starts", "2099-10-25T03:25");
  form.set("ends", "2099-10-25T03:55");
  form.delete("startsChoice");
  form.delete("endsChoice");
  assert.match(await submit() ?? "", /^\/dispo#shift-\d+$/);
  assert.deepEqual(await shifts(), [
    { starts: "2099-10-25T00:25:00.000Z", ends: "2099-10-25T01:55:00.000Z" },
    { starts: "2099-10-25T01:25:00.000Z", ends: "2099-10-25T01:55:00.000Z" },
    { starts: "2099-10-25T00:25:00.000Z", ends: "2099-10-25T00:55:00.000Z" },
    { starts: "2099-10-25T02:25:00.000Z", ends: "2099-10-25T02:55:00.000Z" },
  ]);
  assert.equal((await database.pool.query("SELECT revision FROM events WHERE id=1")).rows[0].revision, 5);
});
