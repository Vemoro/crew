import assert from 'node:assert/strict';
import type { Browser } from 'playwright';
import type { Query } from '../src/server/db';
import type { ShowScreenshot } from './check-browser';
import { checkAccessibility } from './browser-accessibility';

async function openScriptless(browser: Browser, options: Parameters<Browser['newContext']>[0], origin: string, href: string) {
  const context = await browser.newContext({ ...options, javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    const heading = page.getByRole('heading', { name: 'Aufbauhilfe Stadtfest West' });
    await page.goto(origin + href);
    await page.getByRole('heading', { name: 'Anzeige öffnen' }).waitFor();
    assert.equal(await heading.count(), 0);
    await page.goto(origin + '/anmelden');
    return { close: () => context.close(), async verifyClosed() {
      await page.goBack({ waitUntil: 'commit' });
      await page.getByRole('heading', { name: /^(Anzeige öffnen|Anzeige geschlossen)$/ }).waitFor();
      assert.equal(await heading.count(), 0);
      assert.equal((await page.reload())?.status(), 410);
      await page.getByRole('heading', { name: 'Anzeige geschlossen' }).waitFor();
    } };
  } catch (error) {
    await context.close();
    throw error;
  }
}

export async function checkPublicAdvertisement(browser: Browser, db: Query, origin: string, password: string, show: ShowScreenshot, engine: string) {
  await db.query(`INSERT INTO events (id,title,location,instructions)
    VALUES (900,'Stadtfest West','Interne Musterhalle','Interner Treffpunkt Tor 4');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    VALUES (901,900,'Aufbau','2099-01-03T11:00:00.000Z','2099-01-03T13:00:00.000Z',2,8000,'[]','[]','pool');
    INSERT INTO advertisement_drafts (shift,title,work,requirements,location,compensation)
    VALUES (901,'Aufbauhilfe Stadtfest West','Bühnenmaterial sortieren und den Aufbau unterstützen.',
      'Erfahrung im Veranstaltungsaufbau.','Köln','18 EUR brutto je Stunde')`);
  const path = origin + '/dispo/anzeigenentwurf/901';
  for (const width of [1280, 360]) {
    for (const colorScheme of ['light', 'dark'] as const) {
      const mobile = width === 360;
      const options = { viewport: { width, height: mobile ? 800 : 900 },
        isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1, colorScheme, locale: 'de-DE' };
      const adminContext = await browser.newContext(options);
      const visitorContext = await browser.newContext(options);
      const suffix = `${width}-${colorScheme}`;
      let scriptless: Awaited<ReturnType<typeof openScriptless>> | undefined;
      try {
        const admin = await adminContext.newPage();
        await admin.goto(origin + '/anmelden');
        await admin.getByLabel('E-Mail-Adresse').fill('dispo@example.test');
        await admin.getByLabel('Passwort').fill(password);
        await admin.getByRole('button', { name: 'Anmelden', exact: true }).click();
        await admin.waitForURL(origin + '/dispo');
        await admin.goto(path);
        const channel = `Fiktiver Kanal West ${suffix}`;
        await admin.getByLabel('Kanal für die Weitergabe').fill(channel);
        await admin.getByRole('button', { name: 'Freigabe prüfen' }).press('Enter');
        await admin.getByRole('button', { name: 'Fassung freigeben' }).press('Enter');
        const summary = admin.locator('summary').filter({ hasText: channel });
        await summary.waitFor();
        const publish = admin.getByRole('button', { name: `Öffentlichen Crew-Link bereitstellen: ${channel}` });
        await show(admin, `crew-link-freigabe-${suffix}`);
        await publish.press('Enter');
        const dialog = admin.getByRole('dialog', { name: 'Öffentlichen Crew-Link bereitstellen?' });
        await dialog.waitFor();
        assert.ok(await dialog.getByRole('button', { name: 'Abbrechen' }).evaluate(node => node === document.activeElement));
        await show(admin, `crew-link-rueckfrage-${suffix}`, false);
        await admin.keyboard.press('Escape');
        await publish.and(admin.locator(':focus')).waitFor();
        await publish.press('Enter');
        const confirm = dialog.getByRole('button', { name: 'Link bereitstellen' });
        if (mobile) await confirm.tap();
        else await confirm.press('Enter');
        await admin.waitForLoadState();
        const href = await admin.getByRole('link', { name: `Öffentlichen Crew-Link für ${channel} öffnen` }).getAttribute('href');
        assert.ok(href && href.startsWith('/anzeigen/'));
        const visitor = await visitorContext.newPage();
        await visitor.addInitScript(() => {
          window.addEventListener('pageshow', event => {
            if (event.persisted && location.pathname.startsWith('/anzeigen/')) {
              const advertisement = document.querySelector<HTMLElement>('[data-public-advertisement]');
              sessionStorage.setItem('public-advertisement-restored', advertisement?.hidden ? 'hidden' : 'visible');
            }
          });
        });
        assert.equal((await visitor.goto(origin + href))?.status(), 200);
        await visitor.getByRole('heading', { name: 'Aufbauhilfe Stadtfest West' }).waitFor();
        assert.ok(await visitor.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        assert.equal(await visitor.getByText('Interner Treffpunkt', {exact: false}).count(), 0);
        if (engine === 'chromium') await checkAccessibility(visitor, `Öffentliche Anzeige ${suffix}`);
        await show(visitor, `crew-link-oeffentlich-${suffix}`, false);
        await visitor.goto(origin + '/anmelden');
        if (!mobile && colorScheme === 'light') scriptless = await openScriptless(browser, options, origin, href);
        await admin.getByRole('button', { name: `Crew-Link für ${channel} zurückziehen` }).press('Enter');
        await admin.getByRole('dialog').getByRole('button', { name: 'Link zurückziehen' }).press('Enter');
        await admin.waitForLoadState();
        await summary.locator('..').getByText('Öffentlicher Crew-Link geschlossen', { exact: true }).waitFor();
        await scriptless?.verifyClosed();
        await visitor.goBack();
        await visitor.getByRole('heading', { name: 'Anzeige geschlossen' }).waitFor();
        assert.equal(await visitor.getByText('Bühnenmaterial sortieren und den Aufbau unterstützen.').count(), 0);
        const restored = await visitor.evaluate(() => sessionStorage.getItem('public-advertisement-restored'));
        assert.notEqual(restored, 'visible', 'Eine wiederhergestellte Anzeige muss bis zum Neuladen verborgen bleiben.');
        console.log(`Anzeigenlink nach Zurücknavigation geschlossen (${suffix}, Seitencache: ${restored ? 'verborgen wiederhergestellt' : 'neu geladen'}).`);
        await show(visitor, `crew-link-geschlossen-${suffix}`, false);
        assert.equal((await visitor.reload())?.status(), 410);
        await visitor.waitForFunction(() => Boolean(navigator.serviceWorker?.controller));
        await visitorContext.setOffline(true);
        assert.equal((await visitor.reload())?.status(), 503);
        await visitor.getByRole('heading', { name: 'Verbindung fehlt' }).waitFor();
        assert.equal(await visitor.getByText('Bühnenmaterial sortieren und den Aufbau unterstützen.').count(), 0);
        await visitorContext.setOffline(false);
        assert.equal((await visitor.reload())?.status(), 410);
        await db.query('DELETE FROM public_advertisements WHERE shift=901; DELETE FROM advertisement_approvals WHERE shift=901');
      } finally {
        await scriptless?.close();
        await visitorContext.close();
        await adminContext.close();
      }
    }
  }
}
