import assert from "node:assert/strict";
import { test } from "node:test";
import { createPool } from "../src/server/db";
import { createCrewHandler } from "../src/server/request";
import { webConfig } from "../src/server/web-config";
import { createTestDatabase, encodeForm, profileFormContext, seedPerson, type FormFields } from "./runtime";

test("Abmelden gilt für die Sitzung, zu der das geöffnete Menü gehört", async t => {
  const database = await createTestDatabase();
  const auth = createPool(database.url);
  const secret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = "synthetic-crew-signout-test-secret";
  t.after(async () => {
    if (secret === undefined) delete process.env.CREW_AUTH_SECRET;
    else process.env.CREW_AUTH_SECRET = secret;
    await auth.end();
    await database.close();
  });
  const origin = "http://127.0.0.1:8080";
  const handle = createCrewHandler(database.pool, auth, webConfig({ CREW_ORIGIN: origin }));
  const password = "synthetic-crew-signout-password";
  await seedPerson(database.pool, "mira@example.test", "Mira Nord", password);
  await seedPerson(database.pool, "leni@example.test", "Leni West", password);
  await seedPerson(database.pool, "dispo@example.test", "Crew Dispo", password, "admin");

  function visit(path: string, cookie?: string, form?: FormFields, source = origin) {
    return handle(new Request(origin + path, { method: form ? "POST" : "GET",
      body: form && encodeForm(form), headers: { origin: source, ...(cookie ? { Cookie: cookie } : {}) } }));
  }
  async function login(email: string, prior?: string) {
    const response = await visit("/anmelden", prior, { email, password });
    assert.equal(response.status, 303);
    const cookie = response.headers.getSetCookie()[0]?.split(";")[0];
    assert.ok(cookie);
    return cookie;
  }
  async function context(path: string, cookie: string, status = 200) {
    const response = await visit(path, cookie);
    assert.equal(response.status, status);
    const menus = [...(await response.text()).matchAll(/<form\b[^>]*action="\/abmelden"[^>]*>([\s\S]*?)<\/form>/g)];
    assert.equal(menus.length, 2);
    assert.equal(profileFormContext(menus[0][1]), profileFormContext(menus[1][1]));
    return profileFormContext(menus[0][1]);
  }
  async function sessions() {
    return (await database.pool.query('SELECT id FROM auth_sessions ORDER BY id')).rows;
  }

  const first = await login("mira@example.test");
  const oldest = { formContext: await context("/", first) };
  const second = await login("leni@example.test", first);
  const leni = { formContext: await context("/", second) };
  const third = await login("leni@example.test", second);
  const fresh = { formContext: await context("/", third) };
  const before = await sessions();
  for (const form of [oldest, leni, {}]) {
    const response = await visit("/abmelden", third, form);
    assert.equal(response.status, 422);
    assert.deepEqual(response.headers.getSetCookie(), []);
    const body = await response.text();
    assert.match(body, /Dieses Menü gehört zu einer früheren Sitzung/);
    assert.match(body, /href="\/">Zur Übersicht/);
    assert.doesNotMatch(body, /Mira Nord/);
  }
  assert.equal((await visit("/abmelden", third, fresh, "http://127.0.0.1:8081")).status, 422);
  assert.deepEqual(await sessions(), before);
  assert.match(await (await visit("/", third)).text(), /Hallo, Leni West/);

  const logout = await visit("/abmelden", third, fresh);
  assert.equal(logout.status, 303);
  assert.equal(logout.headers.get("location"), "/");
  assert.ok(logout.headers.getSetCookie().some(value => /Max-Age=0/.test(value)));
  assert.deepEqual(await sessions(), []);
  const expired = await visit("/abmelden", third, fresh);
  assert.equal(expired.status, 303);
  assert.equal(expired.headers.get("location"), "/anmelden");

  const admin = await login("dispo@example.test");
  const currentAdmin = { formContext: await context("/dispo", admin) };
  assert.equal(await context("/nicht-vorhanden", admin, 404), currentAdmin.formContext);
  assert.equal((await visit("/abmelden", admin, currentAdmin)).status, 303);
  assert.deepEqual(await sessions(), []);
});
