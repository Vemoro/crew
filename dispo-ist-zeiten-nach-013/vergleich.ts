import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const local = (path: string) => import(pathToFileURL(resolve(path)).href);
const { chromium, webkit } = await local('node_modules/playwright/index.mjs');
const { createTestDatabase, seedPerson, startDynamicTestServer, stopTestServer } = await local('test/runtime.ts');
const [phase, engine] = Bun.argv.slice(2);
const folder = join(import.meta.dir, phase + '-' + engine);
await mkdir(folder, { recursive: true });
const database = await createTestDatabase();
let application, browser;
try {
  const password = 'synthetic-166-actual-browser';
  const admin = await seedPerson(database.pool, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
  const first = await seedPerson(database.pool, 'first@example.test', 'Ada Beispiel', password, 'staff');
  const second = await seedPerson(database.pool, 'second@example.test', 'Mo Beispiel', password, 'staff');
  await database.pool.query(`INSERT INTO events(id,title,location) VALUES (10,'Stadtfest West','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    VALUES (20,10,'Abbau am Abend','2020-07-14T20:00:00Z','2020-07-15T00:00:00Z',2,8000,'[]','[]','pool');`);
  await database.pool.query("INSERT INTO responses(shift,person,status,answers) VALUES (20,$1,'assigned','[]'),(20,$2,'assigned','[]')", [first.id, second.id]);
  const app = await startDynamicTestServer(database.url);
  application = app.app;
  browser = await (engine === 'webkit' ? webkit : chromium).launch();
  for (const width of [1280, 360]) for (const colorScheme of ['light', 'dark'] as const) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 400, colorScheme, locale: 'de-DE' });
    try {
      const page = await context.newPage();
      await page.clock.setFixedTime(new Date('2029-01-02T10:00:00Z'));
      await page.goto(app.origin + '/anmelden');
      await page.locator('[name=email]').fill(admin.email);
      await page.locator('[name=password]').fill(password);
      await Promise.all([page.waitForURL(app.origin + '/dispo'), page.locator('form[action="/anmelden"] button[type=submit]').click()]);
      await page.goto(app.origin + '/dispo/verlauf/10?schicht=20');
      const card = page.locator('#shift-20');
      await card.getByText('Ada Beispiel', { exact: true }).waitFor();
      const shot = async (label: string, anchor = card) => {
        await anchor.evaluate(node => window.scrollTo(0, node.getBoundingClientRect().top + scrollY - 80));
        assert.ok(await card.evaluate(node => node.scrollWidth <= node.clientWidth));
        await page.screenshot({ path: join(folder, label + '-' + width + '-' + colorScheme + '.png') });
      };
      await shot('verlauf');
      if (phase === 'vorher') {
        assert.equal(await card.getByText('Keine Ist-Zeit erfasst.', { exact: true }).count(), 0);
        continue;
      }
      const form = card.locator('#istzeit-20-' + first.id);
      const summary = form.locator('summary');
      if (width < 400) assert.ok((await summary.boundingBox())!.height >= 44);
      if (width < 400) await summary.tap(); else await summary.press('Enter');
      if (width >= 400) {
        await summary.press('Tab');
        assert.equal(await form.locator('[name=starts]').evaluate(node => document.activeElement === node), true);
      }
      await shot('formular', form);
      const start = form.locator('[name=starts]');
      const end = form.locator('[name=ends]');
      await start.fill('2020-07-15T02:00');
      await end.fill('2020-07-15T01:00');
      const submit = form.getByRole('button', { name: 'Ist-Zeiten speichern' });
      const [response] = await Promise.all([page.waitForResponse(resp => resp.request().method() === 'POST'),
        width < 400 ? submit.tap() : submit.press('Enter')]);
      assert.equal(response.status(), 422);
      await end.waitFor();
      assert.equal(await end.getAttribute('aria-invalid'), 'true');
      assert.ok(await end.evaluate(node => document.activeElement === node));
      await shot('zeitfehler', form);
      await end.fill('2020-07-15T03:00');
      await Promise.all([page.waitForURL('**/dispo/verlauf/10?schicht=20#istzeit-20-' + first.id),
        width < 400 ? submit.tap() : submit.press('Enter')]);
      assert.match(await form.textContent(), /Ist-Zeit: .*02:00.*03:00/s);
      const back = page.getByRole('link', { name: 'Frühere und zurückgenommene Schichten' });
      await Promise.all([page.waitForURL('**/dispo/verlauf/10'), width < 400 ? back.tap() : back.press('Enter')]);
      await card.getByText('Ada Beispiel', { exact: true }).waitFor();
      await database.pool.query('DELETE FROM actual_shift_times');
    } finally { await context.close(); }
  }
  console.log(phase, engine, 'Desktop und Smartphone in Hell und Dunkel');
} finally {
  await browser?.close();
  await stopTestServer(application);
  await database.close();
}
