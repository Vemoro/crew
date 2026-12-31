import assert from "node:assert/strict";
import { compose, sql } from "./restore-compose";

const openReference = "10000000-0000-4000-8000-000000000001";
const closedReference = "10000000-0000-4000-8000-000000000002";
const newerReference = "10000000-0000-4000-8000-000000000003";
const snapshot = {
  title: "Synthetische Anzeige zum Stadtfest", work: "Synthetische Hilfe beim Aufbau", requirements: "Fiktiver Nachweis",
  location: "Musterstadt", compensation: "80 EUR pro Schicht", starts: "2099-01-01T10:00:00.000Z",
  ends: "2099-01-01T14:00:00.000Z", available: 1, timezone: "Europe/Berlin",
};
const closeOpen = "UPDATE public_advertisements SET closed_at=clock_timestamp(), closure='withdrawn' WHERE closed_at IS NULL";

type Closure = { reference: string; closure: string | null; closed_at: string | null };

function closures(project: string): Closure[] {
  return JSON.parse(sql(project, `SELECT json_agg(json_build_object('reference',reference,'closure',closure,'closed_at',closed_at)
    ORDER BY reference) FROM public_advertisements;`, "-At"));
}

async function verifyAdvertisement(base: string, reference: string, expected: 200 | 410 | 404) {
  const response = await fetch(`${base}/anzeigen/${reference}`, { redirect: "manual" });
  assert.equal(response.status, expected, reference);
  const content = await response.text();
  if (expected === 410) assert.match(content, /Anzeige geschlossen/);
  if (expected === 404) assert.match(content, /Anzeige nicht verfügbar/);
  const { title, work, requirements, location, compensation } = snapshot;
  for (const value of [title, work, requirements, location, compensation]) {
    assert.equal(content.includes(value), expected === 200, reference);
  }
}

export async function seedAdvertisements(project: string, base: string) {
  const content = JSON.stringify(snapshot);
  sql(project, `
    INSERT INTO advertisement_approvals (attempt,shift,channel,channel_key,snapshot,snapshot_hash) VALUES
      ('20000000-0000-4000-8000-000000000001',1,'Fiktiver Kanal West','fiktiver kanal west','${content}','synthetic-west'),
      ('20000000-0000-4000-8000-000000000002',1,'Fiktiver Kanal Nord','fiktiver kanal nord','${content}','synthetic-nord');
    INSERT INTO public_advertisements (reference,shift,channel_key,approval,expires_at,closed_at,closure) VALUES
      ('${openReference}',1,'fiktiver kanal west','20000000-0000-4000-8000-000000000001',
        '${snapshot.starts}',NULL,NULL),
      ('${closedReference}',1,'fiktiver kanal nord','20000000-0000-4000-8000-000000000002',
        '${snapshot.starts}','2090-01-01T10:00:00.000Z','replaced');
  `);
  await verifyAdvertisement(base, openReference, 200);
  await verifyAdvertisement(base, closedReference, 410);
  return closures(project);
}

export async function updateSourceAdvertisements(project: string, base: string) {
  sql(project, closeOpen);
  await verifyAdvertisement(base, openReference, 410);
  sql(project, `INSERT INTO public_advertisements (reference,shift,channel_key,approval,expires_at)
    SELECT '${newerReference}',shift,channel_key,approval,expires_at
    FROM public_advertisements WHERE reference='${openReference}'`);
  await verifyAdvertisement(base, newerReference, 200);
  return closures(project);
}

export function closeRestoredAdvertisements(project: string, backedUp: Closure[]) {
  compose(project, ["run", "--rm", "-T", "--no-deps", "crew", "bun", "run", "migrate"]);
  assert.deepEqual(closures(project), backedUp);
  sql(project, closeOpen);
  const closed = closures(project);
  assert.equal(closed.length, 2);
  assert.equal(closed[0].reference, openReference);
  assert.equal(closed[0].closure, "withdrawn");
  assert.ok(closed[0].closed_at);
  assert.deepEqual(closed[1], backedUp[1]);
  sql(project, closeOpen);
  assert.deepEqual(closures(project), closed);
}

export async function verifyRestoredAdvertisements(base: string) {
  await verifyAdvertisement(base, openReference, 410);
  await verifyAdvertisement(base, closedReference, 410);
  await verifyAdvertisement(base, newerReference, 404);
}

export async function verifyAdvertisementComparison(base: string, source: string, sourceBase: string, expectedSource: Closure[]) {
  await verifyAdvertisement(base, openReference, 200);
  await verifyAdvertisement(base, closedReference, 410);
  assert.deepEqual(closures(source), expectedSource);
  await verifyAdvertisement(sourceBase, newerReference, 200);
}
