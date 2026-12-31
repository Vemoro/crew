import { randomUUID } from 'node:crypto';
import type { AdvertisementSnapshot } from './advertisement-approvals';
import { first, type Query } from './db';
import { requireInput } from './inputs';

type AutomaticClosure = 'filled' | 'cancelled';
type Closure = AutomaticClosure | 'withdrawn' | 'replaced';
type Candidate = {
  attempt: string;
  channel_key: string;
  snapshot: AdvertisementSnapshot;
  latest: boolean;
  changed: boolean;
  eligible: boolean;
};

export interface PublicAdvertisementEntry {
  id: number;
  reference: string;
  channel_key: string;
  approval: string;
  closure: Closure | null;
  active: boolean;
}

const changed = 'Der öffentliche Crew-Link hat sich geändert. Prüfe den aktuellen Stand.';
const uuid = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';

export function publicAdvertisementReference(path: string) {
  return new RegExp(`^/anzeigen/(${uuid})$`).exec(path)?.[1];
}

export function publicAdvertisementPath(reference: string) {
  return `/anzeigen/${reference}`;
}

export function closePublicAdvertisements(db: Query, shift: number, closure: AutomaticClosure) {
  return db.query(`UPDATE public_advertisements SET closed_at=clock_timestamp(),closure=$2
    WHERE shift=$1 AND closed_at IS NULL`, [shift, closure]);
}

export function updatePublicAdvertisementLimits(db: Query, shift: number) {
  return db.query(`WITH current_shift AS (
    SELECT starts::timestamptz AS starts,anonymous_assigned +
      (SELECT count(*) FROM responses WHERE shift=$1 AND status='assigned')>=slots AS full
    FROM shifts WHERE id=$1
  ) UPDATE public_advertisements p SET expires_at=least(p.expires_at,current_shift.starts),
    closed_at=CASE WHEN current_shift.full THEN clock_timestamp() END,
    closure=CASE WHEN current_shift.full THEN 'filled' END
    FROM current_shift WHERE p.shift=$1 AND p.closed_at IS NULL`, [shift]);
}

export async function publishPublicAdvertisement(db: Query, shift: number, approval: Candidate | undefined,
  previous: { id: number; active: boolean }) {
  requireInput(approval?.latest && !approval.changed && approval.eligible,
    'Wähle die aktuelle Freigabe einer noch offenen Schicht.');
  const latest = await first<PublicAdvertisementEntry>(db, `SELECT id,approval,
    closed_at IS NULL AND expires_at>clock_timestamp() AS active
    FROM public_advertisements WHERE shift=$1 AND channel_key=$2 ORDER BY id DESC LIMIT 1`, [shift, approval.channel_key]);
  requireInput(previous.id === (latest?.id ?? 0) && previous.active === Boolean(latest?.active), changed);
  requireInput(!latest?.active || latest.approval !== approval.attempt, 'Für diese Fassung ist bereits ein Crew-Link geöffnet.');
  await db.query(`UPDATE public_advertisements SET closed_at=clock_timestamp(),closure='replaced'
    WHERE shift=$1 AND channel_key=$2 AND closed_at IS NULL`, [shift, approval.channel_key]);
  const saved = await db.query(`INSERT INTO public_advertisements (reference,shift,channel_key,approval,expires_at)
    SELECT $1,id,$3,$4,$5::timestamptz FROM shifts WHERE id=$2 AND cancelled_at IS NULL
      AND starts::timestamptz>clock_timestamp() AND $5::timestamptz>clock_timestamp()`,
  [randomUUID(), shift, approval.channel_key, approval.attempt, approval.snapshot.starts]);
  requireInput(saved.rowCount === 1, 'Diese Schicht ist derzeit für eine Anzeige ungeeignet.');
}

export async function withdrawPublicAdvertisement(db: Query, shift: number, entry: number) {
  const result = await db.query(`UPDATE public_advertisements SET closed_at=clock_timestamp(),closure='withdrawn'
    WHERE shift=$1 AND id=$2 AND closed_at IS NULL AND expires_at>clock_timestamp()`, [shift, entry]);
  requireInput(result.rowCount === 1, changed);
}

export const publicAdvertisementOpen = `p.closed_at IS NULL AND p.expires_at>clock_timestamp() AND s.cancelled_at IS NULL
  AND s.starts::timestamptz>clock_timestamp()
  AND s.anonymous_assigned+(SELECT count(*) FROM responses r WHERE r.shift=s.id AND r.status='assigned')<s.slots`;

export function activeAdvertisedShift(db: Query, reference: string) {
  return first<{ shift: number }>(db, `SELECT p.shift FROM public_advertisements p JOIN shifts s ON s.id=p.shift
    WHERE p.reference=$1 AND ${publicAdvertisementOpen}`, [reference]);
}

export async function readPublicAdvertisement(db: Query, reference: string) {
  return first<{ snapshot: AdvertisementSnapshot | null }>(db, `SELECT CASE
    WHEN ${publicAdvertisementOpen}
    THEN a.snapshot ELSE NULL END AS snapshot
    FROM public_advertisements p JOIN advertisement_approvals a ON a.attempt=p.approval
    JOIN shifts s ON s.id=p.shift WHERE p.reference=$1`, [reference]);
}
