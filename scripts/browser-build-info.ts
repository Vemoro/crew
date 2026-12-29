import assert from 'node:assert/strict';
import type { Page } from 'playwright';
import { crewVersion } from '../package.json';

export async function checkBuildInfo(page: Page, mobile = false) {
  if (mobile) await page.locator('.mobile-nav summary').tap();
  const link = page.getByRole('navigation', { name: 'Hauptnavigation' })
    .getByRole('link', { name: `Crew ${crewVersion}`, exact: true });
  await link.waitFor();
  if (mobile) await link.tap();
  else {
    await link.focus();
    await page.keyboard.press('Enter');
  }
  await page.waitForURL('**/konto/version');
  const field = page.getByRole('textbox', { name: 'Version und Git-Commit' });
  assert.equal(await field.getAttribute('readonly'), '');
  const [version, commit] = (await field.inputValue()).split('\n');
  assert.equal(version, `Crew ${crewVersion}`);
  const expectedCommit = process.env.CREW_BUILD_COMMIT?.trim().toLowerCase();
  if (expectedCommit) assert.equal(commit, `Git-Commit: ${expectedCommit}`);
  else assert.match(commit, /^Git-Commit: (?:[0-9a-f]{40}|[0-9a-f]{64}|Stand unbekannt)$/);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}
