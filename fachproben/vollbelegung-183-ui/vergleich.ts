import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const load = (path: string) => import(pathToFileURL(resolve(path)).href);
const { chromium, webkit } = await load('node_modules/playwright/index.mjs');
const { createTestDatabase, seedPerson, startDynamicTestServer, stopTestServer } = await load('test/runtime.ts');
const { pool, url, close } = await createTestDatabase();
let server;
const password = 'synthetic-full-shift-password';
const notice = 'Es liegen Interessen vor. Alle Plätze sind besetzt.';
const output = process.env.CREW_SCREENSHOTS!;
const after = process.env.CREW_PHASE === 'after';
try {
  const admin = await seedPerson(pool, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
  const assigned = await seedPerson(pool, 'andi@example.test', 'Andi Beispiel', password);
  const mira = await seedPerson(pool, 'mira@example.test', 'Mira Beispiel', password);
  const leni = await seedPerson(pool, 'leni@example.test', 'Leni Beispiel', password);
  await pool.query("INSERT INTO events(id,title,location) VALUES (10,'Stadtfest','Musterhalle')");
  await pool.query(`INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility) VALUES
    (11,10,'Aufbau','2099-06-15T10:00:00Z','2099-06-15T12:00:00Z',1,8000,'[]','[]','pool'),
    (12,10,'Empfang','2099-06-15T11:00:00Z','2099-06-15T13:00:00Z',1,5000,'[]','[]','pool')`);
  await pool.query(`INSERT INTO responses (shift,person,status,answers) VALUES
    (11,$1,'assigned','[]'),(11,$2,'interested','[]'),(11,$3,'interested','[]'),(12,$2,'assigned','[]')`,[assigned.id,mira.id,leni.id]);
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
            assert.equal(await card.getByText(notice,{exact:true}).count(),after?1:0);
            assert.equal(await card.getByRole('button',{name:/Besetzung bestätigen/}).count(),0);
            assert.equal(await card.getByText('Interesse gemeldet',{exact:true}).count(),2);
            assert.equal(await card.getByRole('link',{name:'Zur überschneidenden Schicht'}).count(),1);
            const grid = await card.evaluate(node => ({width:node.clientWidth,scroll:node.scrollWidth}));
            assert.ok(grid.scroll<=grid.width+1, 'Schichtkarte darf keinen horizontalen Überlauf haben');
            await page.screenshot({path:resolve(output,`${engine}-${layout}-${colorScheme}.png`)});
          } finally { await context.close(); }
        }
      }
    } finally { await browser.close(); }
    console.log(engine+' Desktop/Smartphone, Hell/Dunkel geprüft');
  }
} finally {
  try { await stopTestServer(server?.app); } finally { await close(); }
}
