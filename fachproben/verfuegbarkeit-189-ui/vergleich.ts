import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const load = (path: string) => import(pathToFileURL(resolve(path)).href);
const { chromium, webkit } = await load('node_modules/playwright/index.mjs');
const { createTestDatabase, seedPerson, startDynamicTestServer, stopTestServer } = await load('test/runtime.ts');
const { pool, url, close } = await createTestDatabase();
let server;
const password = 'synthetic-availability-password';
const output = process.env.CREW_SCREENSHOTS!;
const after = process.env.CREW_PHASE === 'after';
try {
  const admin = await seedPerson(pool, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
  const mira = await seedPerson(pool, 'mira@example.test', 'Mira Beispiel', password);
  const kim = await seedPerson(pool, 'kim@example.test', 'Kim Beispiel', password);
  await pool.query('UPDATE people SET availability=$2 WHERE id=$1', [mira.id,'Samstags ab 13 Uhr\nSonntags vormittags']);
  await pool.query('UPDATE people SET availability=$2 WHERE id=$1', [kim.id,'Freitags ab 16 Uhr\n'+ 'Musterverfügbarkeitsangabe'.repeat(4)]);
  await pool.query("INSERT INTO events(id,title,location) VALUES (10,'Stadtfest','Musterhalle')");
  await pool.query(`INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility) VALUES
    (11,10,'Aufbau','2099-06-15T10:00:00Z','2099-06-15T12:00:00Z',1,8000,'[]','[]','pool')`);
  await pool.query("INSERT INTO responses (shift,person,status,answers) VALUES (11,$1,'interested','[]'),(11,$2,'interested','[]')",[mira.id,kim.id]);
  server = await startDynamicTestServer(url);
  mkdirSync(output,{recursive:true});
  for (const [engine, type] of [['chromium',chromium],['webkit',webkit]] as const) {
    const browser = await type.launch();
    try {
      for (const [layout,width] of [['desktop',1280],['handy',360]] as const) {
        for (const colorScheme of ['light','dark'] as const) {
          const context = await browser.newContext({viewport:{width,height:900},colorScheme,locale:'de-DE',
            hasTouch:layout==='handy'});
          try {
            const page = await context.newPage();
            await page.goto(server.origin+'/anmelden');
            await page.getByLabel('E-Mail').fill(admin.email);
            await page.getByLabel('Passwort',{exact:true}).fill(password);
            await page.getByRole('button',{name:'Anmelden',exact:true}).click();
            await page.waitForURL(server.origin+'/dispo');
            const card = page.locator('#shift-11');
            await card.evaluate(node => node.scrollIntoView({block:'start'}));
            assert.equal(await card.getByText('Typische Verfügbarkeit',{exact:true}).count(),after?2:0);
            assert.equal(await card.getByRole('button',{name:/Besetzung bestätigen/}).count(),2);
            if (after) {
              const miraReply = card.locator('li').filter({hasText:'Mira Beispiel'});
              assert.match(await miraReply.innerText(),/Samstags ab 13 Uhr\nSonntags vormittags/);
              const kimText = card.locator('li').filter({hasText:'Kim Beispiel'}).locator('.preserve');
              assert.match(await kimText.innerText(),/Freitags ab 16 Uhr/);
              assert.ok(await kimText.evaluate(node=>node.scrollWidth<=node.clientWidth+1),'lange Angabe darf horizontal nicht überlaufen');
            }
            await card.screenshot({path:resolve(output,`${engine}-${layout}-${colorScheme}.png`)});
          } finally { await context.close(); }
        }
      }
    } finally { await browser.close(); }
    console.log(engine+' Desktop/Smartphone, Hell/Dunkel geprüft');
  }
} finally {
  try { await stopTestServer(server?.app); } finally { await close(); }
}
