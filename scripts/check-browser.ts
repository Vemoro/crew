import { checkPublicAdvertisement } from './browser-public-advertisement';
import { chromium, webkit, type Browser, type Locator, type Page } from "playwright";
import { mkdirSync } from "node:fs";
import { platform, release as osRelease } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { createTestDatabase, startDynamicTestServer, stopTestServer } from "../test/runtime";
import { createPerson } from "../src/server/auth";
import { writeTransaction } from "../src/server/db";
import { checkHistoryWithoutScripts, checkPersonalHistoryWithoutScripts } from './browser-history';
import { checkEvidence } from "./browser-evidence";
import { checkFreePlaces, checkMobilePlanning } from "./browser-mobile";
import { checkDisconnection, checkInstallability } from "./browser-pwa";
import { checkAccessibility, checkFilteredMobileNavigation, checkMobileNavigation } from "./browser-accessibility";
import { checkBuildInfo } from './browser-build-info';

export type ShowScreenshot = (page: Page, name: string, fullPage?: boolean) => Promise<void>;

const engine = process.env.CREW_BROWSER_ENGINE || "chromium";
assert.ok(engine === "chromium" || engine === "webkit", "CREW_BROWSER_ENGINE muss chromium oder webkit sein.");
const engines = { chromium, webkit };
const requestedPort = Number(process.env.CREW_BROWSER_PORT || 0);
assert.ok(Number.isInteger(requestedPort) && requestedPort >= 0 && requestedPort <= 65535,
  "CREW_BROWSER_PORT muss 0 oder eine gültige Portnummer sein.");
const password = "synthetic-browser-password";
const screenshotDirectory = process.env.CREW_SCREENSHOTS || (engine === "chromium" ? "build/screenshots" : "build/webkit");
const auditedViews = new Set(["personal-hell", "personal-dunkel", "personal-handy-dunkel", "personal-handy-hell",
  "dispo-hell", "dispo-dunkel", "einladung-390-dark", "einladung-390-light", "pdf-formatfehler",
  "navigation-handy-hell-offen", "navigation-handy-dunkel-offen"]);
const desktopOverviews = new Set(["personal-hell", "personal-dunkel", "dispo-hell", "dispo-dunkel", "readme-personal-hell", "readme-personal-dunkel"]);
const show: ShowScreenshot = async (page, name, fullPage = true) => {
  if (desktopOverviews.has(name)) await page.evaluate(() => window.scrollTo(0, 0));
  if (engine === "chromium" && auditedViews.has(name)) await checkAccessibility(page, name);
  await page.screenshot({ path: join(screenshotDirectory, name + ".png"), fullPage });
};

const database = await createTestDatabase();
let browser: Browser | undefined;
let runningApp: Awaited<ReturnType<typeof startDynamicTestServer>>["app"] | undefined;

async function startBrowserServer(port: number, registration: "open" | "paused") {
  try {
    const endpoint = await startDynamicTestServer(database.url, { port, registration });
    runningApp = endpoint.app;
    return endpoint;
  } catch (error) {
    const phase = registration === "open" ? "Start der Browserprobe" : "Neustart mit pausierter Registrierung";
    throw new Error(`${phase} fehlgeschlagen.`, { cause: error });
  }
}

