import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { localCalendarDate } from "../src/server/calendar";
import type { Qualification } from "../src/server/qualifications";
import { Qualifications } from "../src/views/ui";

test("Ablaufdatum und Prüfstatus bleiben an der lokalen Tagesgrenze getrennt", () => {
  const instant = new Date("2030-01-02T23:30:00Z");
  assert.equal(localCalendarDate(instant, "UTC"), "2030-01-02");
  const today = localCalendarDate(instant, "Europe/Berlin");
  assert.equal(today, "2030-01-03");

  const entry = (id: number, name: string, valid_until: string, verified: number): Qualification =>
    ({ id, name, valid_until, verified, person: 1, revision: 1, has_evidence: id === 1 });
  const entries = [
    entry(1, "Erste Hilfe", "2030-01-02", 1),
    entry(2, "Bühnenaufbau", "2030-01-02", 0),
    entry(3, "Hygiene", "2030-01-03", 1),
    entry(4, "Funk", "", 0),
  ];
  for (const admin of [false, true]) {
    const markup = renderToStaticMarkup(createElement(Qualifications, { entries, today, reviewContext: admin ? 'synthetic-context' : undefined }));
    const items = [...markup.matchAll(/<li\b[^>]*>(.*?)<\/li>/gs)].map(match => match[1]);
    assert.match(items[0], /Geprüft<\/span> · Gültig bis 2030-01-02[^]*Abgelaufen/);
    assert.ok(items[0].includes(admin ? 'href="/nachweis/1/pruefung/1"' : 'href="/nachweis/1"'));
    assert.match(items[1], /Prüfung offen<\/span> · Gültig bis 2030-01-02[^]*Abgelaufen/);
    assert.match(items[2], /Geprüft<\/span> · Gültig bis 2030-01-03/);
    assert.doesNotMatch(items[2], /Abgelaufen/);
    assert.match(items[3], /Prüfung offen<\/span> · Kein Ablaufdatum angegeben/);
    assert.doesNotMatch(items[3], /Abgelaufen/);
    assert.equal(markup.includes('action="/dispo/nachweis"'), admin);
  }
});
