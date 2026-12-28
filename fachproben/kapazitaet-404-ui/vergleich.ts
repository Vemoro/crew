import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const local = (path: string) => import(pathToFileURL(resolve(path)).href);
const { chromium, webkit } = await local('node_modules/playwright/index.mjs');
const { createTestDatabase, seedPerson, startDynamicTestServer, stopTestServer } = await local('test/runtime.ts');
const [phase, engine] = Bun.argv.slice(2);
const output = join(import.meta.dir, phase + '-' + engine);
await mkdir(output, { recursive: true });

const database = await createTestDatabase();
let app, browser;
try {
  const password = 'synthetic-404-comparison';
  const admin = await seedPerson(database.pool, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
  const assigned = await seedPerson(database.pool, 'mira@example.test', 'Mira Beispiel', password);
  const interested = await seedPerson(database.pool, 'leni@example.test', 'Leni Beispiel', password);
  await database.pool.query(`INSERT INTO events(id,title,location,instructions)
    VALUES (10,'Stadtfest West','Musterhalle','Treffpunkt Tor 4');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility,anonymous_assigned)
    VALUES (11,10,'Aufbau','2099-01-03T11:00:00Z','2099-01-03T13:00:00Z',3,8000,'[]','[]','pool',1)`);
  await database.pool.query(`INSERT INTO responses(shift,person,status,answers)
    VALUES (11,$1,'assigned','[]'),(11,$2,'interested','[]')`, [assigned.id, interested.id]);
  app = await startDynamicTestServer(database.url);
  browser = await (engine === 'webkit' ? webkit : chromium).launch();
  for (const width of [1280, 360]) for (const colorScheme of ['light', 'dark'] as const) {
    if (phase === 'nachher') await database.pool.query('UPDATE shifts SET slots=3,placement_revision=1 WHERE id=11');
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 400, colorScheme, locale: 'de-DE' });
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      await page.clock.setFixedTime(new Date('2026-12-28T13:00:00Z'));
      await page.goto(app.origin + '/anmelden');
      await page.getByLabel('E-Mail-Adresse', {exact:true}).fill(admin.email);
      await page.getByLabel('Passwort', {exact:true}).fill(password);
      await Promise.all([page.waitForURL(app.origin + '/dispo'), page.getByRole('button', {name:'Anmelden',exact:true}).click()]);
      for (const [view, route] of [['uebersicht','/dispo'], ['detail','/dispo/schichten/11']] as const) {
        assert.equal((await page.goto(app.origin + route))?.status(), 200);
        const card = page.locator('#shift-11');
        await card.getByRole('heading', {name:'Aufbau',exact:true}).waitFor();
        await card.locator('.facts').getByText('2 von 3 Plätzen besetzt', {exact:false}).waitFor();
        await card.getByRole('button', {name:/Besetzung bestätigen: Leni Beispiel/}).waitFor();
        assert.equal(await card.getByText('Platzanzahl korrigieren', {exact:true}).count(), phase === 'vorher' ? 0 : 1);
        await card.evaluate(node => scrollTo(0, node.getBoundingClientRect().top + scrollY - 80));
        assert.ok(await card.evaluate(node => node.scrollWidth <= node.clientWidth));
        await page.screenshot({path:join(output, `${view}-${width}-${colorScheme}.png`)});
      }
      if (phase === 'nachher') {
        const editor = page.getByText('Platzanzahl korrigieren', {exact:true});
        if (width < 400) await editor.tap(); else await editor.press('Enter');
        const input = page.getByLabel('Platzanzahl', {exact:true});
        assert.equal(await input.inputValue(), '3');
        await page.screenshot({path:join(output, `korrektur-offen-${width}-${colorScheme}.png`)});
        const secondPage = await context.newPage();
        await secondPage.goto(app.origin + '/dispo/schichten/11');
        await secondPage.getByText('Platzanzahl korrigieren', {exact:true}).click();
        await secondPage.getByLabel('Platzanzahl', {exact:true}).fill('4');
        const changed = secondPage.waitForResponse(response => response.request().method() === 'POST');
        await secondPage.getByRole('button', {name:'Platzanzahl speichern',exact:true}).click();
        assert.equal((await changed).status(),303);
        await secondPage.close();
        await input.fill('5');
        const stale = page.waitForResponse(response => response.request().method() === 'POST');
        const save = page.getByRole('button', {name:'Platzanzahl speichern',exact:true});
        if (width < 400) await save.tap(); else await save.press('Enter');
        assert.equal((await stale).status(),422);
        await page.getByRole('alert').filter({hasText:'Die Besetzung hat sich geändert.'}).waitFor();
        await page.locator('#shift-11 .facts').getByText('2 von 4 Plätzen besetzt', {exact:false}).waitFor();
        assert.equal(await input.inputValue(), '4');
        await page.screenshot({path:join(output, `korrektur-konflikt-${width}-${colorScheme}.png`)});
        await input.fill('5');
        const retried = page.waitForResponse(response => response.request().method() === 'POST');
        await save.click();
        assert.equal((await retried).status(),303);
        await page.locator('#shift-11 .facts').getByText('2 von 5 Plätzen besetzt', {exact:false}).waitFor();
      }
    } finally { await context.close(); }
  }
  console.log(phase, engine, 'Dispo-Übersicht und direktes Schichtdetail in vier Darstellungen geprüft.');
} finally {
  await browser?.close();
  await stopTestServer(app?.app);
  await database.close();
}
