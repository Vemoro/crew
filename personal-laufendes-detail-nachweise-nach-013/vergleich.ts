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
let app, browser;
try {
  const password = 'synthetic-402-proof-browser';
  const person = await seedPerson(database.pool, 'mira@example.test', 'Mira Beispiel', password);
  await database.pool.query(`INSERT INTO events(id,title,location,instructions) VALUES (10,'Stadtfest West','Musterhalle','Treffpunkt Tor 4');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    VALUES (20,10,'Funkdienst','2026-12-26T14:00:00Z','2026-12-30T18:00:00Z',1,8000,
      '[{"name":"funknachweis","timing":"assign"}]','[]','invite');`);
  await database.pool.query("INSERT INTO responses(shift,person,status,answers) VALUES (20,$1,'assigned','[]')",[person.id]);
  await database.pool.query('INSERT INTO invitations(shift,person) VALUES (20,$1)',[person.id]);
  await database.pool.query("INSERT INTO qualifications(id,person,name,valid_until,verified) VALUES (1,$1,'funknachweis','2026-12-30',0)",[person.id]);
  app = await startDynamicTestServer(database.url);
  browser = await (engine === 'webkit' ? webkit : chromium).launch();
  for (const width of [1280, 360]) for (const colorScheme of ['light', 'dark'] as const) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 400, colorScheme, locale: 'de-DE' });
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      await page.clock.setFixedTime(new Date('2026-12-28T13:00:00Z'));
      await page.goto(app.origin + '/anmelden');
      await page.getByLabel('E-Mail-Adresse', { exact: true }).fill(person.email);
      await page.getByLabel('Passwort', { exact: true }).fill(password);
      await Promise.all([page.waitForURL(app.origin + '/'), page.getByRole('button', { name: 'Anmelden', exact: true }).click()]);
      assert.equal((await page.goto(app.origin + '/schichten/20'))?.status(), 200);
      const detail = page.getByRole('main');
      await detail.getByRole('heading', { name: 'Funkdienst', exact: true }).waitFor();
      await detail.getByText('Läuft', { exact: true }).waitFor();
      await detail.getByText('Treffpunkt Tor 4', { exact: true }).waitFor();
      assert.equal(await detail.getByText('Fehlende geprüfte Nachweise: funknachweis', { exact: true }).count(), phase === 'vorher' ? 0 : 1);
      assert.ok(await detail.evaluate(node => node.scrollWidth <= node.clientWidth));
      await page.screenshot({path: join(folder, 'laufend-' + width + '-' + colorScheme + '.png')});
      if (phase !== 'vorher') {
        const profile = detail.getByRole('link', {name:'Qualifikationen ansehen'});
        if (width < 400) await profile.tap(); else await profile.press('Enter');
        await page.waitForURL('**/#profil');
        await page.locator('#profil').getByText('funknachweis', {exact:true}).waitFor();
      }
    } finally { await context.close(); }
  }
  console.log(phase, engine, 'laufende private Einteilung in vier Darstellungen geprüft');
} finally {
  await browser?.close();
  await stopTestServer(app?.app);
  await database.close();
}
