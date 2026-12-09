import assert from 'node:assert/strict';
import type { Browser, BrowserContext } from 'playwright';
import { first, type Query } from '../src/server/db';
import type { ShowScreenshot } from './check-browser';

export async function checkActualShiftTime(browser: Browser, planning: BrowserContext, origin: string, db: Query, show: ShowScreenshot) {
  const shift = await first<{ id: number }>(db, `INSERT INTO shifts (event,title,starts,ends,slots,cents,requirements,questions,visibility)
    VALUES (1,'Historischer Aufbau','2020-07-14T20:00:00.000Z','2020-07-14T22:00:00.000Z',4,8000,'[]','[]','pool') RETURNING id`);
  assert.ok(shift);
  await db.query("INSERT INTO responses (shift,person,status,answers) VALUES ($1,2,'assigned','[]')", [shift.id]);
  const storageState = await planning.storageState();
  for (const width of [1280, 360]) for (const colorScheme of ['light', 'dark'] as const) {
    const mobile = width === 360;
    await db.query('UPDATE responses SET actual_started=NULL,actual_ended=NULL,actual_revision=1 WHERE shift=$1 AND person=2', [shift.id]);
    const context = await browser.newContext({ storageState, viewport: { width, height: 900 }, locale: 'de-DE',
      colorScheme, isMobile: mobile, hasTouch: mobile });
    try {
      const page = await context.newPage();
      await page.goto(origin + `/dispo#shift-${shift.id}`);
      const card = page.locator(`#shift-${shift.id}`);
      const editor = card.locator('summary').getByText('Ist-Zeiten bearbeiten', { exact: true });
      if (mobile) await editor.tap(); else await editor.press('Enter');
      const starts = card.getByLabel('Tatsächlicher Beginn');
      const ends = card.getByLabel('Tatsächliches Ende');
      await starts.fill('2020-07-14T23:15');
      await ends.fill('2020-07-14T23:15');
      const save = card.getByRole('button', { name: 'Ist-Zeiten speichern' });
      if (mobile) await save.tap(); else await save.press('Enter');
      await card.getByText('Das tatsächliche Ende muss nach dem Beginn liegen.').waitFor();
      assert.equal(await starts.inputValue(), '2020-07-14T23:15');
      assert.equal(await ends.getAttribute('aria-invalid'), 'true');
      await ends.fill('2020-07-15T00:15');
      await show(page, `istzeiten-${width}-${colorScheme}`, false);
      if (mobile) await save.tap(); else await save.press('Enter');
      await card.getByText(/Ist-Zeit.*23:15.*00:15/).waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    } finally { await context.close(); }
  }
}
