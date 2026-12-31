import type { Browser, BrowserContext, Locator, Page } from "playwright";
import type { ShowScreenshot } from "./check-browser";
import assert from "node:assert/strict";

export async function checkMobilePlanning(browser: Browser, planning: BrowserContext, origin: string, show: ShowScreenshot, engine: string) {
  const context = await browser.newContext({ viewport: { width: 360, height: 800 }, colorScheme: "light", isMobile: true,
    deviceScaleFactor: 1, hasTouch: true, locale: "de-DE" });
  try {
    await context.addCookies(await planning.cookies());
    const page = await context.newPage();
    for (const width of [360, 390]) {
      await page.setViewportSize({ width, height: 844 });
      for (const theme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: theme });
        await page.goto(origin + "/dispo");
        const heading = page.getByRole("heading", { name: "Personal und Einsätze" });
        await heading.waitFor();
        await checkWidth(page, width);
        const skipLink = page.getByRole("link", { name: "Zum Inhalt" });
        if (engine === "webkit") await skipLink.focus();
        else await page.keyboard.press("Tab");
        await checkFocus(skipLink);
        const button = page.getByRole("button", { name: "Poolmitglied einladen" });
        await checkTouchTargets(page.locator("main").locator("button:visible, summary:visible"));
        const mobileMenu = page.locator(".mobile-nav");
        await mobileMenu.locator("summary").tap();
        await button.press("Enter");
        const dialog = page.getByRole("dialog", { name: "Poolmitglied einladen" });
        const search = dialog.getByRole("searchbox", { name: "Name oder E-Mail-Adresse" });
        await checkFocus(search);
        await page.keyboard.press("Tab");
        await checkFocus(dialog.getByRole("combobox", { name: "Poolmitglied" }));
        await page.keyboard.press("Tab");
        await checkFocus(dialog.getByRole("button", { name: "Abbrechen" }));
        await page.keyboard.press("Tab");
        await checkFocus(dialog.getByRole("button", { name: "Einladung im Portal bereitstellen" }));
        await checkTouchTargets(dialog.locator("button, select, input[type=search]"));
        await checkWidth(page, width);
        await show(page, `einladung-${width}-${theme}`, false);
        await search.fill("Kein Treffer");
        await search.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        await button.and(page.locator(":focus")).waitFor();
        await checkFocus(button);
        assert.equal(await mobileMenu.evaluate(menu => (menu as HTMLDetailsElement).open), true);
        await mobileMenu.locator("summary").tap();

        const status = page.getByText("Nur auf Einladung", { exact: true });
        await checkTextContrast(status);
        const form = page.locator("#neuer-einsatz");
        await form.locator("summary").tap();
        const title = form.getByLabel("Einsatzname", { exact: true });
        const location = form.getByLabel("Ort", { exact: true });
        await title.fill(" ");
        await location.fill("Musterhalle");
        await checkTouchTargets(form.locator("summary, input:not([type=hidden]), textarea, button"));
        await form.getByRole("button", { name: "Einsatz anlegen" }).tap();
        await title.and(form.locator('[aria-invalid="true"]')).waitFor();
        const description = await title.getAttribute("aria-describedby");
        assert.ok(description);
        const error = form.locator(`[id="${description}"]`);
        assert.equal(await location.inputValue(), "Musterhalle");
        await checkTextContrast(error);
        await checkWidth(page, width);
        await error.scrollIntoViewIfNeeded();
        await show(page, `dispo-fehler-${width}-${theme}`, false);
        await checkFreePlaces(page, true);
      }
    }
  } finally {
    await context.close();
  }
}

export async function checkFreePlaces(page: Page, touch = false) {
  const filter = page.getByRole("link", { name: "Nur Schichten mit freien Plätzen", exact: true });
  if (touch) await filter.tap();
  else await filter.press("Enter");
  await page.waitForURL(target => target.searchParams.get("plaetze") === "frei");
  await page.locator("#shift-2").waitFor();
  assert.equal(await page.locator("#shift-1").count(), 0);
  if (touch) {
    await page.getByRole("searchbox", { name: "Name oder E-Mail-Adresse" }).fill("Mira");
    await page.getByRole("button", { name: "Personal filtern", exact: true }).tap();
    await page.waitForURL(target => target.hash === "#personal" && target.searchParams.get("suche") === "Mira");
    const menu = page.locator(".mobile-nav");
    await menu.locator("summary").tap();
    await menu.getByRole("link", { name: "Einsätze", exact: true }).tap();
    await page.waitForURL(target => target.hash === "#einsaetze" && target.searchParams.get("plaetze") === "frei");
    assert.equal(await page.evaluate(() => document.activeElement?.id), "einsaetze");
    assert.equal(await menu.getAttribute("open"), null);
    await page.reload();
    assert.equal(await page.locator("#shift-1").count(), 0);
  }
  const reset = page.getByRole("link", { name: "Alle Schichten anzeigen", exact: true });
  if (touch) await reset.tap();
  else await reset.press("Enter");
  await page.locator("#shift-1").waitFor();
}

async function checkWidth(page: Page, width: number) {
  const widths = await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, content: document.documentElement.scrollWidth }));
  assert.equal(widths.viewport, width, "Die Dispo nutzt den erwarteten mobilen Layout-Viewport.");
  assert.ok(widths.content <= width, `Dispo-Inhalt ist ${widths.content}px breit bei ${width}px Platz.`);
}

async function checkTouchTargets(controls: Locator) {
  for (const control of await controls.all()) {
    const box = await control.boundingBox();
    assert.ok(box && box.height >= 44 && box.width >= 44, `Touch-Ziel zu klein: ${await control.evaluate(element => element.outerHTML)}`);
  }
}

async function checkFocus(control: Locator) {
  assert.equal(await control.evaluate(element => {
    const style = getComputedStyle(element);
    const outlineAlpha = style.outlineColor.match(/^rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)$/)?.[1];
    return document.activeElement === element && style.outlineStyle !== "none" && parseFloat(style.outlineWidth) >= 2
      && style.outlineColor !== "transparent" && (outlineAlpha === undefined || Number(outlineAlpha) > 0);
  }), true, "Tastaturfokus fehlt oder hat keinen sichtbaren Umriss.");
}

async function checkTextContrast(text: Locator) {
  await text.waitFor();
  const contrast = await text.evaluate(element => {
    const channels = (value: string) => (value.match(/[\d.]+/g) ?? []).map(Number);
    const luminance = (rgb: number[]) => rgb.slice(0, 3).reduce((result, component, index) => {
      const srgb = component / 255;
      const linear = srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
      return result + linear * [0.2126, 0.7152, 0.0722][index];
    }, 0);
    const ink = luminance(channels(getComputedStyle(element).color));
    for (let layer: Element | null = element; layer; layer = layer.parentElement) {
      const background = channels(getComputedStyle(layer).backgroundColor);
      if (background[3] === 0) continue;
      const surface = luminance(background);
      return (Math.max(ink, surface) + 0.05) / (Math.min(ink, surface) + 0.05);
    }
    return 0;
  });
  assert.ok(contrast >= 4.5, `Textkontrast ${contrast.toFixed(2)}: ${await text.innerText()}`);
}
