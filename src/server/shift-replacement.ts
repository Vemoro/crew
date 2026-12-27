import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { first, type Query } from './db';
import { eventCreationRequest } from './forms';
import { requireInput } from './inputs';
import { cancelShift, shiftQuery, type ReplyStatus, type Requirement, type Shift } from './planning';
import { isLegacyQualification } from './qualification-names';
import { ShiftTimeInputError, shiftTimes, storedLocalTime } from './shift-time';

type Participant = { person: number; name: string };
export type ReplacementSource = Pick<Shift, 'id' | 'event_title' | 'title' | 'starts' | 'ends' | 'visibility'
  | 'cancelled_at' | 'placement_revision' | 'slots' | 'cents' | 'requirements' | 'questions' | 'anonymous_assigned' | 'filled'> & {
  upcoming: boolean;
  invitations: (Participant & { attempt: string; declined_at: string | null })[];
  replies: (Participant & { status: ReplyStatus; revision: number })[];
  successor: { id: number; starts: string; ends: string; visibility: Shift['visibility']; cancelled_at: string | null } | null;
};
type Window = Pick<Shift, 'starts' | 'ends'>;
type Confirmation = { request: string; digest: string; proof: string };

export const changedReplacement = 'Die Schicht oder ihre Rückmeldungen haben sich geändert. Prüfe den aktuellen Stand erneut.';
const unavailable = 'Für diese Schicht kann kein Nachfolgetermin angelegt werden.';

export function readReplacementSource(db: Query, shift: number) {
  return first<ReplacementSource>(db, `
    SELECT s.id,s.event_title,s.title,s.starts,s.ends,s.visibility,s.cancelled_at,s.placement_revision,
      s.slots,s.cents,s.requirements,s.questions,s.anonymous_assigned,s.filled,
      s.starts::timestamptz>statement_timestamp() AS upcoming,
      coalesce((SELECT json_agg(i ORDER BY i.person) FROM (
        SELECT p.name,i.person,i.attempt,i.declined_at FROM invitations i JOIN people p ON p.id=i.person
        WHERE i.shift=s.id
      ) i),'[]'::json) AS invitations,
      coalesce((SELECT json_agg(r ORDER BY r.person) FROM (
        SELECT p.name,r.person,r.status,r.revision FROM responses r JOIN people p ON p.id=r.person
        WHERE r.shift=s.id
      ) r),'[]'::json) AS replies,
      (SELECT json_build_object('id',n.id,'starts',n.starts,'ends',n.ends,'visibility',n.visibility,'cancelled_at',n.cancelled_at)
        FROM shifts n WHERE n.predecessor=s.id) AS successor
    FROM (${shiftQuery}) s WHERE s.id=$1`, [shift]);
}

export function canReplaceShift(source: ReplacementSource) {
  return source.upcoming && source.visibility !== 'draft' && !source.cancelled_at && !source.successor;
}

function replacementWindow(form: FormData, timezone: string) {
  const window = shiftTimes(form, timezone);
  if (window.ends <= window.starts) throw new ShiftTimeInputError({ ends: 'Das Ende muss nach dem Beginn liegen.' });
  return window;
}

function sourceDigest(source: ReplacementSource) {
  return createHash('sha256').update(JSON.stringify(source)).digest('hex');
}

function proofFor(secret: string, context: string, shift: number, window: Window, request: string, digest: string) {
  return createHmac('sha256', secret).update('crew:shift-replacement\0')
    .update(JSON.stringify([context, shift, window.starts, window.ends, request, digest])).digest();
}

function readConfirmation(form: FormData): Confirmation {
  const request = eventCreationRequest(form);
  const digest = form.get('replacementDigest');
  const proof = form.get('replacementProof');
  requireInput(request && typeof digest === 'string' && /^[a-f0-9]{64}$/.test(digest)
    && typeof proof === 'string' && /^[a-f0-9]{64}$/.test(proof), changedReplacement);
  return { request, digest, proof };
}

function requireCopyable(source: ReplacementSource) {
  requireInput(!(JSON.parse(source.requirements) as Requirement[]).some(requirement => isLegacyQualification(requirement.name)),
    'Diese Schicht hat ältere Qualifikationsbezeichnungen. Öffne sie als Vorlage und korrigiere die Angaben für den neuen Entwurf.');
}

function requireNewWindow(source: ReplacementSource, window: Window, timezone: string) {
  if (storedLocalTime(source.starts, timezone).choice === window.starts && storedLocalTime(source.ends, timezone).choice === window.ends) {
    throw new ShiftTimeInputError({ starts: 'Gib für den Nachfolgetermin einen abweichenden Beginn oder ein abweichendes Ende ein.' });
  }
}

export async function previewReplacement(db: Query, source: ReplacementSource, form: FormData, timezone: string, secret: string, context: string) {
  requireInput(canReplaceShift(source), unavailable);
  requireCopyable(source);
  const window = replacementWindow(form, timezone);
  requireNewWindow(source, window, timezone);
  const future = await first<{ valid: boolean }>(db, 'SELECT $1::timestamptz>statement_timestamp() AS valid', [window.starts]);
  if (!future?.valid) throw new ShiftTimeInputError({ starts: 'Der neue Termin muss in der Zukunft beginnen.' });
  const request = randomUUID();
  const digest = sourceDigest(source);
  const proof = proofFor(secret, context, source.id, window, request, digest).toString('hex');
  return { window, request, digest, proof };
}

// Called inside the same write transaction as the authenticated Dispo action.
export async function saveReplacement(db: Query, shift: number, form: FormData, timezone: string, secret: string, context: string) {
  const window = replacementWindow(form, timezone);
  const { request, digest, proof } = readConfirmation(form);
  requireInput(timingSafeEqual(Buffer.from(proof, 'hex'), proofFor(secret, context, shift, window, request, digest)), changedReplacement);
  await db.query('SELECT id FROM shifts WHERE id=$1 FOR UPDATE', [shift]);
  const previous = await first<{ id: number }>(db, 'SELECT id FROM shifts WHERE predecessor=$1 AND draft_request=$2', [shift, request]);
  if (previous) return previous.id;
  const source = await readReplacementSource(db, shift);
  requireInput(source && canReplaceShift(source) && sourceDigest(source) === digest, changedReplacement);
  requireCopyable(source);
  requireNewWindow(source, window, timezone);
  await cancelShift(db, shift, source.placement_revision);
  const created = await first<{ id: number }>(db, `
    INSERT INTO shifts(event,title,starts,ends,slots,cents,requirements,questions,visibility,draft_request,predecessor)
    SELECT event,title,$2,$3,slots,cents,requirements,questions,'draft',$4,id FROM shifts
    WHERE id=$1 AND $2::text::timestamptz>clock_timestamp() RETURNING id`, [shift, window.starts, window.ends, request]);
  if (!created) throw new ShiftTimeInputError({ starts: 'Der neue Termin muss in der Zukunft beginnen.' });
  return created.id;
}