try {
  const hash = await Bun.password.hash(password);
  await writeTransaction(database.pool, db => createPerson(db, "dispo@example.test", "Crew Dispo", hash, "admin"));
  const { port, origin } = await startBrowserServer(requestedPort, "open");
  browser = await engines[engine].launch({ channel: engine === "chromium" ? process.env.CREW_BROWSER_CHANNEL : undefined, headless: true });
  console.log(`${engine} ${browser.version()}, ${platform()} ${osRelease()}, Touch-Emulation bei 360 und 390 CSS-Pixeln.`);
  mkdirSync(screenshotDirectory, { recursive: true });
  const desktop = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: "light", locale: "de-DE" });
  const staff = await desktop.newPage();
  await staff.goto(origin + "/registrieren");
  await checkInstallability(staff, origin, engine);
  if (engine === "chromium") await checkAccessibility(staff, "Registrierung");
  const passwordField = staff.getByLabel("Passwort", { exact: true });
  assert.equal(await passwordField.evaluate(field => document.getElementById(field.getAttribute("aria-describedby") ?? "")?.textContent),
    "Mindestens 12 Zeichen.");
  if (engine === "webkit") await staff.getByRole("link", { name: "Zum Inhalt" }).focus();
  else await staff.keyboard.press("Tab");
  assert.equal(await staff.evaluate(() => document.activeElement?.textContent), "Zum Inhalt");
  await staff.keyboard.press("Enter");
  assert.equal(await staff.locator('.desktop-nav a[href="/registrieren"]').getAttribute('aria-current'), 'page');
  await staff.getByLabel("Name", { exact: true }).fill("Mira Nord");
  await staff.getByLabel("E-Mail-Adresse").fill("mira@example.test");
  await staff.getByLabel("Passwort").fill(password);
  await staff.getByLabel("Verfügbarkeit").fill("Samstags ab 13 Uhr");
  await staff.getByRole("button", { name: "Bewerbung starten" }).click();
  await staff.getByText("In Prüfung", { exact: true }).waitFor();
  await checkEvidence(staff, show);
  if (engine === "chromium") {
    const noScript = await browser.newContext({ javaScriptEnabled: false, storageState: await desktop.storageState() });
    try {
      const fallback = await noScript.newPage();
      await fallback.goto(origin);
      await fallback.getByLabel("Nachweis als PDF", { exact: true }).waitFor();
      assert.equal(await fallback.getByRole("button", { name: "Datei wählen" }).count(), 0);
    } finally {
      await noScript.close();
    }
  }

  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: "dark", isMobile: true, deviceScaleFactor: 1, hasTouch: true, locale: "de-DE" });
  await mobile.addCookies(await desktop.cookies());
  const staffMobile = await mobile.newPage();
  await staffMobile.goto(origin);
  await checkBuildInfo(staffMobile, true);

  const planning = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: "light", locale: "de-DE" });
  const admin = await planning.newPage();
  await admin.goto(origin + "/anmelden");
  if (engine === "chromium") await checkAccessibility(admin, "Anmeldung");
  await admin.getByLabel("E-Mail-Adresse").fill("dispo@example.test");
  await admin.getByLabel("Passwort").fill(password);
  await admin.getByRole("button", { name: "Anmelden", exact: true }).click();
  const adminNav = admin.getByRole("navigation", { name: "Hauptnavigation" });
  await adminNav.getByRole("group", { name: "Personalpool" }).getByRole("link", { name: "Personal" }).waitFor();
  await adminNav.getByRole("group", { name: "Einsatzplanung" }).getByRole("link", { name: "Einsätze" }).waitFor();
  await adminNav.getByRole("group", { name: "Konto und Hilfe" }).getByRole("button", { name: "Abmelden" }).waitFor();
  assert.equal(await adminNav.getByRole("link").first().textContent(), "Übersicht");
  await checkBuildInfo(admin);
  await admin.goto(origin + '/dispo');
  const qualificationFilter = admin.getByLabel("Geprüfte Qualifikation");
  await qualificationFilter.fill("x".repeat(2001));
  await admin.getByRole("button", { name: "Personal filtern" }).click();
  await admin.locator('input[name="qualifikation"][aria-invalid="true"]').waitFor();
  await admin.waitForFunction(() => document.activeElement?.getAttribute("name") === "qualifikation", undefined, { timeout: 5000 });
  await admin.getByRole("link", { name: "Filter zurücksetzen", exact: true }).click();
  assert.equal(await qualificationFilter.inputValue(), "");
  await admin.getByText("Mira Nord", { exact: false }).first().click();
  await admin.getByLabel("Entscheidung").selectOption("active");
  await admin.getByRole("button", { name: "Entscheidung speichern" }).click();
  await admin.locator("#person-2").getByText("Im Pool", { exact: true }).waitFor();
  await admin.getByLabel("Einsatzname").fill(" ");
  await admin.getByLabel("Ort", { exact: true }).fill("Musterhalle");
  await admin.getByLabel("Treffpunkt und Hinweise").fill("Treffpunkt Tor 4");
  const [eventFailure] = await Promise.all([
    admin.waitForResponse(response => response.url() === origin + "/dispo/einsatz" && response.request().method() === "POST"),
    admin.getByRole("button", { name: "Einsatz anlegen", exact: true }).click(),
  ]);
  assert.equal(eventFailure.status(), 422);
  const eventTitle = admin.getByLabel("Einsatzname", { exact: true });
  const titleError = admin.getByText("Bitte prüfe die Eingabe. Erlaubt sind bis zu 120 Zeichen.", { exact: true });
  await titleError.waitFor();
  const titleErrorId = await titleError.getAttribute("id");
  assert.ok(titleErrorId);
  assert.equal(await eventTitle.getAttribute("aria-invalid"), "true");
  assert.equal(await eventTitle.getAttribute("aria-describedby"), titleErrorId);
  assert.ok(await eventTitle.evaluate(node => document.activeElement === node));
  assert.equal(await admin.getByLabel("Ort", { exact: true }).inputValue(), "Musterhalle");
  assert.equal(await admin.getByLabel("Treffpunkt und Hinweise").inputValue(), "Treffpunkt Tor 4");
  await eventTitle.fill("Stadtfest West");
  await admin.getByRole("button", { name: "Einsatz anlegen", exact: true }).click();
  await admin.getByText("Schicht hinzufügen", { exact: true }).click();
  await admin.getByLabel("Schichtname").fill("Aufbau");
  const future = process.env.CREW_BROWSER_SHIFT_DATE || new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
  await admin.getByLabel("Beginn", { exact: true }).fill(future + "T14:00");
  await admin.getByLabel("Ende", { exact: true }).fill(future + "T12:00");
  await admin.getByLabel("Vergütung pro Person in Euro").fill("80");
  await admin.getByLabel("Pflichtfragen").fill("An welchem Eingang wartest du?");
  await admin.getByRole("button", { name: "Schichtentwurf speichern" }).click();
  await admin.getByText("Das Ende muss nach dem Beginn liegen.", { exact: true }).waitFor();
  assert.equal(await admin.getByLabel("Ende", { exact: true }).evaluate(field => field === document.activeElement), true);
  assert.equal(await admin.getByLabel("Schichtname").inputValue(), "Aufbau");
  assert.equal(await admin.getByLabel("Vergütung pro Person in Euro").inputValue(), "80");
  await admin.getByLabel("Ende", { exact: true }).fill(future + "T18:00");
  const qualification = admin.locator('textarea[name="apply"]');
  await qualification.fill("Funk\n" + "ﬃ".repeat(34));
  await admin.getByRole("button", { name: "Schichtentwurf speichern" }).click();
  const invalidQualification = admin.locator('textarea[data-error-line="2"]');
  await invalidQualification.waitFor();
  assert.equal(await invalidQualification.getAttribute("aria-invalid"), "true");
  await admin.waitForFunction(() => {
    const field = document.querySelector<HTMLElement>('.field:has(textarea[data-error-line="2"])');
    const bounds = field?.getBoundingClientRect();
    return bounds && document.activeElement === field?.querySelector("textarea")
      && bounds.top >= 0 && bounds.bottom <= innerHeight;
  });
  await qualification.fill("");
  await admin.getByRole("button", { name: "Schichtentwurf speichern" }).click();
  await admin.waitForURL(new URL('/dispo#shift-1', origin).href, { waitUntil: 'load' });
  const draftQuestions = admin.locator("#shift-1 summary").filter({ hasText: /^Pflichtfragen$/ });
  assert.equal(await draftQuestions.evaluate(summary => (summary.parentElement as HTMLDetailsElement).open), false);
  await draftQuestions.focus();
  assert.equal(await draftQuestions.evaluate(summary => document.activeElement === summary), true);
  await admin.keyboard.press("Enter");
  await admin.locator("#shift-1 ol").getByText("An welchem Eingang wartest du?", { exact: true }).waitFor();
  assert.equal(await draftQuestions.evaluate(summary => (summary.parentElement as HTMLDetailsElement).open), true);
  const draftEditor = admin.locator('#shift-1 form[action="/dispo/schicht-bearbeiten"]');
  for (const [slots, previous] of [['2','1'],['1','2']]) {
    await admin.locator('#shift-1').getByText('Schichtentwurf bearbeiten', { exact: true }).press('Enter');
    const capacity = draftEditor.getByLabel('Plätze', { exact: true });
    assert.equal(await capacity.inputValue(), previous);
    await capacity.fill(slots);
    await draftEditor.getByRole('button', { name: 'Änderungen speichern', exact: true }).click();
    await admin.locator('#shift-1 .facts').filter({ hasText: `0 von ${slots} Plätzen besetzt` }).waitFor();
  }
  await admin.getByRole("button", { name: "Veröffentlichung prüfen" }).click();
  await admin.getByText("Wähle aus, wer die Schicht sehen soll.").waitFor();
  assert.equal(await admin.getByLabel("Veröffentlichen für").getAttribute("aria-invalid"), "true");
  await admin.getByLabel("Veröffentlichen für").selectOption("pool");
  await admin.getByRole("button", { name: "Veröffentlichung prüfen" }).click();
  await admin.getByRole("heading", { name: "Schicht veröffentlichen?" }).waitFor();
  await admin.getByText("Die Schicht ist anschließend für den aktiven Pool sichtbar.").waitFor();
  assert.equal(await admin.locator(":focus").textContent(), "Abbrechen");
  await admin.keyboard.press("Escape");
  await admin.locator("#shift-1").getByText("Entwurf", { exact: true }).waitFor();
  await admin.getByLabel("Veröffentlichen für").selectOption("pool");
  await admin.getByRole("button", { name: "Veröffentlichung prüfen" }).click();
  await admin.getByRole("button", { name: "Schicht veröffentlichen" }).click();
  await admin.getByText("Im Pool sichtbar", { exact: true }).waitFor();
  await admin.locator("#shift-1").getByRole("link", { name: /^Anzeigenentwurf:/ }).press("Enter");
  await admin.getByLabel("Anzeigentitel").fill("Aufbauhilfe Stadtfest West");
  await admin.getByLabel("Öffentlicher Ort").fill("Musterstadt");
  await admin.getByLabel("Vergütung").fill("80 EUR pro Schicht");
  await admin.getByRole("button", { name: "Entwurf speichern" }).click();
  const advertisementWork = admin.getByLabel("Rolle und Aufgaben");
  await advertisementWork.and(admin.locator(":focus")).waitFor();
  assert.equal(await advertisementWork.getAttribute("aria-invalid"), "true");
  await advertisementWork.fill("Beim Aufbau unterstützen");
  await admin.getByRole("button", { name: "Entwurf speichern" }).click();
  await admin.getByRole("heading", { name: "Aufbauhilfe Stadtfest West", exact: true }).waitFor();
  await admin.getByLabel("Kanal für die Weitergabe").fill("Fiktiver Kanal West");
  await admin.getByRole("button", { name: "Freigabe prüfen", exact: true }).press("Enter");
  await admin.getByRole("heading", { name: "Anzeigenfassung freigeben?", exact: true }).waitFor();
  await admin.getByRole("button", { name: "Abbrechen", exact: true }).and(admin.locator(":focus")).waitFor();
  await admin.keyboard.press("Escape");
  await admin.getByRole("heading", { name: "Anzeigenentwurf", exact: true }).waitFor();
  await admin.getByLabel("Kanal für die Weitergabe").fill("Fiktiver Kanal West");
  await admin.getByRole("button", { name: "Freigabe prüfen", exact: true }).click();
  await admin.getByRole("button", { name: "Fassung freigeben", exact: true }).press("Enter");
  await admin.getByText(/Fiktiver Kanal West.*Letzte Freigabe/).waitFor();
  await admin.getByLabel("Externe Anzeigenreferenz").fill("Synthetische Anzeige 1");
  await admin.getByRole("button", { name: "Übermittlung vermerken", exact: true }).press("Enter");
  await admin.getByText(/Synthetische Anzeige 1.*Sichtprüfung offen/).click();
  const portalVisibility = admin.getByRole("button", { name: /^Sichtbarkeit bestätigen:/ });
  await portalVisibility.press("Enter");
  await admin.getByRole("heading", { name: "Sichtbarkeit bestätigen?", exact: true }).waitFor();
  await admin.getByRole("button", { name: "Abbrechen", exact: true }).and(admin.locator(":focus")).waitFor();
  await admin.keyboard.press("Escape");
  await portalVisibility.and(admin.locator(":focus")).waitFor();
  await admin.getByText(/Synthetische Anzeige 1.*Sichtprüfung offen/).waitFor();
  await portalVisibility.press("Enter");
  await admin.getByRole("button", { name: "Sichtbarkeit bestätigen", exact: true }).press("Enter");
  await admin.getByText(/Synthetische Anzeige 1.*Sichtbarkeit bestätigt/).waitFor();
  await admin.getByRole("link", { name: "Zur Schicht", exact: true }).click();
  await admin.locator("#shift-1:focus").waitFor();
  await staffMobile.goto(origin);
  const mobileMenu = staffMobile.getByText("Menü", { exact: true });
  assert.ok(((await mobileMenu.boundingBox())?.height ?? 0) >= 44);
  await mobileMenu.click();
  await staffMobile.getByRole("link", { name: "Schichten", exact: true }).click();
  await staffMobile.locator("#schichten").getByRole("link", { name: /^Schicht ansehen: / }).click();
  const entranceAnswer = "Tor 4\n" + "W".repeat(180);
  await staffMobile.getByLabel("An welchem Eingang wartest du?").fill(entranceAnswer);
  await staffMobile.getByRole("button", { name: "Interesse melden" }).click();
  await staffMobile.getByText("Interesse gemeldet", { exact: true }).waitFor();
  await staffMobile.locator("#bewerbungen").getByRole("link", { name: "Schicht ansehen", exact: true }).click();
  await staffMobile.getByRole("heading", { name: "Meine Antworten", exact: true }).waitFor();
  assert.equal(await staffMobile.locator(".shift-answers dd").textContent(), entranceAnswer);
  assert.equal(await staffMobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await admin.reload();
  await admin.locator("#shift-1").getByText(entranceAnswer, { exact: true }).waitFor();
  await admin.getByRole("button", { name: "Besetzung bestätigen" }).click();
  await admin.getByText("Eingeteilt", { exact: true }).waitFor();
  await admin.locator("#shift-1").getByRole("link", { name: /^Nachfolgetermin vorbereiten:/ }).press("Enter");
  await admin.getByLabel("Neuer Beginn", { exact: true }).fill(future + "T19:00");
  await admin.getByLabel("Neues Ende", { exact: true }).fill(future + "T21:00");
  await admin.getByRole("button", { name: "Nachfolgetermin prüfen" }).click();
  await admin.getByRole("heading", { name: "Nachfolgetermin anlegen?" }).waitFor();
  assert.equal(await admin.locator(":focus").textContent(), "Abbrechen");
  await admin.getByText("1 von 1 Plätzen · 0 anonymisiert", { exact: false }).waitFor();
  await show(admin, "nachfolgetermin-pruefen");
  await admin.keyboard.press("Escape");
  await admin.locator("#shift-1").getByText("Eingeteilt", { exact: true }).waitFor();
  await admin.getByRole('link', { name:'Zum Einsatz', exact:true }).click();
  await staff.goto(origin);
  await staff.getByText("Treffpunkt Tor 4", { exact: true }).waitFor();
  assert.match(await staff.locator(".overview").innerText(), /80,00\s€/);
  await admin.getByText("Schicht hinzufügen", { exact: true }).click();
  await admin.getByLabel("Schichtname").fill("Abbau");
  await admin.getByLabel("Beginn", { exact: true }).fill(future + "T18:00");
  await admin.getByLabel("Ende", { exact: true }).fill(future + "T20:00");
  await admin.getByLabel("Vergütung pro Person in Euro").fill("45");
  await admin.getByRole("button", { name: "Schichtentwurf speichern" }).click();
  await admin.getByLabel("Veröffentlichen für").selectOption("invite");
  await admin.getByRole("button", { name: "Veröffentlichung prüfen" }).click();
  await admin.getByText("Die Schicht wird erst für einzeln eingeladene Personen sichtbar.").waitFor();
  await admin.getByRole("button", { name: "Schicht veröffentlichen" }).click();
  await admin.getByRole("button", { name: "Poolmitglied einladen" }).waitFor();
  await checkFreePlaces(admin);
  await checkMobilePlanning(browser, planning, origin, show, engine);
  await database.pool.query("UPDATE people SET name=$1 WHERE email=$2", ["Mira Nörd", "mira@example.test"]);
  await admin.reload();
  const inviteButton = admin.getByRole("button", { name: "Poolmitglied einladen" });
  await inviteButton.click();
  const inviteDialog = admin.getByRole("dialog", { name: "Poolmitglied einladen" });
  await inviteDialog.waitFor();
  const inviteSearch = inviteDialog.getByRole("searchbox", { name: "Name oder E-Mail-Adresse" });
  assert.equal(await inviteSearch.evaluate(field => field === document.activeElement), true);
  await inviteSearch.fill("Kein Treffer");
  await inviteDialog.getByText("Keine passenden Poolmitglieder.").waitFor();
  await inviteSearch.press("Enter");
  assert.equal(await inviteDialog.getByRole("combobox").inputValue(), "");
  await admin.keyboard.press("Escape");
  await inviteButton.and(admin.locator(":focus")).waitFor();
  await inviteButton.click();
  assert.equal(await inviteSearch.inputValue(), "");
  await inviteSearch.fill("NO\u0308RD");
  await inviteDialog.getByRole("combobox").selectOption({ label: "Mira Nörd · mira@example.test" });
  await inviteDialog.getByRole("button", { name: "Einladung im Portal bereitstellen" }).click();
  await admin.getByRole("list", { name: "Eingeladen:" }).getByRole("listitem").filter({ hasText: /^Mira Nörd Keine Rückmeldung$/ }).waitFor();
  await database.pool.query("UPDATE people SET name=$1 WHERE email=$2", ["Mira Nord", "mira@example.test"]);
  await admin.getByText("Alle einladbaren Poolmitglieder sind bereits eingeladen.", { exact: true }).waitFor();
  assert.equal(await inviteButton.count(), 0);
  await staff.reload();
  await staff.getByRole("heading", { name: "Stadtfest West · Abbau" }).waitFor();
  await show(staff, "personal-hell");
  await show(staff, "readme-personal-hell", false);
  await staff.emulateMedia({ colorScheme: "dark" });
  await show(staff, "personal-dunkel");
  await show(staff, "readme-personal-dunkel", false);
  await staffMobile.goto(origin);
  assert.ok(await staffMobile.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
  if (engine === "chromium") {
    for (const expected of ["Zum Inhalt", "Crew.", "Menü"]) {
      await staffMobile.keyboard.press("Tab");
      assert.equal(await staffMobile.evaluate(() => document.activeElement?.textContent?.trim()), expected);
    }
  }
  await staffMobile.locator("h1").click();
  await show(staffMobile, "personal-handy-dunkel");
  await staffMobile.emulateMedia({ colorScheme: "light" });
  await show(staffMobile, "personal-handy-hell");
  await checkMobileNavigation(staffMobile, show);
  await checkFilteredMobileNavigation(staffMobile, future, "Musterhalle");
  await staffMobile.setViewportSize({ width: 360, height: 800 });
  const estimate = staffMobile.locator(".overview strong").nth(1);
  const amountFits = await estimate.evaluate(element => {
    const actualAmount = element.textContent;
    element.textContent = "10.000,00 €";
    const bounds = document.createRange();
    bounds.selectNodeContents(element);
    const fits = bounds.getBoundingClientRect().width <= element.clientWidth;
    element.textContent = actualAmount;
    return fits;
  });
  assert.equal(amountFits, true);
  await show(admin, "dispo-hell");
  await admin.emulateMedia({ colorScheme: "dark" });
  await show(admin, "dispo-dunkel");

  const { rows: [assignment] } = await database.pool.query<{ starts: string }>("SELECT starts FROM shifts WHERE id=1");
  await staffMobile.goto(origin + "/#einteilungen");
  const calendarLink = staffMobile.locator("#einteilungen").getByRole("link", { name: /^Kalenderdatei herunterladen: / });
  const [calendarDownload] = await Promise.all([staffMobile.waitForEvent("download"), calendarLink.tap()]);
  assert.equal(calendarDownload.suggestedFilename(), "crew-schicht-1.ics");
  const calendarFile = await calendarDownload.path();
  assert.ok(calendarFile);
  const calendar = await Bun.file(calendarFile).text();
  assert.match(calendar, /BEGIN:VEVENT\r\nUID:/);
  assert.doesNotMatch(calendar, /Treffpunkt|@example\.test/);
  await calendarDownload.delete();
  const assignedLink = staffMobile.locator("#einteilungen").getByRole("link", { name: "Schicht ansehen", exact: true });
  await assignedLink.tap();
  await staffMobile.waitForURL(origin + "/schichten/1");
  await staffMobile.getByRole("heading", { name: "Meine Antworten" }).waitFor();
  await database.pool.query("UPDATE shifts SET starts=$1 WHERE id=1", [new Date(Date.now() - 60000).toISOString()]);
  try {
    const running = await staffMobile.reload();
    assert.equal(running?.status(), 200);
    await staffMobile.getByText("Läuft", { exact: true }).waitFor();
    await staffMobile.getByRole("heading", { name: "Treffpunkt und Hinweise" }).waitFor();
    assert.equal(await staffMobile.locator('form[action="/interesse"], form[action="/absagen"]').count(), 0);
    await show(staffMobile, "laufende-schicht", false);
  } finally {
    await database.pool.query("UPDATE shifts SET starts=$1 WHERE id=1", [assignment.starts]);
    await staffMobile.goto(origin);
  }

  await staff.locator("#schichten").getByRole("link", { name: /^Schicht ansehen: / }).click();
  await staff.getByRole("button", { name: "Interesse melden" }).click();
  await staff.getByText("Interesse gemeldet", { exact: true }).waitFor();
  await admin.reload();
  const secondShift = admin.locator("#shift-2");
  await secondShift.getByRole("button", { name: "Besetzung bestätigen" }).click();
  await secondShift.getByRole("list", { name: "Eingeladen:" }).getByText("Eingeteilt", { exact: true }).waitFor();
  await staff.reload();
  assert.match(await staff.locator(".overview").innerText(), /125,00\s€/);
  await admin.getByText("Einsatzangaben korrigieren", { exact: true }).click();
  assert.equal(await admin.getByLabel("Korrigierter Einsatzname").inputValue(), "Stadtfest West");
  await admin.getByText("Die Änderung betrifft diese Schichten", { exact: true }).waitFor();
  await admin.getByText(/^Aufbau ·/).waitFor();
  await show(admin, "einsatzkorrektur-dunkel");
  await admin.getByLabel("Korrigierter Ort").fill("Andere Musterhalle");
  await admin.getByRole("button", { name: "Angaben aktualisieren" }).click();
  await secondShift.getByText(/Andere Musterhalle/).waitFor();
  const releaseButton = secondShift.getByRole("button", { name: /^Platz freigeben: / });
  await releaseButton.click();
  const release = admin.getByRole("dialog", { name: "Platz freigeben?" });
  assert.equal(await release.getByRole("button", { name: "Abbrechen" }).evaluate(field => field === document.activeElement), true);
  await admin.keyboard.press("Escape");
  await releaseButton.and(admin.locator(":focus")).waitFor();
  await releaseButton.click();
  await show(admin, "platzfreigabe-dunkel", false);
  await admin.emulateMedia({ colorScheme: "light" });
  await show(admin, "platzfreigabe-hell", false);
  await admin.setViewportSize({ width: 390, height: 844 });
  await show(admin, "platzfreigabe-handy", false);
  await admin.emulateMedia({ colorScheme: "dark" });
  await show(admin, "platzfreigabe-handy-dunkel", false);
  await admin.keyboard.press("Escape");
  await releaseButton.and(admin.locator(":focus")).waitFor();
  await admin.keyboard.press("Enter");
  await release.getByRole("button", { name: "Platzfreigabe bestätigen" }).click();
  await secondShift.getByRole("list", { name: "Eingeladen:" }).getByText("Durch die Dispo freigegeben", { exact: true }).waitFor();
  const decisions = secondShift.locator("summary").filter({ hasText: /^Besetzungsentscheidungen$/ });
  await decisions.press("Enter");
  const decisionList = decisions.locator("..");
  await decisionList.getByText("Platz freigegeben", { exact: true }).waitFor();
  assert.deepEqual(await decisionList.locator("ol > li > strong").allTextContents(), ["Einteilung bestätigt", "Platz freigegeben"]);
  await show(admin, "besetzungsentscheidungen-handy-dunkel", false);
  await decisions.press("Enter");
  await staff.reload();
  assert.match(await staff.locator(".overview").innerText(), /80,00\s€/);
  await staff.getByText("Durch die Dispo freigegeben", { exact: true }).waitFor();
  await secondShift.getByRole("button", { name: /^Schicht zurücknehmen:/ }).click();
  const adminCancellation = admin.getByRole("dialog", { name: "Schicht zurücknehmen?" });
  await adminCancellation.getByText(/Stadtfest West · Abbau/).waitFor();
  await adminCancellation.getByText("0 von 1 Plätzen besetzt",{ exact: true }).waitFor();
  await adminCancellation.getByRole("button", { name: "Rücknahme bestätigen" }).click();
  await secondShift.getByText("Schicht zurückgenommen", { exact: true }).waitFor();
  await staff.reload();
  await staff.getByText("Schicht zurückgenommen", { exact: true }).waitFor();
  await admin.setViewportSize({ width: 1280, height: 900 });
  const { rows: [fallbackFixture] } = await database.pool.query<{ shift: number }>(`WITH extra_shift AS (
    INSERT INTO shifts(event,title,starts,ends,slots,cents,requirements,questions,visibility)
    SELECT event,'Zusatzschicht für die Absageprobe',starts,ends,1,6000,'[]','[]','pool' FROM shifts WHERE id=1 RETURNING id
  ) INSERT INTO responses(shift,person,status,answers)
    SELECT extra_shift.id,original.person,'assigned','[]'
    FROM extra_shift JOIN responses original ON original.shift=1 AND original.status='assigned'
    JOIN people person ON person.id=original.person AND person.email='mira@example.test'
    RETURNING shift`);
  assert.ok(fallbackFixture);
  const fallbackShift = fallbackFixture.shift;
  const noScriptStaff = await browser.newContext({
    javaScriptEnabled: false, viewport: { width: 360, height: 900 }, hasTouch: true, storageState: await mobile.storageState(),
  });
  try {
    const personal = await noScriptStaff.newPage();
    await personal.goto(origin);
    const openCancellation = personal.getByRole("button", { name: new RegExp(`^Einsatz absagen:.*Schicht #${fallbackShift}$`) });
    await openCancellation.tap();
    await personal.waitForURL(url => url.pathname === `/schichten/${fallbackShift}/absage`);
    await personal.getByRole("heading", { name: "Einsatz absagen?" }).waitFor();
    await personal.getByRole("button", { name: "Abbrechen" }).tap();
    await personal.waitForURL(url => url.pathname === "/" && url.hash === "#einteilungen");
    assert.match(await personal.locator(".overview").innerText(), /140,00\s€/);
    await openCancellation.tap();
    await personal.getByRole("button", { name: "Absage bestätigen" }).tap();
    await personal.getByText("Zurückgezogen", { exact: true }).waitFor();
    assert.match(await personal.locator(".overview").innerText(), /80,00\s€/);
    await personal.getByRole("button", { name: /^Einsatz absagen:.*Schicht #1$/ }).waitFor();
  } finally {
    try { await noScriptStaff.close(); } finally {
      await writeTransaction(database.pool, async db => {
        await db.query("DELETE FROM responses WHERE shift=$1", [fallbackShift]);
        await db.query("DELETE FROM shifts WHERE id=$1", [fallbackShift]);
      });
    }
  }
  await staffMobile.reload();
  const cancelButton = staffMobile.getByRole("button", { name: /^Einsatz absagen:.*Schicht #1$/ });
  assert.ok(((await cancelButton.boundingBox())?.height ?? 0) >= 44);
  await cancelButton.tap();
  const cancelDialog = staffMobile.getByRole("dialog", { name: "Einsatz absagen?" });
  await cancelDialog.getByText(/bis .*Zeitzone: .*Schicht #1/, { exact: false }).waitFor();
  await cancelDialog.getByText("Dein Platz wird wieder frei.", { exact: false }).waitFor();
  const keepShift = cancelDialog.getByRole("button", { name: "Abbrechen" });
  assert.equal(await keepShift.evaluate(field => document.activeElement === field), true);
  await staffMobile.keyboard.press("Escape");
  await cancelButton.and(staffMobile.locator(":focus")).waitFor();
  assert.match(await staffMobile.locator(".overview").innerText(), /80,00\s€/);
  await cancelButton.tap();
  await staffMobile.keyboard.press("Tab");
  const confirmCancellation = cancelDialog.getByRole("button", { name: "Absage bestätigen" });
  assert.equal(await confirmCancellation.evaluate(field => document.activeElement === field), true);
  await show(staffMobile, "absage-handy-hell", false);
  await confirmCancellation.tap();
  await staffMobile.getByText("Zurückgezogen", { exact: true }).waitFor();
  assert.match(await staffMobile.locator(".overview").innerText(), /0,00\s€/);
  await admin.getByRole('link',{ name:'Zum Einsatz',exact:true }).click();
  await admin.locator("#person-2 > details > summary").click();
  const suspend = admin.getByRole("button", { name: "Zugang sperren", exact: true });
  await suspend.click();
  const suspendDialog = admin.getByRole("dialog", { name: "Zugang sperren?" });
  assert.equal(await suspendDialog.getByRole("button", { name: "Abbrechen" })
    .evaluate(field => document.activeElement === field), true);
  await admin.keyboard.press("Escape");
  await suspend.and(admin.locator(":focus")).waitFor();
  await suspend.click();
  await show(admin, "kontosperre-dunkel", false);
  await admin.emulateMedia({ colorScheme: "light" });
  await show(admin, "kontosperre-hell", false);
  await admin.setViewportSize({ width: 390, height: 844 });
  await show(admin, "kontosperre-handy", false);
  await suspendDialog.getByRole("button", { name: "Sperre bestätigen" }).click();
  await admin.getByText("Zugang gesperrt", { exact: true }).waitFor();
  await staff.goto(origin);
  await staff.getByRole("heading", { name: "Bei Crew anmelden" }).waitFor();
  await admin.locator("#person-2 > details > summary").click();
  await admin.getByRole("button", { name: "Zugang wieder freigeben" }).click();
  await admin.getByRole("dialog", { name: "Zugang wieder freigeben?" })
    .getByRole("button", { name: "Zugang freigeben" }).click();
  await staff.getByLabel("E-Mail-Adresse").fill("mira@example.test");
  await staff.getByLabel("Passwort").fill(password);
  await staff.getByRole("button", { name: "Anmelden", exact: true }).click();
  await staff.getByRole("heading", { name: "Hallo, Mira Nord" }).waitFor();

  const profile = admin.locator("#person-2");
  const profileToggle = profile.locator(":scope > details > summary");
  async function openDetails(summary: Locator) {
    const details = summary.locator("..");
    if (await details.getAttribute("open") === null) await summary.press("Enter");
    await details.and(admin.locator("details[open]")).waitFor();
  }
  await staff.getByLabel("Bezeichnung", { exact: true }).fill("Funkeinweisung");
  await staff.getByRole("button", { name: "Qualifikation einreichen" }).click();
  await staff.getByText("funkeinweisung", { exact: true }).waitFor();
  await admin.reload();
  await openDetails(profileToggle);
  const radioProof = profile.locator("li").filter({ has: admin.getByText("funkeinweisung", { exact: true }) });
  await radioProof.getByRole("button", { name: "Als geprüft markieren" }).press("Enter");
  const revoke = radioProof.getByRole("button", { name: "Prüfung zurücknehmen" });
  await radioProof.getByText("Geprüft", { exact: true }).waitFor({ state: "attached" });
  await openDetails(profileToggle);
  await admin.setViewportSize({ width: 390, height: 844 });
  await revoke.press("Enter");
  const revokeDialog = admin.getByRole("dialog", { name: "Prüfung zurücknehmen?" });
  await revokeDialog.waitFor();
  await show(admin, "nachweispruefung-ruecknahme-handy", false);
  await admin.keyboard.press("Escape");
  await revoke.and(admin.locator(":focus")).waitFor();
  await admin.keyboard.press("Enter");
  await revokeDialog.getByRole("button", { name: "Rücknahme bestätigen" }).press("Enter");
  await radioProof.getByText("Prüfung offen", { exact: true }).waitFor({ state: "attached" });

  const requestToggle = profile.locator("summary").filter({ hasText: /^Nachweis anfordern$/ });
  await openDetails(profileToggle);
  await radioProof.getByText("Prüfung offen", { exact: true }).waitFor();
  await openDetails(requestToggle);
  await profile.getByLabel("Bezeichnung (wie im Personalnachweis)").fill("Heben und Tragen");
  await profile.getByLabel("Anforderung für das Personalportal").fill("Bitte reiche den aktuellen Nachweis ein.");
  const requiredPdf = profile.getByRole("checkbox", { name: "PDF erforderlich" });
  await requiredPdf.press("Space");
  assert.equal(await requiredPdf.isChecked(), true);
  await admin.setViewportSize({ width: 390, height: 844 });
  await show(admin, "nachforderung-dispo-handy");
  await profile.getByRole("button", { name: "Nachweis anfordern", exact: true }).press("Enter");
  await profile.getByText("Nachweis angefordert", { exact: true }).waitFor({ state: "attached" });
  await openDetails(profileToggle);
  await openDetails(requestToggle);
  await profile.getByLabel("Bezeichnung (wie im Personalnachweis)").fill("Heben und Tragen");
  await profile.getByLabel("Anforderung für das Personalportal").fill("Doppelter Auftrag");
  await profile.getByRole("button", { name: "Nachweis anfordern", exact: true }).press("Enter");
  await profile.getByRole("alert").getByText("Für diesen Nachweis läuft bereits eine Nachforderung.").waitFor();
  assert.equal(await profile.getByLabel("Anforderung für das Personalportal").inputValue(), "Doppelter Auftrag");
  await staff.reload();
  await staff.getByText("Nachweis angefordert", { exact: true }).waitFor();
  await staff.setViewportSize({ width: 390, height: 844 });
  await staff.emulateMedia({ colorScheme: "light" });
  await show(staff, "nachforderung-personal-handy-hell");
  await staff.emulateMedia({ colorScheme: "dark" });
  await show(staff, "nachforderung-personal-handy-dunkel");
  await staff.getByRole("link", { name: "1 offene Nachweisaufgabe", exact: true }).press("Enter");
  await staff.locator("#aufgaben:focus").waitFor();
  await staff.keyboard.press("Tab");
  await staff.getByRole("link", { name: "Bezeichnung übernehmen: heben und tragen", exact: true })
    .and(staff.locator(":focus")).waitFor();
  await staff.keyboard.press("Enter");
  await staff.getByText("Für diese Nachforderung ist eine neue PDF bis 2 MB erforderlich.", { exact: true }).waitFor();
  await staff.getByRole("button", { name: "Qualifikation einreichen", exact: true }).press("Enter");
  await staff.getByText("Reiche für diese Nachforderung eine neue PDF ein.", { exact: true }).waitFor();
  await staff.getByRole("button", { name: "Nachweis als PDF Datei wählen" }).and(staff.locator(":focus")).waitFor();
  await staff.goto(origin);

  const availability = staff.getByLabel("Typische Verfügbarkeit oder Hinweis");
  const originalAvailability = await availability.inputValue();
  const advertisementBrowser = engine === "chromium" ? await chromium.launch({
    channel: process.env.CREW_BROWSER_CHANNEL ?? "chromium", headless: true, ignoreDefaultArgs: ["--disable-back-forward-cache"],
  }) : browser;
  try { await checkPublicAdvertisement(advertisementBrowser, database.pool, origin, password, show, engine); }
  finally { if (advertisementBrowser !== browser) await advertisementBrowser.close(); }
  const shiftPath = await staff.locator('a[href^="/schichten/"]').first().getAttribute("href");
  assert.ok(shiftPath);
  const writer = await desktop.newPage();
  await writer.goto(origin);
  await writer.getByLabel("Typische Verfügbarkeit oder Hinweis").fill("Darf offline nicht gespeichert werden");
  await checkHistoryWithoutScripts(browser, planning, origin, database.pool);
  await checkPersonalHistoryWithoutScripts(browser, desktop, origin, database.pool);
  await stopTestServer(runningApp);
  // Keep the origin owned while the browser exercises a real connection failure.
  const offlinePort = Bun.listen({
    hostname: "127.0.0.1", port,
    socket: { open(socket) { socket.terminate(); }, data() {} },
  });
  try { await checkDisconnection(staff, writer, origin, shiftPath, show); } finally { offlinePort.stop(true); }
  await startBrowserServer(port, "paused");
  await staff.getByRole("link", { name: "Diese Seite erneut öffnen" }).click();
  await staff.waitForURL(origin + shiftPath);
  await staff.getByRole("link", { name: "Alle offenen Schichten" }).waitFor();
  await staff.goto(origin);
  await staff.getByRole("heading", { name: "Hallo, Mira Nord" }).waitFor();
  assert.equal(await availability.inputValue(), originalAvailability);
  const pausedPortal = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: "light", locale: "de-DE" });
  await pausedPortal.goto(origin + "/registrieren");
  await pausedPortal.getByText("Die Selbstregistrierung ist derzeit pausiert.", { exact: true }).waitFor();
  assert.equal(await pausedPortal.getByRole("link", { name: "Registrieren", exact: true }).count(), 0);
  await show(pausedPortal, "registrierung-pausiert-hell", false);
  await pausedPortal.emulateMedia({ colorScheme: "dark" });
  await show(pausedPortal, "registrierung-pausiert-dunkel", false);
  await pausedPortal.setViewportSize({ width: 390, height: 844 });
  await show(pausedPortal, "registrierung-pausiert-handy", false);
  await pausedPortal.getByLabel("E-Mail-Adresse").fill("mira@example.test");
  await pausedPortal.getByLabel("Passwort").fill(password);
  await pausedPortal.getByRole("button", { name: "Anmelden", exact: true }).click();
  await pausedPortal.getByRole("heading", { name: "Hallo, Mira Nord" }).waitFor();
  await pausedPortal.close();
  console.log("Browser: Kernablauf, PDF, schmale Dispo, PWA, Verbindungsabbruch und pausierte Registrierung geprüft.");
} finally {
  try { await browser?.close(); } finally {
    try { await stopTestServer(runningApp); } finally { await database.close(); }
  }
}
