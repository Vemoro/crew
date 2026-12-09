import type { AdvertisementSnapshot } from './advertisement-approvals';
import { first, rows, type Query } from './db';
import { field, id } from './forms';
import { FormFieldError, requireInput } from './inputs';

type PortalState = 'submitted' | 'public' | 'closed';
type PortalClosure = 'deactivated' | 'moderation-withdrawn';
type PortalAction = 'portal-record' | 'portal-public' | 'portal-close-public' | 'portal-close-moderation';

interface PortalRecord {
  id: number;
  approval: string;
  channel: string;
  channel_key: string;
  reference: string;
  snapshot: AdvertisementSnapshot;
  state: PortalState;
  closure: PortalClosure | null;
  recorded_at: Date;
  updated_at: Date;
  revision: number;
}

const changed = 'Der Portalvorgang hat sich inzwischen geändert. Prüfe den aktuellen Stand.';

export function advertisementPortals(db: Query, shift: number) {
  return rows<PortalRecord>(db, `SELECT p.*,a.channel,a.snapshot FROM advertisement_portals p
    JOIN advertisement_approvals a ON a.attempt=p.approval WHERE p.shift=$1 ORDER BY p.id DESC`, [shift]);
}

export function portalAction(form: FormData): PortalAction | undefined {
  const action = form.get('advertisementAction');
  if (action === 'portal-record' || action === 'portal-public' || action === 'portal-close-public' || action === 'portal-close-moderation') return action;
}

async function recordTransmission(db: Query, shift: number, form: FormData) {
  const attempt = form.get('approval');
  requireInput(typeof attempt === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(attempt),
    'Wähle die übertragene Anzeigenfassung erneut.');
  const approval = await first<{ channel_key: string }>(db, 'SELECT channel_key FROM advertisement_approvals WHERE shift=$1 AND attempt=$2',
    [shift, attempt]);
  requireInput(approval, 'Wähle die übertragene Anzeigenfassung erneut.');
  const previous = await first<Pick<PortalRecord,'id'|'state'|'approval'|'reference'>>(db,
    'SELECT id,state,approval,reference FROM advertisement_portals WHERE shift=$1 AND channel_key=$2 ORDER BY id DESC LIMIT 1',
    [shift, approval.channel_key]);
  const submittedReference = form.get('portalReference');
  if (previous?.state === 'submitted' && previous.approval === attempt &&
      typeof submittedReference === 'string' && previous.reference === submittedReference.trim()) return;
  const latest = form.get('previousPortal') === '0' ? 0 : id(form, 'previousPortal');
  requireInput(latest === (previous?.id ?? 0) && (!previous || previous.state === 'closed'), changed);
  requireInput(!await first(db, 'SELECT 1 FROM advertisement_portals WHERE approval=$1', [attempt]),
    'Für diese Fassung gibt es bereits einen Portalvorgang.');
  const reference = field(form, 'portalReference', 200);
  if (/[\p{Cc}\p{Cf}]/u.test(reference)) throw new FormFieldError('Gib die Anzeigenreferenz in einer Zeile ein.', 'portalReference');
  const saved = await db.query(`INSERT INTO advertisement_portals (shift,channel_key,approval,reference)
    VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [shift, approval.channel_key, attempt, reference]);
  requireInput(saved.rowCount === 1, 'Für diese Fassung gibt es bereits einen Portalvorgang.');
}

export async function saveAdvertisementPortal(db: Query, shift: number, action: PortalAction, form: FormData) {
  if (action === 'portal-record') return recordTransmission(db, shift, form);
  const portal = id(form, 'portal');
  const revision = id(form, 'portalRevision');
  const state: PortalState = action === 'portal-public' ? 'public' : 'closed';
  const closure: PortalClosure | null = action === 'portal-close-public' ? 'deactivated'
    : action === 'portal-close-moderation' ? 'moderation-withdrawn' : null;
  const saved = await db.query(`UPDATE advertisement_portals
    SET state=$3,closure=$4,updated_at=clock_timestamp(),revision=revision+1
    WHERE shift=$1 AND id=$2 AND revision=$5 AND state<>'closed'
      AND ($6 OR state='submitted')`, [shift, portal, state, closure, revision, action === 'portal-close-public']);
  requireInput(saved.rowCount === 1, changed);
}
