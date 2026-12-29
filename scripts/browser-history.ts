import assert from 'node:assert/strict';
import type { Browser, BrowserContext } from 'playwright';
import type { Query } from '../src/server/db';

export async function checkHistoryWithoutScripts(browser: Browser, planning: BrowserContext, origin: string, db: Query) {
  await db.query(`INSERT INTO events(id,title,location) VALUES (910,'Synthetischer Verlauf','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility,cancelled_at) VALUES
      (910,910,'Alter Aufbau','2099-06-15T08:00:00Z','2099-06-15T10:00:00Z',1,8000,'[]','[]','pool','2029-01-03T08:00:00Z'),
      (911,910,'Neuer Aufbau','2099-06-16T08:00:00Z','2099-06-16T10:00:00Z',1,8000,'[]','[]','pool',NULL),
      (912,910,'Zusätzliche Probe','2099-06-17T08:00:00Z','2099-06-17T10:00:00Z',1,8000,'[]','[]','pool',NULL);
    UPDATE shifts SET predecessor=910,anonymous_assigned=1 WHERE id=911`);
  const context = await browser.newContext({ javaScriptEnabled:false, viewport:{ width:360,height:844 },
    hasTouch:true, colorScheme:'dark', storageState:await planning.storageState() });
  try {
    const page = await context.newPage();
    await page.goto(origin+'/dispo#event-910');
    const history = page.locator('#event-910').getByRole('link',{ name:'Frühere und zurückgenommene Schichten' });
    assert.equal(await page.locator('#shift-910').count(),0);
    await history.tap();
    await page.waitForURL('**/dispo/verlauf/910');
    await page.locator('#shift-910').getByRole('link',{ name:'Nachfolgeschicht #911' }).tap();
    await page.waitForURL('**/dispo/schichten/911#shift-911');
    await page.locator('#shift-911').getByRole('link',{ name:'Vorgängerschicht #910' }).tap();
    await page.waitForURL('**/dispo/schichten/910#shift-910');
    await page.goBack();
    await page.waitForURL('**/dispo/schichten/911#shift-911');
    await page.getByRole('button',{ name:/Schicht zurücknehmen:/ }).tap();
    await page.getByRole('heading',{ name:'Schicht zurücknehmen?' }).waitFor();
    await page.getByRole('button',{ name:'Rücknahme bestätigen' }).tap();
    await page.waitForURL('**/dispo/schichten/911#shift-911');
    await page.locator('#shift-911').getByText('Schicht zurückgenommen',{ exact:true }).waitFor();
    await page.getByRole('link',{ name:'Frühere und zurückgenommene Schichten' }).tap();
    await page.waitForURL('**/dispo/verlauf/910');
    await page.locator('#shift-910').getByRole('link',{ name:'Nachfolgeschicht #911' }).tap();
    await page.locator('#shift-911').getByText('Frühere Belegung',{ exact:true }).waitFor();
    await page.goto(origin+'/dispo/schichten/912/ruecknahme');
    await page.getByRole('heading',{ name:'Schicht zurücknehmen?' }).waitFor();
    await db.query("UPDATE shifts SET starts='2020-01-03T08:00:00Z',ends='2020-01-03T10:00:00Z' WHERE id=912");
    const [stale] = await Promise.all([
      page.waitForResponse(response => response.url() === origin+'/dispo/schicht-zuruecknehmen'),
      page.getByRole('button',{ name:'Rücknahme bestätigen' }).tap(),
    ]);
    assert.equal(stale.status(),422);
    await page.locator('#shift-912').getByRole('alert').getByText('Die Schicht hat sich geändert oder bereits begonnen.',{ exact:false }).waitFor();
  } finally { await context.close(); }
}

export async function checkPersonalHistoryWithoutScripts(browser: Browser, staff: BrowserContext, origin: string, db: Query) {
  await db.query(`INSERT INTO events(id,title,location) VALUES (950,'Synthetischer Personalverlauf','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
      SELECT id,950,format('Archivschicht %s',id),'2020-01-03T08:00:00Z','2020-01-03T10:00:00Z',1,8000,'[]','[]','pool'
      FROM generate_series(9500,9522) id;
    INSERT INTO responses(shift,person,status,answers)
      SELECT s.id,p.id,'interested','[]' FROM shifts s CROSS JOIN people p
      WHERE s.event=950 AND p.email='mira@example.test'`);
  const context = await browser.newContext({ javaScriptEnabled:false, viewport:{ width:360,height:844 },
    hasTouch:true, colorScheme:'dark', storageState:await staff.storageState() });
  try {
    const page = await context.newPage();
    await page.goto(origin+'/#bewerbungen');
    await page.getByRole('link',{ name:'Vergangene Rückmeldungen',exact:true }).tap();
    await page.waitForURL('**/rueckmeldungen/verlauf');
    await page.getByRole('heading',{ name:/Archivschicht 9500/,level:2 }).waitFor();
    assert.equal(await page.getByText('Archivschicht 9522',{exact:false}).count(),0);
    await page.getByRole('link',{ name:'Ältere Rückmeldungen' }).tap();
    await page.waitForURL(url => url.pathname === '/rueckmeldungen/verlauf' && url.searchParams.has('weiter'));
    await page.getByText('Archivschicht 9522',{exact:false}).waitFor();
    assert.equal(await page.getByText('Archivschicht 9500',{exact:false}).count(),0);
    await page.getByRole('link',{ name:'Zu meinen Rückmeldungen' }).tap();
    await page.waitForURL('**/#bewerbungen');
    assert.equal(await page.getByText('Archivschicht 9500',{exact:false}).count(),0);
  } finally { await context.close(); }
}
