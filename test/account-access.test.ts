import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { request as startRequest, type ClientRequest } from "node:http";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { createHttpTest, seedPerson, encodeForm, profileFormContext, type FormRequest } from "./runtime";

test("Pool-Sperre und CLI-Passwortwiederherstellung widerrufen alte Sitzungen", async t => {
  const database = await createHttpTest(t);
  const db = database.pool;
  const password = "synthetic-access-password";
  const replacement = "synthetic-recovery-password";
  await seedPerson(db, "dispo@example.test", "Dispo", password, "admin");
  await seedPerson(db, "mira@example.test", "Mira", password);
  await seedPerson(db, "leni@example.test", "Mira", password);
  await seedPerson(db, "dispo-sued@example.test", "Dispo Süd", password, "admin");
  await db.query(`
    INSERT INTO qualifications (id,person,name,evidence) VALUES (1,2,'Funk',decode('255044462D','hex'));
    INSERT INTO events (id,title,location) VALUES (1,'Stadtfest','Musterhalle');
    INSERT INTO shifts (id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
      VALUES (1,1,'Einlass','2099-01-01T10:00:00.000Z','2099-01-01T14:00:00.000Z',1,8000,'[]','[]','invite'),
        (2,1,'Aufbau','2099-01-02T10:00:00.000Z','2099-01-02T12:00:00.000Z',1,4000,'[]','[]','pool'),
        (3,1,'Früherer Einlass','2020-01-01T10:00:00.000Z','2020-01-01T14:00:00.000Z',1,8000,'[]','[]','invite'),
        (4,1,'Abbau','2099-01-03T10:00:00.000Z','2099-01-03T12:00:00.000Z',1,8000,'[]','[]','invite');
    INSERT INTO invitations (shift,person) VALUES (1,2),(1,3),(3,2),(4,2);
    INSERT INTO responses (shift,person,status,answers) VALUES (1,2,'assigned','[]'),(2,2,'interested','[]');
  `);
  const origin = await database.start();
  const base = origin;
  async function request(path: string, { cookie, data, expected = 200 }: FormRequest = {}) {
    const headers: Record<string, string> = { Origin: origin };
    if (cookie) headers.Cookie = cookie;
    const response = await fetch(base + path, { headers, proxy: false, method: data ? "POST" : "GET",
      body: data && encodeForm(data), redirect: "manual" });
    const html = await response.text();
    assert.equal(response.status, expected, `${path}: ${html}`);
    return { cookie: response.headers.get("set-cookie")?.split(";")[0], html };
  }
  async function login(email: string, password: string, expected = 303) {
    return (await request("/anmelden", { data: { email, password }, expected })).cookie;
  }
  const admin = await login("dispo@example.test", password);
  const first = await login("mira@example.test", password);
  const second = await login("mira@example.test", password);
  const other = await login("leni@example.test", password);
  const secondDispo = await login("dispo-sued@example.test", password);
  const newSession = await login("dispo@example.test", password);
  const formContext = profileFormContext((await request("/dispo", { cookie: admin })).html);
  const accessState = async () => (await db.query("SELECT status,access_suspended,access_revision FROM people WHERE id=2")).rows;
  const invitations = (html: string, shift: number) =>
    new RegExp(`<ul[^>]+aria-labelledby="invitation-statuses-${shift}"[^>]*>[^]*?</ul>`).exec(html)?.[0] ?? "";
  const savedPlanning = async () => (await db.query(`SELECT
    (SELECT json_agg(i ORDER BY shift,person) FROM invitations i) AS invitations,
    (SELECT json_agg(r ORDER BY shift,person) FROM responses r) AS responses,
    (SELECT json_agg(s ORDER BY id) FROM shifts s) AS shifts`)).rows[0];
  const before = await savedPlanning();
  const suspend = { person: 2, revision: 1, action: "suspend", formContext };
  const resume = { person: 2, revision: 2, action: "resume", formContext };
  async function rejectOldConfirmation(data: typeof suspend) {
    const stored = await accessState();
    for (const cookie of [secondDispo, newSession]) {
      const stale = await request("/dispo/kontozugang", { data, cookie, expected: 422 });
      assert.match(stale.html, /href="#person-2">Zum Personalprofil mit der Fehlermeldung/);
      assert.match(stale.html, /id="person-2" tabindex="-1"><details open="">[\s\S]+früheren Sitzung/);
    }
    await request("/dispo/kontozugang", {
      data: { person: data.person, revision: data.revision, action: data.action }, cookie: admin, expected: 422,
    });
    assert.deepEqual(await accessState(), stored);
  }
  await rejectOldConfirmation(suspend);
  for (const cookie of [first, second]) await request("/nachweis/1", { cookie });
  await request("/schichten/1", { cookie: first });
  await request("/schichten/4", { cookie: first });
  await request("/schichten/4", { cookie: other, expected: 404 });
  await request("/dispo/kontozugang", { data: suspend, cookie: other, expected: 404 });
  await request("/dispo/kontozugang", { data: suspend, cookie: admin, expected: 303 });
  await login("mira@example.test", password, 422);
  for (const cookie of [first, second]) await request("/nachweis/1", { cookie, expected: 404 });
  await request("/schichten/1", { cookie: first, expected: 303 });
  await request("/schichten/4", { cookie: first, expected: 303 });
  await request("/schichten/1", { cookie: other });
  const planning = await request("/dispo", { cookie: admin });
  const invited = invitations(planning.html, 1);
  const rows = invited.split("</li>");
  const suspendedRow = rows.find(row => row.includes("Mira (mira@example.test)")) ?? "";
  assert.match(suspendedRow, />Eingeteilt<\/span>/);
  assert.match(suspendedRow, /Zugang gesperrt[^]*?href="\/dispo\?profil=2#person-2"/);
  const otherRow = rows.find(row => row.includes("Mira (leni@example.test)")) ?? "";
  assert.match(otherRow, />Keine Rückmeldung<\/span>/);
  assert.doesNotMatch(otherRow, /Zugang gesperrt|Personalprofil öffnen/);
  assert.match(invitations(planning.html, 4), /Keine Rückmeldung<\/span>[^]*?Zugang gesperrt/);
  const history = invitations((await request("/dispo/verlauf/1?schicht=3", { cookie: admin })).html, 3);
  assert.match(history, />Keine Rückmeldung<\/span>/);
  assert.doesNotMatch(history, /Zugang gesperrt|Personalprofil öffnen/);
  assert.equal(invitations(planning.html, 2), "");
  for (const cookie of [other, undefined]) {
    const response = await request("/dispo?profil=2", { cookie, expected: 303 });
    assert.doesNotMatch(response.html, /mira@example\.test|Zugang gesperrt/);
  }
  assert.deepEqual(await savedPlanning(), before);
  assert.match(planning.html, /Zugang gesperrt\. Besetzung prüfen\./);
  assert.match(planning.html, /1 von 1 Plätzen besetzt/);
  const interested = (html: string) => /id="shift-2"[^]*?(?=id="shift-\d+"|$)/.exec(html)?.[0] ?? "";
  assert.match(interested(planning.html), /Zugang gesperrt[\s\S]+href="\/dispo\?profil=2#person-2">Personalprofil öffnen/);
  assert.doesNotMatch(interested(planning.html), /Besetzung bestätigen/);
  const profile = await request("/dispo?profil=2", { cookie: admin });
  assert.match(profile.html, /id="person-2" tabindex="-1"><details open="">[^]*?<p>mira@example\.test<\/p>/);
  await rejectOldConfirmation(resume);
  await login("mira@example.test", password, 422);
  await request("/dispo/kontozugang", { data: resume, cookie: admin, expected: 303 });
  const staleForm = await request("/dispo/kontozugang", { data: suspend, cookie: admin, expected: 422 });
  assert.match(staleForm.html, /id="person-2" tabindex="-1"><details open="">[\s\S]+role="alert"[^>]*>Der Kontozugang hat sich geändert/);
  for (const cookie of [first, second]) await request("/nachweis/1", { cookie, expected: 404 });
  const renewed = await login("mira@example.test", password);
  await request("/nachweis/1", { cookie: renewed });
  await request("/schichten/1", { cookie: renewed });
  await request("/schichten/4", { cookie: renewed });
  const released = await request("/dispo", { cookie: admin });
  assert.match(invitations(released.html, 1), />Eingeteilt<\/span>/);
  assert.doesNotMatch(invitations(released.html, 1), /Zugang gesperrt|Personalprofil öffnen/);
  assert.match(invitations(released.html, 4), />Keine Rückmeldung<\/span>/);
  assert.doesNotMatch(invitations(released.html, 4), /Zugang gesperrt|Personalprofil öffnen/);
  assert.deepEqual(await savedPlanning(), before);
  assert.doesNotMatch(interested(released.html), /Personalprofil öffnen/);
  assert.match(interested(released.html), /Besetzung bestätigen/);

  const entrypoint = fileURLToPath(new URL("../src/cli/admin.ts", import.meta.url));
  const invalid = spawnSync(process.execPath, [entrypoint, "reset-password", "mira@example.test"], {
    env: { ...process.env, DATABASE_URL: database.url, CREW_ADMIN_PASSWORD: replacement + "\n" }, encoding: "utf8",
  });
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /keine Zeilenumbrüche/);
  const reused = spawnSync(process.execPath, [entrypoint, "reset-password", "mira@example.test"], {
    env: { ...process.env, DATABASE_URL: database.url, CREW_ADMIN_PASSWORD: password }, encoding: "utf8",
  });
  assert.equal(reused.status, 1);
  assert.match(reused.stderr, /muss sich vom bisherigen unterscheiden/);
  await request("/nachweis/1", { cookie: renewed });

  for (const email of ["mira@example.test", "dispo@example.test"]) {
    const formBody = "title=&location=Interner+Testort";
    let delayedRequest: { pending: ClientRequest; responseAfterReset: Promise<{ status: number | undefined; html: string }> } | undefined;
    if (email === "dispo@example.test") {
      assert.ok(admin);
      const pending = startRequest(base + "/dispo/einsatz", { method: "POST",
        headers: { Origin: origin, Cookie: admin, "Content-Type": "application/x-www-form-urlencoded",
          "Content-Length": Buffer.byteLength(formBody) },
      });
      const responseAfterReset = new Promise<{ status: number | undefined; html: string }>((resolve, reject) => {
        pending.once("response", response => {
          response.setEncoding("utf8");
          let html = "";
          response.on("data", chunk => { html += chunk; });
          response.once("end", () => resolve({ status: response.statusCode, html }));
          response.once("error", reject);
        });
        pending.once("error", reject);
      });
      delayedRequest = { pending, responseAfterReset };
      pending.flushHeaders();
      await Bun.sleep(100);
    }
    const operation = spawnSync(process.execPath, [entrypoint, "reset-password", email], {
      env: { ...process.env, DATABASE_URL: database.url, CREW_ADMIN_PASSWORD: replacement }, encoding: "utf8",
    });
    assert.equal(operation.status, 0, operation.stderr);
    assert.equal((operation.stdout + operation.stderr).includes(replacement), false);
    if (delayedRequest) {
      delayedRequest.pending.end(formBody);
      const blocked = await delayedRequest.responseAfterReset;
      assert.equal(blocked.status, 422);
      assert.doesNotMatch(blocked.html, /Personal und Einsätze|Mira|Interner Testort/);
    }
    await login(email, password, 422);
    await login(email, replacement);
  }
  await request("/nachweis/1", { cookie: renewed, expected: 404 });
  await request("/dispo", { cookie: admin, expected: 303 });
  assert.equal((await db.query("SELECT status FROM responses WHERE shift=1 AND person=2")).rows[0].status, "assigned");
});
