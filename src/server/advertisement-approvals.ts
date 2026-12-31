import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { advertisementDraft, advertisementDraftQuery, type AdvertisementShift } from './advertisement-drafts';
import type { PortalRecord } from './advertisement-portals';
import type { PublicAdvertisementEntry } from './public-advertisements';
import { first, type Query } from './db';
import { field } from './forms';
import { FormFieldError, requireInput } from './inputs';

type DraftEntry = NonNullable<Awaited<ReturnType<typeof advertisementDraft>>>;

export function advertisementSnapshot(entry: DraftEntry, timezone: string) {
  const { draft, starts, ends, available } = entry;
  if (!draft) return undefined;
  const { title, work, requirements, location, compensation } = draft;
  return { title, work, requirements, location, compensation, starts, ends, available, timezone };
}

export type AdvertisementSnapshot = NonNullable<ReturnType<typeof advertisementSnapshot>>;

interface AdvertisementApproval {
  attempt: string;
  channel: string;
  channel_key: string;
  snapshot: AdvertisementSnapshot;
  snapshot_hash: string;
  approved_at: string;
}

const changedApproval = 'Die Anzeigenfassung hat sich inzwischen geändert. Prüfe die aktuelle Fassung erneut.';

function snapshotHash(snapshot: AdvertisementSnapshot) {
  return createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
}

function sourceStamp(entry: DraftEntry, snapshot: AdvertisementSnapshot) {
  return `${entry.draft?.revision}.${snapshotHash(snapshot)}`;
}

function approvalSignature(secret: string, context: string, shift: number, channel: string, attempt: string, source: string) {
  return createHmac('sha256', secret).update(JSON.stringify(['crew:advertisement-approval', context, shift, channel, attempt, source]))
    .digest();
}

function approvalChannel(form: FormData) {
  const channel = field(form, 'channel', 100);
  if (/[\p{Cc}\p{Cf}]/u.test(channel)) throw new FormFieldError('Gib den Kanal in einer Zeile ohne Steuerzeichen ein.', 'channel');
  const normalized = channel.normalize('NFKC').replace(/\s+/gu, ' ').trim();
  if (!normalized || normalized.length > 100) throw new FormFieldError('Gib einen Kanal mit höchstens 100 Zeichen ein.', 'channel');
  return normalized;
}

async function approvableSnapshot(db: Query, shift: number, timezone: string) {
  const entry = await advertisementDraft(db, shift);
  requireInput(entry?.eligible, 'Diese Schicht ist derzeit für eine Anzeige ungeeignet.');
  const snapshot = advertisementSnapshot(entry, timezone);
  requireInput(snapshot, 'Speichere zuerst einen Anzeigenentwurf.');
  return { snapshot, source: sourceStamp(entry, snapshot) };
}

export async function reviewAdvertisementApproval(db: Query, shift: number, timezone: string, context: string,
  secret: string, form: FormData) {
  const channel = approvalChannel(form);
  const { snapshot, source } = await approvableSnapshot(db, shift, timezone);
  const attempt = randomUUID();
  const signature = approvalSignature(secret, context, shift, channel, attempt, source).toString('hex');
  return { channel, snapshot, proof: `${attempt}.${source}.${signature}` };
}

export async function saveAdvertisementApproval(db: Query, shift: number, timezone: string, context: string,
  secret: string, form: FormData) {
  const channel = approvalChannel(form);
  const value = form.get('approvalProof');
  const proof = typeof value === 'string'
    ? /^([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\.(\d{1,10}\.[a-f0-9]{64})\.([a-f0-9]{64})$/.exec(value)
    : null;
  requireInput(proof, changedApproval);
  const [, attempt, source, signature] = proof;
  requireInput(timingSafeEqual(approvalSignature(secret, context, shift, channel, attempt, source), Buffer.from(signature, 'hex')),
    changedApproval);
  await db.query('SELECT id FROM shifts WHERE id=$1 FOR UPDATE', [shift]);
  if (await first(db, 'SELECT 1 FROM advertisement_approvals WHERE attempt=$1', [attempt])) return;
  const current = await approvableSnapshot(db, shift, timezone);
  requireInput(source === current.source, changedApproval);
  const channelKey = channel.toLocaleLowerCase('de-DE');
  const saved = await db.query(`INSERT INTO advertisement_approvals (attempt,shift,channel,channel_key,snapshot,snapshot_hash)
    SELECT $1,id,$3,$4,$5,$6 FROM shifts WHERE id=$2 AND cancelled_at IS NULL AND starts::timestamptz > clock_timestamp()
    ON CONFLICT (attempt) DO NOTHING`,
  [attempt, shift, channel, channelKey, JSON.stringify(current.snapshot), snapshotHash(current.snapshot)]);
  requireInput(saved.rowCount === 1, 'Diese Schicht ist derzeit für eine Anzeige ungeeignet.');
}

function approvalHistory(history: AdvertisementApproval[], entry: DraftEntry, timezone: string) {
  const current = advertisementSnapshot(entry, timezone);
  const hash = current && snapshotHash(current);
  const seen = new Set<string>();
  return history.map(approval => {
    const latest = !seen.has(approval.channel_key);
    seen.add(approval.channel_key);
    return { ...approval, latest, changed: approval.snapshot_hash !== hash, eligible: entry.eligible };
  });
}

export async function advertisementState(db: Query, shift: number, timezone: string) {
  const result = await first<AdvertisementShift & {
    approvals: AdvertisementApproval[]; portals: PortalRecord[]; publicLinks: PublicAdvertisementEntry[];
  }>(db, `
    SELECT entry.*,coalesce((
      SELECT json_agg(approval ORDER BY approval.id DESC) FROM (
        SELECT id,attempt,channel,channel_key,snapshot,snapshot_hash,approved_at FROM advertisement_approvals WHERE shift=$1
      ) approval
    ),'[]'::json) AS approvals,coalesce((
      SELECT json_agg(portal ORDER BY portal.id DESC) FROM (
        SELECT p.*,a.channel,a.snapshot FROM advertisement_portals p
        JOIN advertisement_approvals a ON a.attempt=p.approval WHERE p.shift=$1
      ) portal
    ),'[]'::json) AS portals,coalesce((
      SELECT json_agg(link ORDER BY link.id DESC) FROM (
        SELECT id,reference,channel_key,approval,closure,closed_at IS NULL AND expires_at>clock_timestamp() AS active
        FROM public_advertisements WHERE shift=$1
      ) link
    ),'[]'::json) AS "publicLinks" FROM (${advertisementDraftQuery}) entry`, [shift]);
  if (!result) return undefined;
  const { approvals, portals, publicLinks, draft, ...shiftState } = result;
  const entry = { ...shiftState, draft: draft ?? undefined };
  return { entry, history: approvalHistory(approvals, entry, timezone), portals, publicLinks };
}
